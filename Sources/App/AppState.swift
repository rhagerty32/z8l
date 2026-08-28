import AppKit
import Foundation

struct RestoredDraft: Equatable {
    var conversationID: Conversation.ID?
    var body: String
    var attachments: [Attachment]
    var recipients: [String]
    var subject: String
    var isNewMessage: Bool
}

private struct QueuedSend {
    var messageID: Message.ID
    var conversationID: Conversation.ID
    var createdConversation: Bool
    var accountEmail: String
    var to: [String]
    var subject: String
    var body: String
    var attachments: [Attachment]
    var threadID: String?
    var inReplyTo: Message?
    var task: Task<Void, Never>
}

@Observable
@MainActor
final class AppState {
    var store = MockMailStore()
    var mailbox: Mailbox = .inbox
    var inboxTab: InboxTab?
    var selectedAccountID: Account.ID?
    var expandedAccountID: Account.ID?
    var selectedConversationID: Conversation.ID?
    var isComposing = false
    var searchText = ""
    var showingAccountPicker = false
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
    var searchPresented = false
    var commandID = 0
    var lastCommand: MailHotkeyCommand?
    var restoredDraft: RestoredDraft?
    private(set) var queuedSendIDs: Set<Message.ID> = []

    private let googleAuth = GoogleAuthService()
    private let db = MailDatabase.shared
    private var didStart = false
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
    private var hydratingFull: Set<Conversation.ID> = []
    private var markReadTask: Task<Void, Never>?
    private var queuedSends: [Message.ID: QueuedSend] = [:]

    init() {
        if ProcessInfo.processInfo.environment["Z8L_FIXTURES"] == "1" {
            store.addAccount(Fixtures.personal)
            store.addAccount(Fixtures.work)
            expandedAccountID = Fixtures.personal.id
            selectedConversationID = FixtureID.offsite
            return
        }
        for session in googleAuth.restoreSessions() {
            store.addAccount(session.account)
        }
        store.hydratePhotos(ProfilePhotoSync.hydrate())
        expandFirstAccountIfNeeded()
        if selectedConversationID == nil {
            selectedConversationID = visibleConversations.first?.id
        }
    }

    var selectedConversation: Conversation? {
        guard let selectedConversationID else { return nil }
        return store.conversation(id: selectedConversationID)
    }

    var visibleConversations: [Conversation] {
        let query = searchText.trimmingCharacters(in: .whitespacesAndNewlines)
        if query.isEmpty {
            return store.conversations(
                in: mailbox,
                accountID: selectedAccountID,
                tab: inboxTab,
                search: ""
            )
        }
        return store.conversations(in: nil, accountID: nil, tab: nil, search: query)
    }

    var listTitle: String {
        let query = searchText.trimmingCharacters(in: .whitespacesAndNewlines)
        if !query.isEmpty {
            return "Search"
        }
        return inboxTab?.title ?? mailbox.title
    }

    var hasAccounts: Bool {
        !store.accounts.isEmpty
    }

    var isGoogleConfigured: Bool {
        GoogleAuthService.isConfigured
    }

    var isSyncing: Bool {
        visibleSyncCount > 0
    }

    func startIfNeeded() async {
        if ProcessInfo.processInfo.environment["Z8L_FIXTURES"] == "1" { return }
        if ProcessInfo.processInfo.environment["XCODE_RUNNING_FOR_PREVIEWS"] == "1" { return }
        guard !didStart else { return }
        didStart = true
        do {
            try await db.start()
            let snapshot = try await db.loadSnapshot()
            store.applySnapshot(snapshot)
            historyIDs = try await db.historyIDs()
            let cursors = try await db.loadPageCursors()
            for (key, record) in cursors {
                if record.exhausted {
                    exhaustedCursors.insert(key)
                } else if !record.token.isEmpty {
                    pageTokens[key] = record.token
                }
            }
            teamEmails = Set(try await db.loadTeamMembers())
            expandFirstAccountIfNeeded()
            pruneSelection()
            if selectedConversationID == nil {
                selectedConversationID = visibleConversations.first?.id
            }
        } catch {
            authError = error.localizedDescription
            print("[z8l] database: \(error)")
            return
        }
        for session in googleAuth.restoreSessions() {
            let visible = historyIDs[session.email] == nil
            await syncAccount(session.email, kind: .automatic, userVisible: visible)
        }
        didFinishInitialSync = true
        if visibleConversations.count < 25 {
            await loadMoreIfSparse()
        }
        startLiveSync()
    }

    func selectConversation(_ id: Conversation.ID?) {
        isComposing = false
        selectedConversationID = id
        if let id {
            scheduleMarkRead(id)
            Task { await ensureFullThread(id) }
        } else {
            markReadTask?.cancel()
        }
    }

    func conversationBecameVisible(_ id: Conversation.ID) {
        isComposing = false
        scheduleMarkRead(id)
        Task { await ensureFullThread(id) }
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

    func selectAdjacentConversation(offset: Int) {
        let list = visibleConversations
        guard !list.isEmpty else { return }
        guard let current = selectedConversationID,
              let index = list.firstIndex(where: { $0.id == current }) else {
            selectConversation(offset >= 0 ? list.first?.id : list.last?.id)
            return
        }
        let next = index + offset
        guard list.indices.contains(next) else { return }
        selectConversation(list[next].id)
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
        Task {
            try? await db.markUnread(id: id)
            await addGmailUnread(id)
        }
    }

    func deleteConversation(_ id: Conversation.ID) {
        guard let conversation = store.conversation(id: id) else { return }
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
        if selectedConversationID == id {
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
        let id = selectedAccountID ?? store.accounts.first?.id
        guard let id else { return }
        Task { await resyncAccount(id) }
    }

    func selectMailbox(_ box: Mailbox) {
        mailbox = box
        inboxTab = nil
        selectedAccountID = nil
        isComposing = false
        pruneSelection()
    }

    func selectAccount(_ id: Account.ID) {
        expandedAccountID = id
        selectInboxTab(.primary, accountID: id)
    }

    func toggleAccountExpanded(_ id: Account.ID) {
        if expandedAccountID == id {
            expandedAccountID = nil
        } else {
            expandedAccountID = id
        }
    }

    func isAccountExpanded(_ id: Account.ID) -> Bool {
        expandedAccountID == id
    }

    func selectInboxTab(_ tab: InboxTab, accountID: Account.ID) {
        selectedAccountID = accountID
        expandedAccountID = accountID
        inboxTab = tab
        mailbox = tab.mailbox
        isComposing = false
        pruneSelection()
    }

    func addAccount(_ account: Account) {
        store.addAccount(account)
        showingAccountPicker = false
        selectInboxTab(.primary, accountID: account.id)
        if selectedConversationID == nil {
            selectedConversationID = visibleConversations.first?.id
        }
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

    func removeAccount(_ id: Account.ID) {
        let wasSelected = selectedConversation?.accountID == id
        googleAuth.signOut(email: id)
        store.removeAccount(id)
        historyIDs[id] = nil
        clearCursors(prefix: "\(id)|")
        Task { try? await db.deleteAccount(email: id) }
        if selectedAccountID == id {
            selectedAccountID = nil
            inboxTab = nil
            mailbox = .inbox
        }
        if expandedAccountID == id {
            expandedAccountID = store.accounts.first?.id
        }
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

    func sendReply(
        conversation: Conversation,
        body: String,
        recipients: [String],
        attachments: [Attachment]
    ) {
        var to = GmailOutgoing.uniquedEmails(recipients)
        if to.isEmpty {
            to = [conversation.accountID]
        }
        let inReplyTo = store.messages(in: conversation.id).last
        let message = store.send(
            conversationID: conversation.id,
            from: conversation.accountID,
            body: body,
            recipients: to,
            attachments: attachments
        )
        enqueueSend(
            message: message,
            conversationID: conversation.id,
            createdConversation: false,
            accountEmail: conversation.accountID,
            to: to,
            subject: GmailOutgoing.replySubject(conversation.subject),
            body: body,
            attachments: attachments,
            threadID: conversation.gmailThreadID,
            inReplyTo: inReplyTo
        )
    }

    func sendNew(
        from account: Account,
        to: [String],
        subject: String,
        body: String,
        attachments: [Attachment]
    ) {
        let recipients = GmailOutgoing.uniquedEmails(to)
        guard !recipients.isEmpty else { return }
        let conversation = store.createConversation(
            accountID: account.email,
            to: recipients,
            subject: subject,
            body: body,
            attachments: attachments
        )
        guard let message = store.messages(in: conversation.id).last else { return }
        selectInboxTab(.primary, accountID: conversation.accountID)
        selectConversation(conversation.id)
        enqueueSend(
            message: message,
            conversationID: conversation.id,
            createdConversation: true,
            accountEmail: account.email,
            to: recipients,
            subject: subject,
            body: body,
            attachments: attachments,
            threadID: nil,
            inReplyTo: nil
        )
    }

    private func enqueueSend(
        message: Message,
        conversationID: Conversation.ID,
        createdConversation: Bool,
        accountEmail: String,
        to: [String],
        subject: String,
        body: String,
        attachments: [Attachment],
        threadID: String?,
        inReplyTo: Message?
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
            subject: subject,
            body: body,
            attachments: attachments,
            threadID: threadID,
            inReplyTo: inReplyTo,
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
                subject: job.subject,
                body: job.body,
                attachments: job.attachments,
                threadID: job.threadID,
                inReplyTo: job.inReplyTo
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
        subject: String,
        body: String,
        attachments: [Attachment],
        threadID: String?,
        inReplyTo: Message?
    ) async throws -> Conversation.ID? {
        guard let account = store.accounts.first(where: { $0.email == accountEmail })
                ?? store.accounts.first(where: { $0.email.lowercased() == accountEmail.lowercased() })
        else { return nil }

        isSending = true
        sendError = nil
        defer { isSending = false }

        do {
            let payloads = try await outgoingAttachments(attachments)
            let rfc822 = GmailOutgoing.rfc822(
                fromName: account.displayName,
                fromEmail: account.email,
                to: to,
                subject: subject,
                body: body,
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
           visibleConversations.contains(where: { $0.id == selectedConversationID }) {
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

    func searchQueryDidChange() {
        searchTask?.cancel()
        let query = searchText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !query.isEmpty else {
            isSearchingRemote = false
            searchQueryKey = ""
            return
        }
        searchGeneration += 1
        let generation = searchGeneration
        searchTask = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(350))
            guard !Task.isCancelled else { return }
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
        state.store.addAccount(Fixtures.work)
        state.expandedAccountID = Fixtures.personal.id
        state.selectedConversationID = FixtureID.offsite
        return state
    }

    private func expandFirstAccountIfNeeded() {
        if let expandedAccountID, store.accounts.contains(where: { $0.id == expandedAccountID }) {
            return
        }
        expandedAccountID = store.accounts.first?.id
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
        let wasUnread = store.conversation(id: id)?.unread == true
        store.markRead(id)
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
        let list = visibleConversations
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
                await self?.pollAllAccounts()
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
                await self?.pollAllAccounts()
            }
        }
    }

    private func pollAllAccounts() async {
        let sessions = googleAuth.restoreSessions()
        guard !sessions.isEmpty else { return }
        isChecking = true
        var succeeded = false
        defer {
            isChecking = false
            if succeeded {
                lastCheckedAt = Date()
            }
        }
        for session in sessions {
            if Task.isCancelled { return }
            if await syncAccount(session.email, kind: .automatic, userVisible: false) {
                succeeded = true
            }
        }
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
            let token = try await googleAuth.validAccessToken(for: email)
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
            return true
        } catch is CancellationError {
            return false
        } catch {
            if userVisible {
                authError = error.localizedDescription
            }
            print("[z8l] sync failed: \(error)")
            return false
        }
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
        if persistHistory, let historyID = mail.historyID, !historyID.isEmpty {
            historyIDs[email] = historyID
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
    }

    func ensureFullThread(_ id: Conversation.ID) async {
        guard isLiveGoogleSession else { return }
        guard let conversation = store.conversation(id: id),
              let threadID = conversation.gmailThreadID
        else { return }
        let existing = store.messages(in: id)
        if !existing.isEmpty, existing.allSatisfy({ !$0.isPartial }) { return }
        guard !hydratingFull.contains(id) else { return }
        hydratingFull.insert(id)
        defer { hydratingFull.remove(id) }
        do {
            let token = try await googleAuth.validAccessToken(for: conversation.accountID)
            let mail = try await GmailSync.hydrate(
                email: conversation.accountID,
                accessToken: token,
                threadIDs: [threadID],
                detail: .full
            )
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
            store.ingest(
                conversations: mail.conversations,
                messages: mail.messages,
                people: mail.people
            )
        } catch is CancellationError {
            return
        } catch {
            print("[z8l] full thread fetch failed: \(error)")
        }
    }

    private func runIncrementalSync(email: String, token: String, historyID: String) async throws {
        let delta = try await GmailSync.pullChanges(
            email: email,
            accessToken: token,
            startHistoryId: historyID
        )
        guard let account = store.accounts.first(where: { $0.email == email }) else { return }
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
        }
        if !delta.removedConversationIDs.isEmpty {
            store.removeConversations(delta.removedConversationIDs)
            pruneSelection()
        }
        historyIDs[email] = delta.historyID
        if !delta.conversations.isEmpty || !delta.removedConversationIDs.isEmpty {
            await refreshPhotos(for: email, token: token)
            print(
                "[z8l] live \(email): \(delta.conversations.count) updated, \(delta.removedConversationIDs.count) removed"
            )
        }
    }

    private func runPeekNew(email: String, token: String) async throws {
        let known = store.gmailThreadIDs(for: email)
        let mail = try await GmailSync.peekNewThreads(
            email: email,
            accessToken: token,
            knownThreadIDs: known
        )
        guard !mail.conversations.isEmpty else { return }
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
        guard !hits.isEmpty else { return }
        store.hydratePhotos(hits)
        print("[z8l] cached \(hits.count) profile photos")
    }

    private var isLiveGoogleSession: Bool {
        ProcessInfo.processInfo.environment["Z8L_FIXTURES"] != "1"
            && ProcessInfo.processInfo.environment["XCODE_RUNNING_FOR_PREVIEWS"] != "1"
    }

    private func mailboxCursorKey(email: String) -> String {
        if let inboxTab {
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
        let emails: [String]
        if let selectedAccountID {
            emails = [selectedAccountID]
        } else {
            emails = store.accounts.map(\.email)
        }
        let pending = emails.filter { TokenStore.load(email: $0) != nil }
        guard !pending.isEmpty else { return }
        let query = GmailSync.gmailQuery(mailbox: mailbox, tab: inboxTab)
        isLoadingMore = true
        defer { isLoadingMore = false }
        for email in pending {
            let key = mailboxCursorKey(email: email)
            if exhaustedCursors.contains(key) { continue }
            await fetchAndIngestPage(email: email, key: key, query: query)
        }
    }

    private func runGmailSearch(_ query: String, generation: Int, loadingMore: Bool = false) async {
        guard isLiveGoogleSession else { return }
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
        let accounts = store.accounts.map(\.email).filter { TokenStore.load(email: $0) != nil }
        for email in accounts {
            let key = searchCursorKey(email: email, query: query)
            if loadingMore, exhaustedCursors.contains(key) { continue }
            if !loadingMore {
                pageTokens[key] = nil
                exhaustedCursors.remove(key)
            }
            await fetchAndIngestPage(email: email, key: key, query: query)
        }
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
