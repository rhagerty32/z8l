import AppKit
import Foundation

struct RestoredDraft: Equatable {
    var conversationID: Conversation.ID?
    var body: String
    var attachments: [Attachment]
    var recipients: [String]
    var cc: [String] = []
    var bcc: [String] = []
    var subject: String
    var isNewMessage: Bool
}

struct PendingComposerDrop: Equatable {
    var id: UUID
    var attachments: [Attachment]
}

private struct QueuedSend {
    var messageID: Message.ID
    var conversationID: Conversation.ID
    var createdConversation: Bool
    var accountEmail: String
    var to: [String]
    var cc: [String]
    var bcc: [String]
    var subject: String
    var body: String
    var attachments: [Attachment]
    var threadID: String?
    var inReplyTo: Message?
    var labelNames: [String]
    var task: Task<Void, Never>
}

@Observable
@MainActor
final class AppState {
    var store = MockMailStore()
    var mailbox: Mailbox = .inbox
    var inboxTab: InboxTab? = .primary
    var showingUnread = false
    var selectedConversationID: Conversation.ID?
    var listRevealNonce = 0
    var isComposing = false
    var searchText = ""
    var isSigningIn = false
    var authError: String?
    var syncFraction: Double = 0
    var syncLabel = ""
    var teamEmails: Set<String> = []
    var isLoadingMore = false
    var isSearchingRemote = false
    var lastCheckedAt: Date?
    var isChecking = false
    var isSending = false
    var sendError: String?
    var searchFocusNonce = 0
    var commandID = 0
    var lastCommand: MailHotkeyCommand?
    var conversationMenuRequest: ConversationMenuRequest?
    private var conversationMenuToken = 0
    var restoredDraft: RestoredDraft?
    var pendingComposerDrop: PendingComposerDrop?
    var pendingQuote: String?
    var gmailLabels: [GmailLabel] = []
    var renamingConversationID: Conversation.ID?
    var renamingDraft = ""
    var renameFieldActive = false
    var draggingConversationID: Conversation.ID?
    var isRestoringMail = false
    private(set) var queuedSendIDs: Set<Message.ID> = []

    private let googleAuth = GoogleAuthService()
    private let db = MailDatabase.shared
    private var startTask: Task<Void, Never>?
    private var syncingEmails: Set<String> = []
    private var visibleSyncCount = 0
    private var historyIDs: [String: String] = [:]
    private var liveSyncTask: Task<Void, Never>?
    private var activationTask: Task<Void, Never>?
    private var pageTokens: [String: String] = [:]
    private var exhaustedCursors: Set<String> = []
    private var searchTask: Task<Void, Never>?
    private var searchGeneration = 0
    private var searchQueryKey = ""
    private var didFinishInitialSync = false
    private var hydratingThreadIDs: Set<Conversation.ID> = []
    private var inflightHydrates: Set<Conversation.ID> = []
    private var hydrateGeneration = 0
    private var markReadTask: Task<Void, Never>?
    private var queuedSends: [Message.ID: QueuedSend] = [:]

    init() {
        if ProcessInfo.processInfo.environment["Z8L_FIXTURES"] == "1" {
            store.addAccount(Fixtures.personal)
            selectedConversationID = FixtureID.offsite
            return
        }
        if let session = googleAuth.restoreSession() {
            store.addAccount(session.account)
        }
        store.hydratePhotos(ProfilePhotoSync.hydrate())
        if selectedConversationID == nil {
            selectedConversationID = visibleConversations.first?.id
        }
        isRestoringMail = true
        startTask = Task { await self.performStart() }
        MailNotifications.shared.attach(self)
        Task { await listenForMailWatchLinks() }
    }

    var inboxUnreadCount: Int {
        var count = unreadCount(for: .inbox)
        if foldsSentIntoInbox {
            count += unreadCount(for: .sent)
        }
        return count
    }

    func openConversationFromNotification(_ id: Conversation.ID) {
        guard let conversation = store.conversation(id: id) else { return }
        searchText = ""
        if foldsSentIntoInbox, conversation.mailbox == .sent {
            selectInboxTab(.primary)
        } else if conversation.mailbox == .inbox, let tab = conversation.inboxTab {
            selectInboxTab(tab)
        } else {
            selectMailbox(conversation.mailbox)
        }
        selectConversation(id, revealInList: true)
    }

    func openGmailThread(_ threadID: String) {
        MailWatchLink.pendingThreadID = nil
        if let conversation = store.conversation(gmailThreadID: threadID) {
            openConversationFromNotification(conversation.id)
            return
        }
        Task {
            await pollAccount()
            if let conversation = store.conversation(gmailThreadID: threadID) {
                openConversationFromNotification(conversation.id)
            }
        }
    }

    var selectedConversation: Conversation? {
        guard let selectedConversationID else { return nil }
        return store.conversation(id: selectedConversationID)
    }

    var visibleConversations: [Conversation] {
        let query = searchText.trimmingCharacters(in: .whitespacesAndNewlines)
        let accountID = currentAccount?.id
        if !query.isEmpty {
            return store.conversations(in: nil, accountID: accountID, tab: nil, search: query)
        }
        if showingUnread {
            return unreadConversations(accountID: accountID)
        }
        if foldsSentIntoInbox, mailbox == .inbox, inboxTab == .primary {
            let inbox = store.conversations(
                in: .inbox,
                accountID: accountID,
                tab: .primary,
                search: ""
            )
            let sent = store.conversations(in: .sent, accountID: accountID, tab: nil, search: "")
            var byID = Dictionary(uniqueKeysWithValues: inbox.map { ($0.id, $0) })
            for conversation in sent {
                byID[conversation.id] = conversation
            }
            return byID.values.sorted { $0.lastMessageAt > $1.lastMessageAt }
        }
        return store.conversations(
            in: mailbox,
            accountID: accountID,
            tab: inboxTab,
            search: ""
        )
    }

    private func unreadConversations(accountID: Account.ID?) -> [Conversation] {
        let inbox = store.conversations(in: .inbox, accountID: accountID, tab: nil, search: "")
            .filter(\.unread)
        guard foldsSentIntoInbox else { return inbox }
        let sent = store.conversations(in: .sent, accountID: accountID, tab: nil, search: "")
            .filter(\.unread)
        var byID = Dictionary(uniqueKeysWithValues: inbox.map { ($0.id, $0) })
        for conversation in sent {
            byID[conversation.id] = conversation
        }
        return byID.values.sorted { $0.lastMessageAt > $1.lastMessageAt }
    }

    var pinnedConversations: [Conversation] {
        let query = searchText.trimmingCharacters(in: .whitespacesAndNewlines)
        let accountID = currentAccount?.id
        if query.isEmpty {
            let pinned = store.pinnedConversations(accountID: accountID)
            if showingUnread {
                return pinned.filter(\.unread)
            }
            return pinned
        }
        return store.conversations(in: nil, accountID: accountID, tab: nil, search: query)
            .filter(\.isPinned)
            .sorted { ($0.pinnedAt ?? .distantPast) < ($1.pinnedAt ?? .distantPast) }
    }

    var listedConversations: [Conversation] {
        visibleConversations.filter { !$0.isPinned }
    }

    var navigableConversations: [Conversation] {
        pinnedConversations + listedConversations
    }

    var listTitle: String {
        let query = searchText.trimmingCharacters(in: .whitespacesAndNewlines)
        if !query.isEmpty {
            return "Search"
        }
        if showingUnread {
            return "Unread"
        }
        return inboxTab?.title ?? mailbox.title
    }

    var listSymbol: String {
        if showingUnread { return "envelope.badge" }
        return inboxTab?.symbol ?? mailbox.symbol
    }

    var currentAccount: Account? {
        store.accounts.first
    }

    var hasAccounts: Bool {
        currentAccount != nil
    }

    var isGoogleConfigured: Bool {
        GoogleAuthService.isConfigured
    }

    var foldsSentIntoInbox: Bool {
        !AppPreferences.shared.legacySentMailbox
    }

    func unreadCount(for tab: InboxTab) -> Int {
        var count = store.unreadCount(
            in: tab.mailbox,
            accountID: currentAccount?.id,
            tab: tab
        )
        if foldsSentIntoInbox, tab == .primary {
            count += store.unreadCount(in: .sent, accountID: currentAccount?.id, tab: nil)
        }
        return count
    }

    func unreadCount(for box: Mailbox) -> Int {
        store.unreadCount(in: box, accountID: currentAccount?.id, tab: nil)
    }

    func lastMessageIsOutgoing(in conversation: Conversation) -> Bool? {
        guard let last = store.messages(in: conversation.id).last else { return nil }
        return isOutgoing(sender: last.from, in: conversation)
    }

    var isSyncing: Bool {
        visibleSyncCount > 0
    }

    func startIfNeeded() async {
        if ProcessInfo.processInfo.environment["Z8L_FIXTURES"] == "1"
            || ProcessInfo.processInfo.environment["XCODE_RUNNING_FOR_PREVIEWS"] == "1"
        {
            isRestoringMail = false
            return
        }
        if let startTask {
            await startTask.value
            return
        }
        let task = Task { await performStart() }
        startTask = task
        await task.value
    }

    private func performStart() async {
        if ProcessInfo.processInfo.environment["Z8L_FIXTURES"] == "1"
            || ProcessInfo.processInfo.environment["XCODE_RUNNING_FOR_PREVIEWS"] == "1"
        {
            isRestoringMail = false
            return
        }
        isRestoringMail = true
        do {
            try await db.start()
            let catalog = try await db.loadCatalog()
            store.applySnapshot(catalog)
            historyIDs = try await db.historyIDs()
            MailWatchState.publish(historyByEmail: historyIDs)
            let cursors = try await db.loadPageCursors()
            for (key, record) in cursors {
                if record.exhausted {
                    exhaustedCursors.insert(key)
                } else if !record.token.isEmpty {
                    pageTokens[key] = record.token
                }
            }
            teamEmails = Set(try await db.loadTeamMembers())
            pruneToSingleAccount()
            pruneSelection()
            if selectedConversationID == nil {
                selectedConversationID = visibleConversations.first?.id
            }
            let localEmpty = catalog.conversations.isEmpty
            if !localEmpty {
                isRestoringMail = false
            }
            let accountByConversation = Dictionary(
                uniqueKeysWithValues: catalog.conversations.map { ($0.id, $0.accountID) }
            )
            let messages = try await db.loadMessages(accountByConversation: accountByConversation)
            store.ingest(
                conversations: [],
                messages: messages,
                people: [],
                reclip: true
            )
            persistForks()
            if let selected = selectedConversationID {
                store.materializeDisplay(in: selected)
            }
            if let session = googleAuth.restoreSession() {
                let visible = historyIDs[session.email] == nil || localEmpty
                await syncAccount(session.email, kind: .automatic, userVisible: visible)
            }
        } catch {
            isRestoringMail = false
            authError = error.localizedDescription
            print("[z8l] database: \(error)")
            return
        }
        isRestoringMail = false
        didFinishInitialSync = true
        MailNotifications.shared.refreshDockBadge()
        if visibleConversations.count < 25 {
            await loadMoreIfSparse()
        }
        startLiveSync()
        if let threadID = MailWatchLink.pendingThreadID {
            openGmailThread(threadID)
        }
    }

    private func listenForMailWatchLinks() async {
        if let threadID = MailWatchLink.pendingThreadID {
            openGmailThread(threadID)
        }
        let stream = NotificationCenter.default.notifications(named: MailWatchLink.opened)
        for await notification in stream {
            if Task.isCancelled { return }
            if let threadID = notification.userInfo?[MailWatchLink.threadKey] as? String {
                openGmailThread(threadID)
            }
        }
    }

    func isHydratingThread(_ id: Conversation.ID) -> Bool {
        hydratingThreadIDs.contains(id)
    }

    func selectConversation(_ id: Conversation.ID?, revealInList: Bool = false) {
        isComposing = false
        selectedConversationID = id
        if revealInList {
            listRevealNonce += 1
        }
        hydrateGeneration += 1
        let generation = hydrateGeneration
        hydratingThreadIDs.removeAll()
        if let id {
            scheduleMarkRead(id)
            Task {
                await hydrateFullThread(id, selectionGeneration: generation)
                guard generation == hydrateGeneration, selectedConversationID == id else { return }
                prefetchNeighborThreads(of: id)
            }
        } else {
            markReadTask?.cancel()
        }
    }

    func beginCompose() {
        isComposing = true
        selectedConversationID = nil
    }

    func cancelCompose() {
        guard isComposing else { return }
        isComposing = false
        if selectedConversationID == nil {
            selectedConversationID = visibleConversations.first?.id
        }
    }

    func issue(_ command: MailHotkeyCommand) {
        lastCommand = command
        commandID += 1
    }

    func requestConversationMenu(id: Conversation.ID, place: ConversationMenuPlace) {
        conversationMenuToken += 1
        conversationMenuRequest = ConversationMenuRequest(
            token: conversationMenuToken,
            conversationID: id,
            place: place
        )
    }

    func selectAdjacentConversation(offset: Int) {
        let list = navigableConversations
        guard !list.isEmpty else { return }
        guard let current = selectedConversationID,
              let index = list.firstIndex(where: { $0.id == current }) else {
            selectConversation(offset >= 0 ? list.first?.id : list.last?.id, revealInList: true)
            return
        }
        let next = index + offset
        guard list.indices.contains(next) else { return }
        selectConversation(list[next].id, revealInList: true)
    }

    func markSelectedUnread() {
        guard let id = selectedConversationID else { return }
        markConversationUnread(id)
    }

    func markConversationUnread(_ id: Conversation.ID) {
        if selectedConversationID == id {
            markReadTask?.cancel()
        }
        store.markUnread(id)
        MailNotifications.shared.refreshDockBadge()
        Task {
            try? await db.markUnread(id: id)
            await addGmailUnread(id)
        }
    }

    func deleteConversation(_ id: Conversation.ID) {
        guard let conversation = store.conversation(id: id) else { return }
        if conversation.isFork {
            unforkConversation(id)
            return
        }
        if selectedConversationID == id {
            markReadTask?.cancel()
        }
        let nextID = adjacentConversationID(afterDeleting: id)
        let permanently = conversation.mailbox == .trash
        if permanently {
            store.removeConversations([id])
        } else {
            store.moveConversation(id, to: .trash)
        }
        MailNotifications.shared.refreshDockBadge()
        if selectedConversationID == id, permanently || !conversation.isPinned {
            if let nextID {
                selectConversation(nextID)
            } else {
                selectedConversationID = nil
            }
        }
        Task {
            if permanently {
                try? await db.deleteConversations(ids: [id])
                await permanentlyDeleteGmail(conversation)
            } else {
                try? await db.updateMailbox(id: id, mailbox: .trash, inboxTab: nil)
                await trashGmail(conversation)
            }
        }
    }

    func refreshCurrentAccount() {
        guard let id = currentAccount?.id else { return }
        Task { await resyncAccount(id) }
    }

    func selectMailbox(_ box: Mailbox) {
        showingUnread = false
        if box == .inbox {
            selectInboxTab(.primary)
            return
        }
        mailbox = box
        inboxTab = nil
        isComposing = false
        pruneSelection()
    }

    func selectInboxTab(_ tab: InboxTab) {
        showingUnread = false
        inboxTab = tab
        mailbox = tab.mailbox
        isComposing = false
        pruneSelection()
    }

    func selectUnread() {
        showingUnread = true
        mailbox = .inbox
        inboxTab = nil
        isComposing = false
        pruneSelection()
    }

    func addAccount(_ account: Account) {
        if let existing = store.accounts.first, existing.id != account.id {
            removeAccount(existing.id)
        }
        store.addAccount(account)
        selectInboxTab(.primary)
        if selectedConversationID == nil {
            selectedConversationID = visibleConversations.first?.id
        }
    }

    func useSampleData() {
        addAccount(Fixtures.personal)
    }

    func addGoogleAccount() async {
        authError = nil
        isSigningIn = true
        defer { isSigningIn = false }
        do {
            let session = try await googleAuth.signIn()
            addAccount(session.account)
            try await db.start()
            try await db.upsertAccount(session.account)
            await syncAccount(session.email, kind: .full, userVisible: true)
        } catch GoogleAuthError.canceled {
            return
        } catch is CancellationError {
            return
        } catch {
            authError = error.localizedDescription
        }
    }

    func cancelGoogleSignIn() {
        GoogleAuthService.cancelPendingSignIn()
    }

    func resyncAccount(_ id: Account.ID) async {
        authError = nil
        await syncAccount(id, kind: .full, userVisible: true)
    }

    func retryMailSync() async {
        authError = nil
        guard let email = currentAccount?.email else { return }
        await syncAccount(email, kind: .automatic, userVisible: true)
    }

    func reauthenticateGoogle() async {
        await addGoogleAccount()
    }

    func removeAccount(_ id: Account.ID) {
        let wasSelected = selectedConversation?.accountID == id
        googleAuth.signOut(email: id)
        store.removeAccount(id)
        historyIDs[id] = nil
        clearCursors(prefix: "\(id)|")
        Task { try? await db.deleteAccount(email: id) }
        inboxTab = .primary
        mailbox = .inbox
        showingUnread = false
        if wasSelected {
            selectedConversationID = visibleConversations.first?.id
        }
        pruneSelection()
    }

    func loadAttachmentData(_ attachment: Attachment) async -> Data? {
        if let url = attachment.resolvedFileURL, let data = try? Data(contentsOf: url), !data.isEmpty {
            return data
        }
        guard let account = attachment.accountEmail, !account.isEmpty,
              attachment.gmailAttachmentID != nil,
              attachment.gmailMessageID != nil
        else {
            return nil
        }
        do {
            let token = try await googleAuth.validAccessToken(for: account)
            return try await AttachmentLoader.shared.data(for: attachment, accessToken: token)
        } catch {
            print("[z8l] attachment: \(error)")
            return nil
        }
    }

    func isOutgoing(sender: String, in conversation: Conversation) -> Bool {
        TeamAlignment.isOutgoing(
            sender: sender,
            participants: conversation.participantEmails,
            selfEmails: Set(store.accounts.map(\.email)),
            teamEmails: teamEmails
        )
    }

    func isQueuedSend(_ id: Message.ID) -> Bool {
        queuedSendIDs.contains(id)
    }

    func unsend(_ id: Message.ID) {
        guard let job = queuedSends.removeValue(forKey: id) else { return }
        queuedSendIDs.remove(id)
        job.task.cancel()
        dropQueuedMessage(job)
        restoredDraft = RestoredDraft(
            conversationID: job.createdConversation ? nil : job.conversationID,
            body: job.body,
            attachments: job.attachments,
            recipients: job.to,
            cc: job.cc,
            bcc: job.bcc,
            subject: job.subject,
            isNewMessage: job.createdConversation
        )
        if job.createdConversation {
            beginCompose()
        }
    }

    func clearRestoredDraft() {
        restoredDraft = nil
    }

    func quoteSelection(_ text: String) {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        pendingQuote = trimmed
    }

    func clearPendingQuote() {
        pendingQuote = nil
    }

    func clearPendingComposerDrop() {
        pendingComposerDrop = nil
    }

    func localFileURL(for attachment: Attachment) async -> URL? {
        if let url = attachment.resolvedFileURL {
            return url
        }
        guard let data = await loadAttachmentData(attachment), !data.isEmpty else {
            return nil
        }
        return attachment.resolvedFileURL ?? AttachmentFileStore.write(data, for: attachment)
    }

    func copyAttachmentForComposer(_ attachment: Attachment) async -> Attachment? {
        guard let data = await loadAttachmentData(attachment), !data.isEmpty else {
            return nil
        }
        return ComposeFileStore.importData(data, filename: attachment.filename)
    }

    func attachToOpenComposer(_ attachment: Attachment) async {
        guard let copy = await copyAttachmentForComposer(attachment) else { return }
        pendingComposerDrop = PendingComposerDrop(id: UUID(), attachments: [copy])
    }

    func saveAttachmentToDisk(_ attachment: Attachment) async {
        guard let source = await localFileURL(for: attachment) else { return }
        let panel = NSSavePanel()
        panel.canCreateDirectories = true
        panel.nameFieldStringValue = attachment.filename
        guard panel.runModal() == .OK, let dest = panel.url else { return }
        do {
            if FileManager.default.fileExists(atPath: dest.path) {
                try FileManager.default.removeItem(at: dest)
            }
            try FileManager.default.copyItem(at: source, to: dest)
        } catch {
            print("[z8l] attachment save failed: \(error)")
        }
    }

    func forwardAttachmentInNewThread(_ attachment: Attachment, from conversation: Conversation) async {
        guard let copy = await copyAttachmentForComposer(attachment) else { return }
        restoredDraft = RestoredDraft(
            conversationID: nil,
            body: "",
            attachments: [copy],
            recipients: [],
            cc: [],
            bcc: [],
            subject: GmailOutgoing.forwardSubject(conversation.subject),
            isNewMessage: true
        )
        beginCompose()
    }

    func beginRenaming(_ id: Conversation.ID) {
        selectedConversationID = id
        let selfEmails = Set(store.accounts.map(\.email))
        if let conversation = store.conversation(id: id) {
            renamingDraft = conversation.localTitle
                ?? conversation.title(people: store.people, selfEmails: selfEmails)
        } else {
            renamingDraft = ""
        }
        renamingConversationID = id
    }

    func cancelRenaming() {
        renamingConversationID = nil
        renamingDraft = ""
        renameFieldActive = false
    }

    func renameConversation(_ id: Conversation.ID, title: String?) {
        let trimmed = title?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let local = trimmed.isEmpty ? nil : trimmed
        store.renameConversation(id, localTitle: local)
        renamingConversationID = nil
        renamingDraft = ""
        renameFieldActive = false
        Task { try? await db.updateLocalTitle(id: id, title: local) }
    }

    func setConversationPinned(_ id: Conversation.ID, pinned: Bool) {
        store.setPinned(id, pinned: pinned)
        let pinnedAt = store.conversation(id: id)?.pinnedAt
        if !pinned {
            pruneSelection()
        }
        Task { try? await db.updatePinnedAt(id: id, pinnedAt: pinnedAt) }
    }

    func forkBranch(_ run: BranchRun, from conversation: Conversation) {
        guard !conversation.isFork else { return }
        guard let fork = store.forkBranch(run, from: conversation) else { return }
        persistForks()
        selectConversation(fork.id, revealInList: true)
    }

    func unforkConversation(_ id: Conversation.ID) {
        guard let fork = store.conversation(id: id), fork.isFork else { return }
        let parentID = store.unfork(id)
        let parentMessageIDs = parentID.map { store.messages(in: $0).map(\.id) } ?? []
        Task {
            try? await db.deleteConversations(ids: [id])
            if let parentID {
                try? await db.setMessagesConversation(ids: parentMessageIDs, conversationID: parentID)
            }
        }
        if selectedConversationID == id {
            selectConversation(parentID, revealInList: true)
        }
    }

    private func persistForks() {
        let forks = store.forkedConversations()
        guard !forks.isEmpty else { return }
        let parentIDs = Set(forks.compactMap(\.forkParentID))
        Task {
            for fork in forks {
                try? await db.upsertLocalConversation(fork)
                try? await db.setMessagesConversation(
                    ids: store.messages(in: fork.id).map(\.id),
                    conversationID: fork.id
                )
            }
            for parentID in parentIDs {
                if let parent = store.conversation(id: parentID) {
                    try? await db.upsertLocalConversation(parent)
                    try? await db.setMessagesConversation(
                        ids: store.messages(in: parentID).map(\.id),
                        conversationID: parentID
                    )
                }
            }
        }
    }

    func teachSignature(email: String, text: String) {
        let signature = SignatureExtractor.normalizedTaught(text)
        guard signature.count >= 12 else { return }
        let key = email.lowercased()
        let profile = SignatureExtractor.parseProfile(
            signature,
            senderName: store.person(for: key).name,
            senderEmail: key
        )
        var person = store.person(for: key).correcting(from: profile, signature: signature)
        person.email = key
        store.updatePerson(person)
        store.reclipSender(key)
        Task { try? await db.updatePerson(person) }
    }

    func renamePerson(email: String, name: String) {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        let key = email.lowercased()
        guard !store.isSelf(key) else { return }
        var person = store.person(for: key)
        person.email = key
        person.name = trimmed
        person.initials = Person.initials(from: trimmed)
        person.nameLocked = true
        store.updatePerson(person)
        Task { try? await db.updatePerson(person) }
    }

    func copyMessage(_ message: Message) {
        let name = store.displayName(for: message.from)
        let time = Formatters.messageTime(message.sentAt)
        let body = message.body.trimmingCharacters(in: .whitespacesAndNewlines)
        writePasteboard([name, time, "", body].joined(separator: "\n"))
    }

    func copyQuoted(_ message: Message) {
        writePasteboard(quotedLines(message.body))
    }

    func copyText(_ text: String) {
        writePasteboard(text)
    }

    func forwardSelectedConversation() {
        guard let conversation = selectedConversation else { return }
        guard let message = store.messages(in: conversation.id).last else { return }
        forwardMessage(message)
    }

    func forwardMessage(_ message: Message) {
        guard let conversation = store.conversation(id: message.conversationID) else { return }
        let attachments = message.visibleAttachments.filter { $0.resolvedFileURL != nil }
        restoredDraft = RestoredDraft(
            conversationID: nil,
            body: forwardedBody(message: message, conversation: conversation),
            attachments: attachments,
            recipients: [],
            cc: [],
            bcc: [],
            subject: GmailOutgoing.forwardSubject(conversation.subject),
            isNewMessage: true
        )
        beginCompose()
    }

    func archiveConversation(_ id: Conversation.ID) {
        guard let conversation = store.conversation(id: id) else { return }
        if conversation.mailbox == .trash || conversation.mailbox == .spam { return }
        if selectedConversationID == id {
            markReadTask?.cancel()
        }
        let nextID = adjacentConversationID(afterDeleting: id)
        store.moveConversation(id, to: .archive)
        MailNotifications.shared.refreshDockBadge()
        if selectedConversationID == id, !conversation.isPinned {
            if let nextID {
                selectConversation(nextID)
            } else {
                selectedConversationID = nil
            }
        }
        Task {
            try? await db.updateMailbox(id: id, mailbox: .archive, inboxTab: nil)
            if !conversation.isFork {
                await modifyGmailThread(conversation, add: [], remove: ["INBOX"])
            }
        }
    }

    func setSpam(_ id: Conversation.ID, spam: Bool) {
        guard let conversation = store.conversation(id: id) else { return }
        if selectedConversationID == id {
            markReadTask?.cancel()
        }
        let nextID = adjacentConversationID(afterDeleting: id)
        if spam {
            store.moveConversation(id, to: .spam)
        } else {
            store.moveConversation(id, to: .inbox)
        }
        MailNotifications.shared.refreshDockBadge()
        if selectedConversationID == id, !conversation.isPinned {
            if let nextID {
                selectConversation(nextID)
            } else {
                selectedConversationID = nil
            }
        }
        Task {
            if spam {
                try? await db.updateMailbox(id: id, mailbox: .spam, inboxTab: nil)
                if !conversation.isFork {
                    await modifyGmailThread(conversation, add: ["SPAM"], remove: ["INBOX"])
                }
            } else {
                try? await db.updateMailbox(id: id, mailbox: .inbox, inboxTab: .primary)
                if !conversation.isFork {
                    await modifyGmailThread(conversation, add: ["INBOX"], remove: ["SPAM"])
                }
            }
        }
    }

    func deleteMessage(_ message: Message) {
        guard message.gmailMessageID != nil else { return }
        guard let conversation = store.conversation(id: message.conversationID) else { return }
        let remaining = store.messages(in: conversation.id).filter { $0.id != message.id }
        if remaining.isEmpty {
            deleteConversation(conversation.id)
            return
        }
        store.removeMessage(message.id)
        Task {
            try? await db.deleteMessage(id: message.id)
            await trashGmailMessage(message, accountEmail: conversation.accountID)
        }
    }

    func sendReply(
        conversation: Conversation,
        body: String,
        recipients: [String],
        attachments: [Attachment],
        cc: [String] = [],
        bcc: [String] = [],
        labelNames: [String] = []
    ) {
        var to = GmailOutgoing.uniquedEmails(recipients)
        let copied = GmailOutgoing.uniquedEmails(cc)
        let hidden = GmailOutgoing.uniquedEmails(bcc)
        if to.isEmpty {
            to = [conversation.accountID]
        }
        let inReplyTo = store.messages(in: conversation.id).last
        let signed = AppPreferences.shared.signature.appended(to: body, isReply: true)
        let message = store.send(
            conversationID: conversation.id,
            from: conversation.accountID,
            body: signed,
            recipients: to,
            attachments: attachments,
            cc: copied,
            bcc: hidden
        )
        enqueueSend(
            message: message,
            conversationID: conversation.id,
            createdConversation: false,
            accountEmail: conversation.accountID,
            to: to,
            cc: copied,
            bcc: hidden,
            subject: GmailOutgoing.replySubject(conversation.subject),
            body: body,
            attachments: attachments,
            threadID: conversation.gmailThreadID,
            inReplyTo: inReplyTo,
            labelNames: labelNames
        )
    }

    func sendNew(
        from account: Account,
        to: [String],
        subject: String,
        body: String,
        attachments: [Attachment],
        cc: [String] = [],
        bcc: [String] = [],
        labelNames: [String] = []
    ) {
        let recipients = GmailOutgoing.uniquedEmails(to)
        let copied = GmailOutgoing.uniquedEmails(cc)
        let hidden = GmailOutgoing.uniquedEmails(bcc)
        guard !recipients.isEmpty else { return }
        let signed = AppPreferences.shared.signature.appended(to: body, isReply: false)
        let conversation = store.createConversation(
            accountID: account.email,
            to: recipients,
            subject: subject,
            body: signed,
            attachments: attachments,
            cc: copied,
            bcc: hidden
        )
        guard let message = store.messages(in: conversation.id).last else { return }
        selectInboxTab(.primary)
        selectConversation(conversation.id)
        enqueueSend(
            message: message,
            conversationID: conversation.id,
            createdConversation: true,
            accountEmail: account.email,
            to: recipients,
            cc: copied,
            bcc: hidden,
            subject: subject,
            body: body,
            attachments: attachments,
            threadID: nil,
            inReplyTo: nil,
            labelNames: labelNames
        )
    }

    private func enqueueSend(
        message: Message,
        conversationID: Conversation.ID,
        createdConversation: Bool,
        accountEmail: String,
        to: [String],
        cc: [String],
        bcc: [String],
        subject: String,
        body: String,
        attachments: [Attachment],
        threadID: String?,
        inReplyTo: Message?,
        labelNames: [String]
    ) {
        let messageID = message.id
        let task = Task { @MainActor [weak self] in
            try? await Task.sleep(for: .seconds(5))
            guard !Task.isCancelled else { return }
            await self?.flushQueuedSend(messageID)
        }
        queuedSends[messageID] = QueuedSend(
            messageID: messageID,
            conversationID: conversationID,
            createdConversation: createdConversation,
            accountEmail: accountEmail,
            to: to,
            cc: cc,
            bcc: bcc,
            subject: subject,
            body: body,
            attachments: attachments,
            threadID: threadID,
            inReplyTo: inReplyTo,
            labelNames: labelNames,
            task: task
        )
        queuedSendIDs.insert(messageID)
    }

    private func flushQueuedSend(_ id: Message.ID) async {
        guard let job = queuedSends[id] else { return }
        if !isLiveGoogleSession {
            queuedSends[id] = nil
            queuedSendIDs.remove(id)
            return
        }
        do {
            let ingestedID = try await sendMail(
                accountEmail: job.accountEmail,
                to: job.to,
                cc: job.cc,
                bcc: job.bcc,
                subject: job.subject,
                body: job.body,
                attachments: job.attachments,
                threadID: job.threadID,
                inReplyTo: job.inReplyTo,
                labelNames: job.labelNames
            )
            queuedSends[id] = nil
            queuedSendIDs.remove(id)
            store.removeMessage(id)
            if job.createdConversation {
                let wasSelected = selectedConversationID == job.conversationID
                store.removeConversations([job.conversationID])
                if wasSelected, let ingestedID {
                    selectConversation(ingestedID)
                }
            }
        } catch {
            queuedSends[id] = nil
            queuedSendIDs.remove(id)
            dropQueuedMessage(job)
            restoredDraft = RestoredDraft(
                conversationID: job.createdConversation ? nil : job.conversationID,
                body: job.body,
                attachments: job.attachments,
                recipients: job.to,
                cc: job.cc,
                bcc: job.bcc,
                subject: job.subject,
                isNewMessage: job.createdConversation
            )
            if job.createdConversation {
                beginCompose()
            }
        }
    }

    private func dropQueuedMessage(_ job: QueuedSend) {
        store.removeMessage(job.messageID)
        if job.createdConversation {
            store.removeConversations([job.conversationID])
        }
    }

    @discardableResult
    private func sendMail(
        accountEmail: String,
        to: [String],
        cc: [String],
        bcc: [String],
        subject: String,
        body: String,
        attachments: [Attachment],
        threadID: String?,
        inReplyTo: Message?,
        labelNames: [String]
    ) async throws -> Conversation.ID? {
        guard let account = store.accounts.first(where: { $0.email == accountEmail })
                ?? store.accounts.first(where: { $0.email.lowercased() == accountEmail.lowercased() })
        else { return nil }

        isSending = true
        sendError = nil
        defer { isSending = false }

        do {
            let payloads = try await outgoingAttachments(attachments)
            let html: String
            let plain: String
            let signed = AppPreferences.shared.signature.appended(to: body, isReply: inReplyTo != nil)
            if MailHTML.looksLikeHTML(signed) {
                html = signed
                let stripped = QuoteClipper.htmlToText(signed)
                    .trimmingCharacters(in: .whitespacesAndNewlines)
                plain = stripped.isEmpty ? " " : stripped
            } else {
                plain = signed
                html = MailComposeHTML.wrapPlain(signed)
            }
            let rfc822 = GmailOutgoing.rfc822(
                fromName: account.displayName,
                fromEmail: account.email,
                to: to,
                cc: cc,
                bcc: bcc,
                subject: subject,
                body: plain,
                htmlBody: html,
                attachments: payloads,
                inReplyTo: inReplyTo?.rfcMessageID,
                references: GmailOutgoing.references(
                    existing: inReplyTo?.rfcReferences,
                    messageID: inReplyTo?.rfcMessageID
                )
            )
            let token = try await googleAuth.validAccessToken(for: account.email)
            let sent = try await GmailAPIClient(accessToken: token).sendMessage(
                rfc822: rfc822,
                threadId: threadID
            )
            let sentThreadID = sent.threadId ?? threadID ?? sent.id
            print("[z8l] sent \(sent.id) thread \(sentThreadID)")
            await applyGmailLabels(names: labelNames, threadID: sentThreadID, token: token)
            do {
                return try await ingestSentThread(email: account.email, token: token, threadID: sentThreadID)
            } catch {
                print("[z8l] sent, but refresh failed: \(error)")
                return nil
            }
        } catch {
            sendError = error.localizedDescription
            print("[z8l] send failed: \(error)")
            throw error
        }
    }

    private func outgoingAttachments(_ attachments: [Attachment]) async throws -> [OutgoingAttachment] {
        var result: [OutgoingAttachment] = []
        for attachment in attachments {
            guard let data = await loadAttachmentData(attachment), !data.isEmpty else {
                throw GmailAPIError.http(0, "Could not read “\(attachment.filename)” for sending.")
            }
            result.append(
                OutgoingAttachment(
                    filename: attachment.filename,
                    mimeType: GmailOutgoing.mimeType(for: attachment),
                    data: data
                )
            )
        }
        return result
    }

    private func ingestSentThread(email: String, token: String, threadID: String) async throws -> Conversation.ID? {
        let mail = try await GmailSync.hydrate(
            email: email,
            accessToken: token,
            threadIDs: [threadID],
            detail: .full
        )
        guard !mail.conversations.isEmpty else { return nil }
        if let account = store.accounts.first(where: { $0.email == email }) {
            try await db.upsertMail(
                account: account,
                conversations: mail.conversations,
                messages: mail.messages,
                people: mail.people,
                historyID: nil,
                replaceMessages: true
            )
        }
        store.ingest(
            conversations: mail.conversations,
            messages: mail.messages,
            people: mail.people
        )
        persistForks()
        return mail.conversations.first?.id
    }

    var workDomains: [String] {
        TeamAlignment.workDomains(fromAccountEmails: store.accounts.map(\.email))
    }

    func pendingDomainTeamEmails() -> [String] {
        let domains = Set(workDomains)
        guard !domains.isEmpty else { return [] }
        let selves = Set(store.accounts.map { TeamAlignment.normalize($0.email) })
        return store.knownEmails().filter { email in
            guard let domain = TeamAlignment.domain(of: email) else { return false }
            guard domains.contains(domain) else { return false }
            guard !selves.contains(email) else { return false }
            return !teamEmails.contains(email)
        }.sorted()
    }

    @discardableResult
    func addTeamMember(_ raw: String) -> Bool {
        let email = TeamAlignment.normalize(raw)
        guard TeamAlignment.isValidEmail(email) else { return false }
        if store.isSelf(email) { return false }
        guard teamEmails.insert(email).inserted else { return true }
        persistTeamMember(email, adding: true)
        return true
    }

    func removeTeamMember(_ email: String) {
        let key = TeamAlignment.normalize(email)
        teamEmails.remove(key)
        persistTeamMember(key, adding: false)
    }

    @discardableResult
    func autoAddTeamFromDomains() -> Int {
        let pending = pendingDomainTeamEmails()
        for email in pending {
            teamEmails.insert(email)
            persistTeamMember(email, adding: true)
        }
        return pending.count
    }

    private func persistTeamMember(_ email: String, adding: Bool) {
        if ProcessInfo.processInfo.environment["Z8L_FIXTURES"] == "1" { return }
        Task {
            do {
                try await db.start()
                if adding {
                    try await db.upsertTeamMember(email)
                } else {
                    try await db.deleteTeamMember(email)
                }
            } catch {
                print("[z8l] team: \(error)")
            }
        }
    }

    func pruneSelection() {
        if let selectedConversationID,
           navigableConversations.contains(where: { $0.id == selectedConversationID }) {
            return
        }
        selectedConversationID = nil
        markReadTask?.cancel()
    }

    func conversationAppeared(_ id: Conversation.ID) {
        guard didFinishInitialSync else { return }
        let visible = visibleConversations
        guard let index = visible.firstIndex(where: { $0.id == id }) else { return }
        if index + 8 >= visible.count {
            Task { await loadMore() }
        }
    }

    func focusSearch() {
        searchFocusNonce += 1
    }

    func searchQueryDidChange() {
        scheduleGmailSearch(delayMilliseconds: 180)
    }

    func submitSearch() {
        scheduleGmailSearch(delayMilliseconds: 0)
    }

    private func scheduleGmailSearch(delayMilliseconds: UInt64) {
        searchTask?.cancel()
        isSearchingRemote = false
        let query = MailSearch.normalized(searchText)
        guard !query.isEmpty else {
            searchQueryKey = ""
            return
        }
        searchGeneration += 1
        let generation = searchGeneration
        searchTask = Task { [weak self] in
            if delayMilliseconds > 0 {
                try? await Task.sleep(for: .milliseconds(delayMilliseconds))
                guard !Task.isCancelled else { return }
            }
            await self?.runGmailSearch(query, generation: generation)
        }
    }

    func loadMore() async {
        if ProcessInfo.processInfo.environment["Z8L_FIXTURES"] == "1" { return }
        if ProcessInfo.processInfo.environment["XCODE_RUNNING_FOR_PREVIEWS"] == "1" { return }
        let query = searchText.trimmingCharacters(in: .whitespacesAndNewlines)
        if query.isEmpty {
            await loadMoreMailbox()
        } else {
            await runGmailSearch(query, generation: searchGeneration, loadingMore: true)
        }
    }

    func loadMoreIfSparse() async {
        guard didFinishInitialSync else { return }
        if ProcessInfo.processInfo.environment["Z8L_FIXTURES"] == "1" { return }
        if ProcessInfo.processInfo.environment["XCODE_RUNNING_FOR_PREVIEWS"] == "1" { return }
        let query = searchText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard query.isEmpty else { return }
        if visibleConversations.count >= 30 { return }
        await loadMoreMailbox()
    }

    static func previewPopulated() -> AppState {
        let state = AppState()
        state.store.addAccount(Fixtures.personal)
        state.inboxTab = .primary
        state.selectedConversationID = FixtureID.offsite
        return state
    }

    private func pruneToSingleAccount() {
        let preferred = googleAuth.restoreSession()?.email ?? store.accounts.first?.email
        guard let preferred else { return }
        if store.accounts.contains(where: { $0.email == preferred }) == false,
           let session = googleAuth.restoreSession()
        {
            store.addAccount(session.account)
        }
        for account in store.accounts.filter({ $0.email != preferred }) {
            store.removeAccount(account.id)
        }
    }

    private func scheduleMarkRead(_ id: Conversation.ID) {
        markReadTask?.cancel()
        guard store.conversation(id: id)?.unread == true else { return }
        markReadTask = Task { @MainActor [weak self] in
            do {
                try await Task.sleep(for: .seconds(2))
            } catch {
                return
            }
            guard let self, !Task.isCancelled else { return }
            guard self.selectedConversationID == id else { return }
            self.markConversationRead(id)
        }
    }

    private func markConversationRead(_ id: Conversation.ID) {
        let conversation = store.conversation(id: id)
        let wasUnread = conversation?.unread == true
        store.markRead(id)
        if let conversation {
            MailNotifications.shared.clear(for: conversation)
        }
        MailNotifications.shared.refreshDockBadge()
        Task {
            try? await db.markRead(id: id)
            if wasUnread {
                await removeGmailUnread(id)
            }
        }
    }

    private func removeGmailUnread(_ id: Conversation.ID) async {
        guard
            let conversation = store.conversation(id: id),
            !conversation.isFork,
            let threadID = conversation.gmailThreadID
        else { return }
        do {
            let token = try await googleAuth.validAccessToken(for: conversation.accountID)
            try await GmailAPIClient(accessToken: token).modifyThread(
                id: threadID,
                removeLabelIds: ["UNREAD"]
            )
        } catch {
            print("[z8l] gmail mark-read failed: \(error)")
        }
    }

    private func addGmailUnread(_ id: Conversation.ID) async {
        guard
            let conversation = store.conversation(id: id),
            !conversation.isFork,
            let threadID = conversation.gmailThreadID
        else { return }
        do {
            let token = try await googleAuth.validAccessToken(for: conversation.accountID)
            try await GmailAPIClient(accessToken: token).modifyThread(
                id: threadID,
                addLabelIds: ["UNREAD"]
            )
        } catch {
            print("[z8l] gmail mark-unread failed: \(error)")
        }
    }

    private func adjacentConversationID(afterDeleting id: Conversation.ID) -> Conversation.ID? {
        let list = navigableConversations
        guard let index = list.firstIndex(where: { $0.id == id }) else { return nil }
        if list.indices.contains(index + 1) {
            return list[index + 1].id
        }
        if index > 0 {
            return list[index - 1].id
        }
        return nil
    }

    private func trashGmail(_ conversation: Conversation) async {
        guard isLiveGoogleSession, let threadID = conversation.gmailThreadID else { return }
        do {
            let token = try await googleAuth.validAccessToken(for: conversation.accountID)
            try await GmailAPIClient(accessToken: token).trashThread(id: threadID)
        } catch {
            print("[z8l] gmail trash failed: \(error)")
        }
    }

    private func trashGmailMessage(_ message: Message, accountEmail: String) async {
        guard isLiveGoogleSession, let id = message.gmailMessageID else { return }
        do {
            let token = try await googleAuth.validAccessToken(for: accountEmail)
            try await GmailAPIClient(accessToken: token).trashMessage(id: id)
        } catch {
            print("[z8l] gmail message trash failed: \(error)")
        }
    }

    private func modifyGmailThread(_ conversation: Conversation, add: [String], remove: [String]) async {
        guard isLiveGoogleSession, let threadID = conversation.gmailThreadID else { return }
        do {
            let token = try await googleAuth.validAccessToken(for: conversation.accountID)
            try await GmailAPIClient(accessToken: token).modifyThread(
                id: threadID,
                addLabelIds: add,
                removeLabelIds: remove
            )
        } catch {
            print("[z8l] gmail modify failed: \(error)")
        }
    }

    private func loadGmailLabels(token: String) async throws {
        let labels = try await GmailAPIClient(accessToken: token).listLabels()
        gmailLabels = labels
            .filter(\.isUserLabel)
            .sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
    }

    func refreshUserLabels() async {
        guard let email = currentAccount?.email else { return }
        do {
            let token = try await googleAuth.validAccessToken(for: email)
            try await loadGmailLabels(token: token)
        } catch {
            print("[z8l] labels refresh failed: \(error)")
        }
    }

    func createUserLabel(named name: String) async throws {
        let trimmed = Self.normalizedLabelName(name)
        guard !trimmed.isEmpty else { throw GmailLabelError.emptyName }
        try ensureUniqueLabelName(trimmed)
        if !isLiveGoogleSession {
            insertUserLabel(GmailLabel(id: "local-\(UUID().uuidString)", name: trimmed, type: "user"))
            return
        }
        let email = try requireAccountEmail()
        let token = try await googleAuth.validAccessToken(for: email)
        let created = try await GmailAPIClient(accessToken: token).createLabel(name: trimmed)
        insertUserLabel(created)
    }

    func renameUserLabel(id: String, to name: String) async throws {
        let trimmed = Self.normalizedLabelName(name)
        guard !trimmed.isEmpty else { throw GmailLabelError.emptyName }
        try ensureUniqueLabelName(trimmed, ignoringID: id)
        if !isLiveGoogleSession {
            guard let index = gmailLabels.firstIndex(where: { $0.id == id }) else { return }
            gmailLabels[index].name = trimmed
            sortUserLabels()
            return
        }
        let email = try requireAccountEmail()
        let token = try await googleAuth.validAccessToken(for: email)
        let updated = try await GmailAPIClient(accessToken: token).updateLabel(
            id: id,
            name: trimmed,
            color: gmailLabels.first { $0.id == id }?.color
        )
        if let index = gmailLabels.firstIndex(where: { $0.id == id }) {
            gmailLabels[index] = updated
        } else {
            gmailLabels.append(updated)
        }
        sortUserLabels()
    }

    func deleteUserLabel(id: String) async throws {
        if !isLiveGoogleSession {
            gmailLabels.removeAll { $0.id == id }
            AppPreferences.shared.clearLabelHotkey(id)
            return
        }
        let email = try requireAccountEmail()
        let token = try await googleAuth.validAccessToken(for: email)
        try await GmailAPIClient(accessToken: token).deleteLabel(id: id)
        gmailLabels.removeAll { $0.id == id }
        AppPreferences.shared.clearLabelHotkey(id)
    }

    func setUserLabelColor(id: String, color: GmailLabelColor?) async throws {
        guard let current = gmailLabels.first(where: { $0.id == id }) else { return }
        if !isLiveGoogleSession {
            guard let index = gmailLabels.firstIndex(where: { $0.id == id }) else { return }
            gmailLabels[index].color = color
            return
        }
        let email = try requireAccountEmail()
        let token = try await googleAuth.validAccessToken(for: email)
        let updated = try await GmailAPIClient(accessToken: token).updateLabel(
            id: id,
            name: current.name,
            color: color
        )
        insertUserLabel(updated)
    }

    func toggleUserLabel(_ labelID: String, on conversationID: Conversation.ID?) {
        guard let conversationID, let conversation = store.conversation(id: conversationID) else { return }
        var ids = conversation.userLabelIDs
        let adding: Bool
        if let index = ids.firstIndex(of: labelID) {
            ids.remove(at: index)
            adding = false
        } else {
            ids.append(labelID)
            adding = true
        }
        store.setUserLabelIDs(conversationID, labelIDs: ids)
        Task { try? await db.updateUserLabelIDs(id: conversationID, labelIDs: ids) }
        Task {
            if adding {
                await modifyGmailThread(conversation, add: [labelID], remove: [])
            } else {
                await modifyGmailThread(conversation, add: [], remove: [labelID])
            }
        }
    }

    func userLabels(on conversation: Conversation) -> [GmailLabel] {
        conversation.userLabelIDs.map { id in
            gmailLabels.first { $0.id == id } ?? GmailLabel(id: id, name: id, type: "user")
        }
    }

    private func insertUserLabel(_ label: GmailLabel) {
        if let index = gmailLabels.firstIndex(where: { $0.id == label.id }) {
            gmailLabels[index] = label
        } else {
            gmailLabels.append(label)
        }
        sortUserLabels()
    }

    private func sortUserLabels() {
        gmailLabels.sort { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
    }

    private func ensureUniqueLabelName(_ name: String, ignoringID: String? = nil) throws {
        let taken = gmailLabels.contains {
            $0.id != ignoringID && $0.name.caseInsensitiveCompare(name) == .orderedSame
        }
        if taken { throw GmailLabelError.duplicate(name) }
    }

    private func requireAccountEmail() throws -> String {
        guard let email = currentAccount?.email else { throw GmailLabelError.notSignedIn }
        return email
    }

    private static func normalizedLabelName(_ name: String) -> String {
        name.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private func applyGmailLabels(names: [String], threadID: String, token: String) async {
        let wanted = names
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
        guard !wanted.isEmpty else { return }
        do {
            var known = gmailLabels
            if known.isEmpty {
                known = try await GmailAPIClient(accessToken: token).listLabels().filter(\.isUserLabel)
            }
            var ids: [String] = []
            let client = GmailAPIClient(accessToken: token)
            for name in wanted {
                if let existing = known.first(where: { $0.name.lowercased() == name.lowercased() }) {
                    ids.append(existing.id)
                    continue
                }
                let created = try await client.createLabel(name: name)
                known.append(created)
                ids.append(created.id)
            }
            gmailLabels = known.sorted {
                $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending
            }
            if !ids.isEmpty {
                try await client.modifyThread(id: threadID, addLabelIds: ids)
            }
        } catch {
            print("[z8l] apply labels failed: \(error)")
        }
    }

    private func writePasteboard(_ string: String) {
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(string, forType: .string)
    }

    private func quotedLines(_ text: String) -> String {
        text.split(omittingEmptySubsequences: false, whereSeparator: \.isNewline)
            .map { line in
                let value = String(line)
                if value.hasPrefix(">") { return value }
                return "> \(value)"
            }
            .joined(separator: "\n")
    }

    private func forwardedBody(message: Message, conversation: Conversation) -> String {
        let name = store.person(for: message.from).name
        let from = "\(name) <\(message.from)>"
        let date = message.sentAt.formatted(date: .long, time: .shortened)
        let to = message.recipientEmails.joined(separator: ", ")
        return """

        ---------- Forwarded message ---------
        From: \(from)
        Date: \(date)
        Subject: \(conversation.subject)
        To: \(to)

        \(message.body)
        """
    }

    private func permanentlyDeleteGmail(_ conversation: Conversation) async {
        guard isLiveGoogleSession, let threadID = conversation.gmailThreadID else { return }
        do {
            let token = try await googleAuth.validAccessToken(for: conversation.accountID)
            try await GmailAPIClient(accessToken: token).deleteThread(id: threadID)
        } catch {
            print("[z8l] gmail delete failed: \(error)")
        }
    }

    private func startLiveSync() {
        liveSyncTask?.cancel()
        activationTask?.cancel()
        liveSyncTask = Task.detached { [weak self] in
            do {
                try await Task.sleep(for: .seconds(2))
            } catch {
                return
            }
            while !Task.isCancelled {
                await self?.pollAccount()
                do {
                    try await Task.sleep(for: .seconds(2))
                } catch {
                    return
                }
            }
        }
        activationTask = Task.detached { [weak self] in
            let notifications = NotificationCenter.default.notifications(
                named: NSApplication.didBecomeActiveNotification
            )
            for await _ in notifications {
                if Task.isCancelled { return }
                await self?.pollAccount()
            }
        }
    }

    private func pollAccount() async {
        guard let email = currentAccount?.email, TokenStore.load(email: email) != nil else { return }
        isChecking = true
        var succeeded = false
        defer {
            isChecking = false
            if succeeded {
                lastCheckedAt = Date()
            }
        }
        if Task.isCancelled { return }
        succeeded = await syncAccount(email, kind: .automatic, userVisible: false)
    }

    private enum SyncKind {
        case full
        case automatic
    }

    @discardableResult
    private func syncAccount(_ email: String, kind: SyncKind, userVisible: Bool) async -> Bool {
        guard TokenStore.load(email: email) != nil else { return false }
        guard !syncingEmails.contains(email) else { return true }
        syncingEmails.insert(email)
        if userVisible {
            visibleSyncCount += 1
            syncFraction = 0.02
            syncLabel = "Syncing \(email)…"
        }
        defer {
            syncingEmails.remove(email)
            if userVisible {
                visibleSyncCount = max(0, visibleSyncCount - 1)
                if visibleSyncCount == 0 {
                    syncFraction = 0
                    syncLabel = ""
                }
            }
        }
        do {
            try await runSync(email: email, kind: kind, userVisible: userVisible, forceRefresh: false)
            authError = nil
            return true
        } catch is CancellationError {
            return false
        } catch let error as GmailAPIError where error.isUnauthorized {
            do {
                print("[z8l] Gmail 401 for \(email), forcing token refresh")
                try await runSync(email: email, kind: kind, userVisible: userVisible, forceRefresh: true)
                authError = nil
                return true
            } catch is CancellationError {
                return false
            } catch {
                recordSyncFailure(error, userVisible: userVisible)
                return false
            }
        } catch {
            recordSyncFailure(error, userVisible: userVisible)
            return false
        }
    }

    private func runSync(
        email: String,
        kind: SyncKind,
        userVisible: Bool,
        forceRefresh: Bool
    ) async throws {
        let token = try await googleAuth.validAccessToken(for: email, forceRefresh: forceRefresh)
        switch kind {
        case .full:
            try await runFullSync(email: email, token: token, userVisible: userVisible)
        case .automatic:
            var didFull = false
            if let historyID = historyIDs[email], !historyID.isEmpty {
                do {
                    try await runIncrementalSync(email: email, token: token, historyID: historyID)
                } catch GmailSyncError.historyExpired {
                    print("[z8l] history expired for \(email), full sync")
                    try await runFullSync(email: email, token: token, userVisible: userVisible)
                    didFull = true
                }
            } else {
                try await runFullSync(email: email, token: token, userVisible: userVisible)
                didFull = true
            }
            if !didFull {
                try await runPeekNew(email: email, token: token)
            }
        }
        try? await loadGmailLabels(token: token)
        await recategorizeInboxTabsIfNeeded(email: email, token: token)
    }

    private func recategorizeInboxTabsIfNeeded(email: String, token: String) async {
        let flag = "z8l.inboxTabFromLatestMessage.v1"
        let defaults = UserDefaults.standard
        guard defaults.object(forKey: flag) == nil else { return }
        var threadIDs: [String] = []
        var seen = Set<String>()
        for tab in [InboxTab.social, .promotions, .updates, .forums] {
            for conversation in store.conversations(in: .inbox, accountID: email, tab: tab, search: "") {
                guard let threadID = conversation.gmailThreadID, seen.insert(threadID).inserted else { continue }
                threadIDs.append(threadID)
            }
        }
        guard !threadIDs.isEmpty else {
            defaults.set(true, forKey: flag)
            return
        }
        do {
            let mail = try await GmailSync.hydrate(
                email: email,
                accessToken: token,
                threadIDs: threadIDs,
                detail: .metadata
            )
            try await applySyncedMail(
                mail,
                email: email,
                persistHistory: false,
                applyCursors: false,
                refreshProfilePhotos: false,
                token: token
            )
            defaults.set(true, forKey: flag)
            print("[z8l] recategorized \(mail.conversations.count) inbox threads from latest message")
        } catch {
            print("[z8l] inbox tab recategorize failed: \(error)")
        }
    }

    private func recordSyncFailure(_ error: Error, userVisible: Bool) {
        let authFailure = Self.isGoogleAuthFailure(error)
        if userVisible || authFailure {
            authError = error.localizedDescription
        }
        print("[z8l] sync failed: \(error)")
    }

    private static func isGoogleAuthFailure(_ error: Error) -> Bool {
        if error is GoogleAuthError { return true }
        guard let api = error as? GmailAPIError else { return false }
        if api.isUnauthorized { return true }
        if case .http(403, _) = api { return true }
        return false
    }

    private func runFullSync(email: String, token: String, userVisible: Bool) async throws {
        let mail = try await GmailSync.pull(
            email: email,
            accessToken: token,
            progress: { [weak self] fraction, label in
                guard userVisible else { return }
                await MainActor.run {
                    self?.syncFraction = fraction
                    self?.syncLabel = label
                }
            },
            onInbox: { [weak self] inbox in
                guard let self else { return }
                do {
                    try await self.applySyncedMail(
                        inbox,
                        email: email,
                        persistHistory: false,
                        applyCursors: false,
                        refreshProfilePhotos: false,
                        token: token
                    )
                } catch {
                    print("[z8l] inbox preview failed: \(error)")
                }
            }
        )
        try await applySyncedMail(
            mail,
            email: email,
            persistHistory: true,
            applyCursors: true,
            refreshProfilePhotos: true,
            token: token
        )
        print("[z8l] synced \(mail.conversations.count) threads for \(email)")
    }

    private func applySyncedMail(
        _ mail: SyncedMail,
        email: String,
        persistHistory: Bool,
        applyCursors: Bool,
        refreshProfilePhotos: Bool,
        token: String
    ) async throws {
        if let account = store.accounts.first(where: { $0.email == email }) {
            try await db.upsertMail(
                account: account,
                conversations: mail.conversations,
                messages: mail.messages,
                people: mail.people,
                historyID: persistHistory ? mail.historyID : nil
            )
        }
        store.ingest(
            conversations: mail.conversations,
            messages: mail.messages,
            people: mail.people
        )
        persistForks()
        if persistHistory, let historyID = mail.historyID, !historyID.isEmpty {
            historyIDs[email] = historyID
            MailWatchState.publish(historyByEmail: historyIDs)
        }
        if applyCursors {
            applyPageCursors(mail.pageCursors, email: email, replacingPrefix: "\(email)|box:")
        }
        pruneSelection()
        if selectedConversationID == nil {
            selectedConversationID = visibleConversations.first?.id
        }
        if refreshProfilePhotos {
            await refreshPhotos(for: email, token: token)
        }
        MailNotifications.shared.refreshDockBadge()
    }

    func ensureFullThread(_ id: Conversation.ID) async {
        await hydrateFullThread(id, selectionGeneration: nil)
    }

    private func hydrateFullThread(_ id: Conversation.ID, selectionGeneration: Int?) async {
        await Task.yield()
        if let selectionGeneration, selectionGeneration != hydrateGeneration { return }
        guard !Task.isCancelled else { return }
        store.materializeDisplay(in: id)
        guard isLiveGoogleSession else { return }
        guard let conversation = store.conversation(id: id),
              let threadID = conversation.gmailThreadID
        else { return }
        if let parentID = conversation.forkParentID {
            await hydrateFullThread(parentID, selectionGeneration: selectionGeneration)
            store.materializeDisplay(in: id)
            return
        }
        let existing = store.messages(in: id)
        if !existing.isEmpty, existing.allSatisfy({ !$0.isPartial }) { return }
        guard inflightHydrates.insert(id).inserted else { return }
        let showProgress = selectedConversationID == id
        if showProgress {
            hydratingThreadIDs.insert(id)
        }
        defer {
            inflightHydrates.remove(id)
            hydratingThreadIDs.remove(id)
        }
        do {
            let token = try await googleAuth.validAccessToken(for: conversation.accountID)
            if let selectionGeneration, selectionGeneration != hydrateGeneration { return }
            guard !Task.isCancelled else { return }
            let mail = try await GmailSync.hydrate(
                email: conversation.accountID,
                accessToken: token,
                threadIDs: [threadID],
                detail: .full
            )
            if let selectionGeneration, selectionGeneration != hydrateGeneration { return }
            guard !Task.isCancelled else { return }
            guard !mail.conversations.isEmpty else { return }
            if let account = store.accounts.first(where: { $0.email == conversation.accountID }) {
                try await db.upsertMail(
                    account: account,
                    conversations: mail.conversations,
                    messages: mail.messages,
                    people: mail.people,
                    historyID: nil,
                    replaceMessages: true
                )
            }
            if let selectionGeneration, selectionGeneration != hydrateGeneration { return }
            guard !Task.isCancelled else { return }
            store.ingest(
                conversations: mail.conversations,
                messages: mail.messages,
                people: mail.people
            )
            persistForks()
        } catch is CancellationError {
            return
        } catch {
            print("[z8l] full thread fetch failed: \(error)")
        }
    }

    private func prefetchNeighborThreads(of id: Conversation.ID) {
        let list = navigableConversations
        guard let index = list.firstIndex(where: { $0.id == id }) else { return }
        var neighbors: [Conversation.ID] = []
        if list.indices.contains(index + 1) {
            neighbors.append(list[index + 1].id)
        }
        if list.indices.contains(index - 1) {
            neighbors.append(list[index - 1].id)
        }
        for neighbor in neighbors {
            Task { await ensureFullThread(neighbor) }
        }
    }

    private func runIncrementalSync(email: String, token: String, historyID: String) async throws {
        let delta = try await GmailSync.pullChanges(
            email: email,
            accessToken: token,
            startHistoryId: historyID
        )
        guard let account = store.accounts.first(where: { $0.email == email }) else { return }
        let knownIDs = store.knownMessageIDs()
        try await db.applyDelta(
            account: account,
            conversations: delta.conversations,
            messages: delta.messages,
            people: delta.people,
            removedConversationIDs: delta.removedConversationIDs,
            historyID: delta.historyID
        )
        if !delta.conversations.isEmpty {
            store.ingest(
                conversations: delta.conversations,
                messages: delta.messages,
                people: delta.people
            )
            persistForks()
            if didFinishInitialSync {
                MailNotifications.shared.notifyNewMail(
                    incoming: delta.messages,
                    previouslyKnown: knownIDs,
                    store: store
                )
            }
        }
        if !delta.removedConversationIDs.isEmpty {
            store.removeConversations(delta.removedConversationIDs)
            pruneSelection()
        }
        historyIDs[email] = delta.historyID
        MailWatchState.publish(historyByEmail: historyIDs)
        if !delta.conversations.isEmpty || !delta.removedConversationIDs.isEmpty {
            await refreshPhotos(for: email, token: token)
            print(
                "[z8l] live \(email): \(delta.conversations.count) updated, \(delta.removedConversationIDs.count) removed"
            )
        }
        MailNotifications.shared.refreshDockBadge()
    }

    private func runPeekNew(email: String, token: String) async throws {
        let known = store.gmailThreadIDs(for: email)
        let mail = try await GmailSync.peekNewThreads(
            email: email,
            accessToken: token,
            knownThreadIDs: known
        )
        guard !mail.conversations.isEmpty else { return }
        let knownIDs = store.knownMessageIDs()
        if let account = store.accounts.first(where: { $0.email == email }) {
            try await db.upsertMail(
                account: account,
                conversations: mail.conversations,
                messages: mail.messages,
                people: mail.people,
                historyID: nil,
                replaceMessages: true
            )
        }
        store.ingest(
            conversations: mail.conversations,
            messages: mail.messages,
            people: mail.people
        )
        persistForks()
        if didFinishInitialSync {
            MailNotifications.shared.notifyNewMail(
                incoming: mail.messages,
                previouslyKnown: knownIDs,
                store: store
            )
        }
        MailNotifications.shared.refreshDockBadge()
        print("[z8l] peek \(email): \(mail.conversations.count) new threads")
    }

    private func refreshPhotos(for email: String, token: String) async {
        let session = TokenStore.load(email: email)
        let emails = Array(store.people.keys) + store.accounts.map(\.email)
        let hits = await ProfilePhotoSync.refresh(
            accountEmail: email,
            accessToken: token,
            pictureURL: session?.pictureURL,
            emails: emails
        )
        if !hits.names.isEmpty {
            store.mergeDirectoryNames(hits.names)
        }
        guard !hits.photos.isEmpty else { return }
        store.hydratePhotos(hits.photos)
        print("[z8l] cached \(hits.photos.count) profile photos")
    }

    private var isLiveGoogleSession: Bool {
        ProcessInfo.processInfo.environment["Z8L_FIXTURES"] != "1"
            && ProcessInfo.processInfo.environment["XCODE_RUNNING_FOR_PREVIEWS"] != "1"
    }

    private func mailboxCursorKey(email: String) -> String {
        if showingUnread {
            return "\(email)|unread"
        }
        if let inboxTab {
            if inboxTab == .primary, foldsSentIntoInbox {
                return "\(email)|tab:primary+sent"
            }
            return "\(email)|tab:\(inboxTab.rawValue)"
        }
        return "\(email)|box:\(mailbox.rawValue)"
    }

    private func searchCursorKey(email: String, query: String) -> String {
        "\(email)|search:\(query.lowercased())"
    }

    private func clearCursors(prefix: String) {
        let keys = pageTokens.keys.filter { $0.hasPrefix(prefix) } + exhaustedCursors.filter { $0.hasPrefix(prefix) }
        for key in Set(keys) {
            pageTokens[key] = nil
            exhaustedCursors.remove(key)
            Task { try? await db.deletePageCursor(key: key) }
        }
    }

    private func applyPageCursors(_ cursors: [String: String], email: String, replacingPrefix: String) {
        let stale = pageTokens.keys.filter { $0.hasPrefix(replacingPrefix) }
        for key in stale {
            pageTokens[key] = nil
            exhaustedCursors.remove(key)
        }
        for (suffix, token) in cursors {
            let key = "\(email)|\(suffix)"
            persistCursor(key: key, token: token, exhausted: token.isEmpty)
        }
    }

    private func persistCursor(key: String, token: String?, exhausted: Bool) {
        if exhausted {
            exhaustedCursors.insert(key)
            pageTokens[key] = nil
        } else if let token, !token.isEmpty {
            exhaustedCursors.remove(key)
            pageTokens[key] = token
        } else {
            exhaustedCursors.insert(key)
            pageTokens[key] = nil
        }
        Task { try? await db.upsertPageCursor(key: key, token: token ?? "", exhausted: exhausted || token?.isEmpty != false) }
    }

    private func loadMoreMailbox() async {
        guard isLiveGoogleSession else { return }
        guard !isLoadingMore else { return }
        guard let email = currentAccount?.email, TokenStore.load(email: email) != nil else { return }
        let query = showingUnread
            ? GmailSync.unreadQuery(includeSent: foldsSentIntoInbox)
            : GmailSync.gmailQuery(
                mailbox: mailbox,
                tab: inboxTab,
                includeSentInInbox: foldsSentIntoInbox
            )
        isLoadingMore = true
        defer { isLoadingMore = false }
        let key = mailboxCursorKey(email: email)
        if exhaustedCursors.contains(key) { return }
        await fetchAndIngestPage(email: email, key: key, query: query)
    }

    private func runGmailSearch(_ query: String, generation: Int, loadingMore: Bool = false) async {
        guard isLiveGoogleSession else { return }
        guard query.count >= 2 || MailSearch.isStructured(query) else { return }
        let gmail = MailSearch.gmailQuery(from: query)
        if !loadingMore {
            searchQueryKey = query
            isSearchingRemote = true
        } else {
            guard !isLoadingMore else { return }
            isLoadingMore = true
        }
        defer {
            if loadingMore {
                isLoadingMore = false
            } else if generation == searchGeneration {
                isSearchingRemote = false
            }
        }
        guard let email = currentAccount?.email, TokenStore.load(email: email) != nil else { return }
        let key = searchCursorKey(email: email, query: query)
        if loadingMore, exhaustedCursors.contains(key) { return }
        if !loadingMore {
            pageTokens[key] = nil
            exhaustedCursors.remove(key)
        }
        await fetchAndIngestPage(email: email, key: key, query: gmail)
        guard generation == searchGeneration else { return }
        print("[z8l] gmail search '\(query)': \(visibleConversations.count) local matches")
    }

    private func fetchAndIngestPage(email: String, key: String, query: String) async {
        guard TokenStore.load(email: email) != nil else { return }
        do {
            let access = try await googleAuth.validAccessToken(for: email)
            let known = store.gmailThreadIDs(for: email)
            var token = pageTokens[key]
            var added = 0
            var safety = 0
            while added == 0, safety < 8 {
                try Task.checkCancellation()
                safety += 1
                let page = try await GmailSync.listPage(
                    accessToken: access,
                    query: query,
                    pageToken: token
                )
                let fresh = page.ids.filter { !known.contains($0) }
                persistCursor(key: key, token: page.nextPageToken, exhausted: page.nextPageToken == nil)
                token = page.nextPageToken
                if !fresh.isEmpty {
                    try Task.checkCancellation()
                    let mail = try await GmailSync.hydrate(
                        email: email,
                        accessToken: access,
                        threadIDs: fresh
                    )
                    if let account = store.accounts.first(where: { $0.email == email }) {
                        try await db.upsertMail(
                            account: account,
                            conversations: mail.conversations,
                            messages: mail.messages,
                            people: mail.people,
                            historyID: nil,
                            replaceMessages: true
                        )
                    }
                    store.ingest(
                        conversations: mail.conversations,
                        messages: mail.messages,
                        people: mail.people
                    )
                    persistForks()
                    added = mail.conversations.count
                    print("[z8l] loaded \(added) older threads for \(email)")
                    break
                }
                if page.nextPageToken == nil || page.ids.isEmpty {
                    persistCursor(key: key, token: nil, exhausted: true)
                    break
                }
            }
        } catch is CancellationError {
            return
        } catch {
            print("[z8l] page/search failed: \(error)")
        }
    }
}
