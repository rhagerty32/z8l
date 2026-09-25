import SwiftUI

struct ThreadView: View {
    @Environment(AppState.self) private var appState
    let conversationID: Conversation.ID

    @State private var draft = ""
    @State private var pendingAttachments: [Attachment] = []
    @State private var replyMode: ReplyMode = .replyAll
    @State private var showingImporter = false
    @State private var toRecipients: [String] = []
    @State private var ccRecipients: [String] = []
    @State private var bccRecipients: [String] = []
    @State private var recipientsExpanded = false
    @State private var draggingEmail: String?
    @State private var threadHeight: CGFloat = 560
    @FocusState private var composerFocused: Bool
    @State private var findPresented = false
    @State private var findQuery = ""
    @State private var findHits: [ThreadFindHit] = []
    @State private var findIndex = 0
    @State private var findFocusNonce = 0
    @State private var expandedBranchIDs: Set<String> = []
    @State private var suppressAddressingReset = false
    @State private var revealMessages = false
    @State private var pendingLabels: [GmailLabel] = []
    @State private var suggestedReplyHTML: String?
    @State private var isSuggestingReply = false
    @State private var suggestionDismissed = false

    var body: some View {
        Group {
            if let conversation {
                thread(conversation)
            } else {
                ContentUnavailableView(
                    "Conversation missing",
                    systemImage: "exclamationmark.bubble"
                )
            }
        }
        .frame(minWidth: 0)
        .accessibilityIdentifier("mail-focus-thread")
        .background { MailFocusRegionMarker(region: .thread) }
        .task {
            await Task.yield()
            revealMessages = true
            await appState.ensureFullThread(conversationID)
        }
    }

    private var conversation: Conversation? {
        appState.store.conversation(id: conversationID)
    }

    private var messages: [Message] {
        appState.store.messages(in: conversationID)
    }

    private var people: [Person] {
        appState.store.typeaheadPeople()
    }

    private var quotePeople: [Person] {
        var seen = Set<String>()
        var result: [Person] = []
        for message in messages {
            let key = message.from.lowercased()
            if seen.contains(key) { continue }
            seen.insert(key)
            result.append(appState.store.person(for: message.from))
        }
        return result
    }

    private var mergeContext: SnippetMergeContext {
        let email = toRecipients.first ?? ccRecipients.first
        return SnippetMergeContext(
            recipient: email.map { appState.store.person(for: $0) },
            sender: appState.currentAccount?.asPerson,
            subject: conversation?.subject ?? ""
        )
    }

    private var maxEditorHeight: CGFloat {
        max(72, threadHeight * 0.36)
    }

    private func thread(_ conversation: Conversation) -> some View {
        VStack(spacing: 0) {
            ThreadHeader(conversation: conversation, replyMode: $replyMode)
            if findPresented {
                ThreadFindBar(
                    query: $findQuery,
                    currentIndex: findIndex,
                    total: findHits.count,
                    focusNonce: findFocusNonce,
                    onNext: { moveFind(1) },
                    onPrevious: { moveFind(-1) },
                    onClose: closeFind
                )
                Divider()
            }
            if revealMessages {
                threadScroll(conversation)
            } else {
                ThreadSwitchPlaceholder(
                    hydrating: appState.isHydratingThread(conversationID)
                        || messages.isEmpty
                        || messages.contains(where: \.isPartial)
                )
            }
        }
        .background {
            GeometryReader { geo in
                Color.clear
                    .onAppear { threadHeight = geo.size.height }
                    .onChange(of: geo.size.height) { _, height in
                        let stepped = (height / 24).rounded() * 24
                        if stepped != threadHeight {
                            threadHeight = stepped
                        }
                    }
            }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            VStack(spacing: 0) {
                Divider()
                recipientHeader(for: conversation)
                ComposerView(
                    caption: composerCaption(for: conversation),
                    draft: $draft,
                    attachments: $pendingAttachments,
                    composerFocused: $composerFocused,
                    isSending: appState.isSending,
                    maxEditorHeight: maxEditorHeight,
                    mentionPeople: people,
                    quotePeople: quotePeople,
                    gmailLabels: appState.gmailLabels,
                    quotedBody: quotedBody(from:),
                    mergeContext: mergeContext,
                    onMentionAdded: { person in
                        RecipientMove.addCCIfAbsent(
                            person.email,
                            to: toRecipients,
                            cc: &ccRecipients,
                            bcc: bccRecipients
                        )
                    },
                    onSolo: applySolo,
                    onReplyAllSlash: applySlashAll,
                    onAttach: { showingImporter = true },
                    onSend: { send(in: conversation) },
                    onDraftReply: {
                        try await ReplyDraftGenerator.replyHTML(
                            subject: conversation.subject,
                            messages: messages,
                            people: appState.store.people,
                            selfEmails: Set(appState.store.accounts.map(\.email)),
                            notes: draft
                        )
                    },
                    pendingLabels: $pendingLabels
                )
            }
            .background { OpaqueWindowFill() }
        }
        .fileImporter(
            isPresented: $showingImporter,
            allowedContentTypes: [.item],
            allowsMultipleSelection: true
        ) { result in
            addImportedFiles(result)
        }
        .onChange(of: appState.commandID) {
            handleMailCommand()
        }
        .onChange(of: appState.restoredDraft) { _, restored in
            applyRestoredDraft(restored)
        }
        .onChange(of: appState.pendingQuote) { _, quote in
            applyQuote(quote)
        }
        .onChange(of: appState.pendingComposerDrop) { _, drop in
            applyComposerDrop(drop)
        }
        .onChange(of: replyMode) { _, _ in
            if suppressAddressingReset {
                suppressAddressingReset = false
                return
            }
            applyAddressing(for: conversation)
        }
        .task(id: suggestionFingerprint) {
            await loadSuggestedReply()
        }
        .onChange(of: conversationID) { _, _ in
            expandedBranchIDs = []
            suggestedReplyHTML = nil
            isSuggestingReply = false
            suggestionDismissed = false
            resetComposer(for: conversation)
        }
        .onExitCommand {
            if findPresented {
                closeFind()
            }
        }
    }

    @ViewBuilder
    private func recipientHeader(for conversation: Conversation) -> some View {
        RecipientHeader(
            to: $toRecipients,
            cc: $ccRecipients,
            bcc: $bccRecipients,
            people: people,
            draggingEmail: $draggingEmail,
            expanded: $recipientsExpanded,
            onReceive: { receiveRecipient($0, into: $1) }
        )
        .padding(.horizontal, 12)
        .padding(.top, 8)
    }

    @ViewBuilder
    private func threadScroll(_ conversation: Conversation) -> some View {
        let items = Timeline.items(messages: messages, store: appState.store)
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .center, spacing: 8) {
                    ForEach(items) { item in
                        timelineRow(item, conversation: conversation)
                            .id(item.id)
                    }
                    if showsSuggestedReply {
                        SuggestedReplyBubble(
                            html: suggestedReplyHTML,
                            isLoading: isSuggestingReply,
                            onAccept: acceptSuggestedReply,
                            onDismiss: { suggestionDismissed = true }
                        )
                        .id(Self.suggestedReplyAnchor)
                    }
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 12)
                .frame(maxWidth: .infinity)
            }
            .onAppear {
                composerFocused = true
                scrollToEnd(items: items, proxy: proxy)
                if toRecipients.isEmpty {
                    applyAddressing(for: conversation)
                }
            }
            .onChange(of: items.last?.id) { _, _ in
                scrollToEnd(items: items, proxy: proxy)
            }
            .onChange(of: suggestedReplyHTML) { _, _ in
                scrollToEnd(items: items, proxy: proxy)
            }
            .onChange(of: isSuggestingReply) { _, _ in
                scrollToEnd(items: items, proxy: proxy)
            }
            .onChange(of: findQuery) { _, _ in
                refreshFindHits(resetIndex: true)
                expandBranchForCurrentFind(items: items)
                scrollToCurrentFind(proxy: proxy)
            }
            .onChange(of: messages.count) { _, _ in
                refreshFindHits(resetIndex: false)
            }
            .onChange(of: findIndex) { _, _ in
                expandBranchForCurrentFind(items: items)
                scrollToCurrentFind(proxy: proxy)
            }
        }
    }

    @ViewBuilder
    private func timelineRow(_ item: TimelineItem, conversation: Conversation) -> some View {
        switch item {
        case .date(let date):
            DateSeparator(date: date)
        case .event(let event):
            SystemEventRow(event: event)
        case .message(let message, let grouped):
            messageBubble(message, grouped: grouped, conversation: conversation)
        case .branchCluster(let cluster):
            ThreadBranchClusterView(
                cluster: cluster,
                expandedBranchIDs: expandedBranchIDs,
                conversation: conversation,
                findQuery: findPresented ? findQuery : "",
                findHit: findPresented ? currentFindHit : nil,
                onToggle: { toggleBranch($0) },
                onReply: { reply(to: $0, mode: .reply, in: conversation) },
                onReplyAll: { reply(to: $0, mode: .replyAll, in: conversation) },
                onFork: conversation.isFork ? nil : { forkBranch($0, in: conversation) }
            )
        }
    }

    private func messageBubble(
        _ message: Message,
        grouped: Bool,
        conversation: Conversation
    ) -> MessageBubble {
        MessageBubble(
            message: message,
            grouped: grouped,
            outgoing: appState.isOutgoing(sender: message.from, in: conversation),
            findQuery: findPresented ? findQuery : "",
            findHit: findPresented ? currentFindHit : nil,
            onReply: { reply(to: message, mode: .reply, in: conversation) },
            onReplyAll: { reply(to: message, mode: .replyAll, in: conversation) }
        )
    }

    private func toggleBranch(_ run: BranchRun) {
        guard run.entries.count >= 3 else { return }
        if expandedBranchIDs.contains(run.id) {
            expandedBranchIDs.remove(run.id)
        } else {
            expandedBranchIDs.insert(run.id)
        }
    }

    private func expandBranchForCurrentFind(items: [TimelineItem]) {
        guard let hit = currentFindHit,
              let run = Timeline.run(containing: hit.messageID, in: items)
        else { return }
        expandedBranchIDs.insert(run.id)
    }

    private static let suggestedReplyAnchor = "suggested-reply"

    private func scrollToEnd(items: [TimelineItem], proxy: ScrollViewProxy) {
        Task { @MainActor in
            if showsSuggestedReply {
                proxy.scrollTo(Self.suggestedReplyAnchor, anchor: .bottom)
            } else if let last = items.last {
                proxy.scrollTo(last.id, anchor: .bottom)
            }
        }
    }

    private func composerCaption(for conversation: Conversation) -> String {
        switch replyMode {
        case .replyAll: "Reply all"
        case .reply: "Reply"
        }
    }

    private func replyTarget(in conversation: Conversation) -> String? {
        let lastOther = messages.last { !appState.store.isSelf($0.from) }
        if let lastOther {
            return lastOther.from
        }
        return conversation.participantEmails.first { !appState.store.isSelf($0) }
    }

    private func receiveRecipient(_ email: String, into lane: RecipientLane) {
        RecipientMove.apply(
            email,
            to: lane,
            toEmails: &toRecipients,
            cc: &ccRecipients,
            bcc: &bccRecipients
        )
    }

    private var suggestionFingerprint: String {
        let last = messages.last?.id.uuidString ?? "none"
        let lastName = messages.last.map { appState.store.person(for: $0.from).name } ?? ""
        let partial = messages.contains(where: \.isPartial) ? "partial" : "full"
        return "\(conversationID.uuidString)-\(last)-\(messages.count)-\(partial)-\(lastName)"
    }

    private var lastMessageIsInbound: Bool {
        guard let last = messages.last else { return false }
        return !appState.store.isSelf(last.from)
    }

    private var showsSuggestedReply: Bool {
        ReplyDraftGenerator.isAvailable
            && !suggestionDismissed
            && MailComposeHTML.isBlank(draft)
            && lastMessageIsInbound
            && (isSuggestingReply || suggestedReplyHTML != nil)
    }

    private func acceptSuggestedReply() {
        guard let suggestedReplyHTML, !suggestedReplyHTML.isEmpty else { return }
        draft = suggestedReplyHTML
        suggestionDismissed = true
        composerFocused = true
    }

    private func loadSuggestedReply() async {
        guard ReplyDraftGenerator.isAvailable else { return }
        guard let conversation else { return }
        let snapshot = messages
        guard !snapshot.isEmpty, snapshot.allSatisfy({ !$0.isPartial }) else { return }
        guard let last = snapshot.last, !appState.store.isSelf(last.from) else {
            suggestedReplyHTML = nil
            isSuggestingReply = false
            return
        }
        isSuggestingReply = true
        suggestedReplyHTML = nil
        defer { isSuggestingReply = false }
        do {
            let html = try await ReplyDraftGenerator.replyHTML(
                subject: conversation.subject,
                messages: snapshot,
                people: appState.store.people,
                selfEmails: Set(appState.store.accounts.map(\.email)),
                notes: ""
            )
            guard !Task.isCancelled else { return }
            suggestedReplyHTML = html
        } catch {
            guard !Task.isCancelled else { return }
            suggestedReplyHTML = nil
        }
    }

    private func resetComposer(for conversation: Conversation?) {
        draft = ""
        pendingAttachments = []
        pendingLabels = []
        replyMode = .replyAll
        recipientsExpanded = false
        draggingEmail = nil
        showingImporter = false
        if let conversation {
            applyAddressing(for: conversation)
        } else {
            toRecipients = []
            ccRecipients = []
            bccRecipients = []
        }
        closeFind()
    }

    private func forkBranch(_ run: BranchRun, in conversation: Conversation) {
        appState.forkBranch(run, from: conversation)
    }

    private func applyAddressing(for conversation: Conversation, around message: Message? = nil) {
        let store = appState.store
        let messagePeople = message.map {
            GmailOutgoing.uniquedEmails([$0.from] + $0.recipientEmails)
        } ?? []
        let branchRoom: [String]
        if let message {
            let items = Timeline.items(messages: messages, store: store)
            if let run = Timeline.run(containing: message.id, in: items) {
                branchRoom = Array(run.key.emails)
            } else {
                branchRoom = []
            }
        } else {
            branchRoom = []
        }
        let roomSource = branchRoom.isEmpty ? conversation.participantEmails + messagePeople : branchRoom
        let room = GmailOutgoing.uniquedEmails(roomSource)
            .filter { !store.isSelf($0) }
        let messageOthers = messagePeople.filter { !store.isSelf($0) }
        let primary: String?
        if let message, !store.isSelf(message.from) {
            primary = message.from
        } else if let first = messageOthers.first {
            primary = first
        } else {
            primary = replyTarget(in: conversation)
        }
        switch replyMode {
        case .reply:
            let targets = message == nil ? room : messageOthers
            if let primary, targets.contains(where: { $0.lowercased() == primary.lowercased() }) {
                toRecipients = [primary]
            } else {
                toRecipients = targets
            }
            ccRecipients = []
        case .replyAll:
            if let primary {
                toRecipients = [primary]
                ccRecipients = room.filter { $0.lowercased() != primary.lowercased() }
            } else {
                toRecipients = room
                ccRecipients = []
            }
        }
        bccRecipients = []
    }

    private func applySolo(_ person: Person) {
        suppressAddressingReset = true
        replyMode = .reply
        toRecipients = [person.email]
        ccRecipients = []
        bccRecipients = []
        recipientsExpanded = true
    }

    private func applySlashAll() {
        replyMode = .replyAll
        if let conversation {
            applyAddressing(for: conversation)
        }
        recipientsExpanded = true
    }

    private func quotedBody(from email: String?) -> String? {
        let message: Message?
        if let email, !email.isEmpty {
            message = messages.last { $0.from.lowercased() == email.lowercased() }
        } else {
            message = messages.last { !appState.store.isSelf($0.from) }
        }
        guard let message else { return nil }
        if let html = message.htmlBody?.trimmingCharacters(in: .whitespacesAndNewlines), !html.isEmpty {
            return html
        }
        let plain = message.body.trimmingCharacters(in: .whitespacesAndNewlines)
        return plain.isEmpty ? nil : plain
    }

    private func reply(to message: Message, mode: ReplyMode, in conversation: Conversation) {
        if replyMode != mode {
            suppressAddressingReset = true
            replyMode = mode
        }
        applyAddressing(for: conversation, around: message)
        composerFocused = true
    }

    private func send(in conversation: Conversation) {
        let body = draft
        guard !MailComposeHTML.isBlank(draft) || !pendingAttachments.isEmpty else { return }
        guard appState.store.sendingAccount(for: conversation) != nil else { return }
        var to = toRecipients
        if to.isEmpty {
            applyAddressing(for: conversation)
            to = toRecipients
        }
        let attachments = pendingAttachments
        draft = ""
        pendingAttachments = []
        appState.sendReply(
            conversation: conversation,
            body: body,
            recipients: to,
            attachments: attachments,
            cc: ccRecipients,
            bcc: bccRecipients,
            labelNames: pendingLabels.map(\.name)
        )
        pendingLabels = []
    }

    private func applyRestoredDraft(_ restored: RestoredDraft?) {
        guard let restored, !restored.isNewMessage, restored.conversationID == conversationID else { return }
        draft = restored.body
        pendingAttachments = restored.attachments
        if !restored.recipients.isEmpty {
            toRecipients = restored.recipients
            ccRecipients = restored.cc
            bccRecipients = restored.bcc
        }
        composerFocused = true
        appState.clearRestoredDraft()
    }

    private func applyQuote(_ quote: String?) {
        guard let quote, !quote.isEmpty else { return }
        draft = MailComposeHTML.appendQuote(quote, toHTML: draft)
        composerFocused = true
        appState.clearPendingQuote()
    }

    private func applyComposerDrop(_ drop: PendingComposerDrop?) {
        guard let drop else { return }
        pendingAttachments.append(contentsOf: drop.attachments)
        composerFocused = true
        appState.clearPendingComposerDrop()
    }

    private func addImportedFiles(_ result: Result<[URL], Error>) {
        pendingAttachments.append(contentsOf: ComposeFileStore.importFiles(result))
    }

    private func handleMailCommand() {
        guard let command = appState.lastCommand, conversation != nil else { return }
        switch command {
        case .sendDraft:
            if let conversation {
                send(in: conversation)
            }
        case .attachFile:
            showingImporter = true
        case .reply:
            replyMode = .reply
            if let conversation {
                applyAddressing(for: conversation)
            }
            composerFocused = true
        case .replyAll:
            replyMode = .replyAll
            if let conversation {
                applyAddressing(for: conversation)
            }
            composerFocused = true
        case .findInThread:
            presentFind()
        case .findNext:
            if findPresented {
                moveFind(1)
            } else {
                presentFind()
            }
        case .findPrevious:
            if findPresented {
                moveFind(-1)
            } else {
                presentFind()
            }
        }
    }

    private var currentFindHit: ThreadFindHit? {
        guard findHits.indices.contains(findIndex) else { return nil }
        return findHits[findIndex]
    }

    private func presentFind() {
        findPresented = true
        findFocusNonce += 1
        composerFocused = false
        refreshFindHits(resetIndex: findQuery.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        expandBranchForCurrentFind(items: Timeline.items(messages: messages, store: appState.store))
    }

    private func closeFind() {
        findPresented = false
        findQuery = ""
        findHits = []
        findIndex = 0
        composerFocused = true
    }

    private func refreshFindHits(resetIndex: Bool) {
        findHits = ThreadFind.hits(in: messages, query: findQuery)
        if resetIndex || !findHits.indices.contains(findIndex) {
            findIndex = 0
        }
    }

    private func moveFind(_ delta: Int) {
        refreshFindHits(resetIndex: false)
        guard !findHits.isEmpty else { return }
        findIndex = (findIndex + delta + findHits.count) % findHits.count
    }

    private func scrollToCurrentFind(proxy: ScrollViewProxy) {
        guard let hit = currentFindHit else { return }
        Task { @MainActor in
            proxy.scrollTo(hit.messageID.uuidString, anchor: .center)
        }
    }
}

private struct ThreadSwitchPlaceholder: View {
    var hydrating: Bool

    var body: some View {
        VStack(spacing: 14) {
            Spacer(minLength: 24)
            if hydrating {
                ProgressView()
                    .controlSize(.regular)
                Text("Loading thread")
                    .font(.callout)
                    .foregroundStyle(.secondary)
            } else {
                VStack(alignment: .leading, spacing: 10) {
                    skeletonBar(width: 220)
                    skeletonBar(width: 280)
                    skeletonBar(width: 160)
                }
                .padding(.horizontal, 28)
            }
            Spacer()
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func skeletonBar(width: CGFloat) -> some View {
        RoundedRectangle(cornerRadius: 6, style: .continuous)
            .fill(Color.primary.opacity(0.06))
            .frame(width: width, height: 12)
    }
}

enum ReplyMode: Hashable {
    case replyAll
    case reply
}

struct ThreadHeader: View {
    @Environment(AppState.self) private var appState
    @Environment(AppPreferences.self) private var preferences
    let conversation: Conversation
    @Binding var replyMode: ReplyMode
    @State private var editing = false
    @State private var titleDraft = ""

    var body: some View {
        let selfEmails = Set(appState.store.accounts.map(\.email))
        let others = conversation.participantEmails
            .filter { !selfEmails.contains($0) }
            .map { appState.store.person(for: $0) }
        let title = conversation.title(people: appState.store.people, selfEmails: selfEmails)
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .center, spacing: 10) {
                if conversation.isFork {
                    Image(systemName: "arrow.triangle.branch")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.secondary)
                        .help("Split from another thread")
                }
                AvatarStack(people: others, size: 22)
                Group {
                    if editing {
                        InlineRenameField(
                            text: $titleDraft,
                            style: .headline,
                            onSubmit: saveTitle,
                            onCancel: { editing = false }
                        )
                    } else {
                        HStack(spacing: 6) {
                            Text(title)
                                .font(.subheadline.weight(.semibold))
                                .lineLimit(1)
                            if !others.isEmpty {
                                Text(others.map(\.name).joined(separator: ", "))
                                    .font(.subheadline)
                                    .foregroundStyle(.secondary)
                                    .lineLimit(1)
                            }
                        }
                    }
                }
                .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
                .overlay {
                    DoubleClickCatcher(enabled: !editing) {
                        startEditing(title)
                    }
                }
                Button {
                    appState.setConversationPinned(conversation.id, pinned: !conversation.isPinned)
                } label: {
                    Image(systemName: conversation.isPinned ? "pin.fill" : "pin")
                        .foregroundStyle(conversation.isPinned ? Color.accentColor : Color.secondary)
                }
                .buttonStyle(.plain)
                .help(conversation.isPinned ? "Unpin" : "Pin")
                Menu {
                    Picker("Reply", selection: $replyMode) {
                        Text("Reply All").tag(ReplyMode.replyAll)
                        Text("Reply").tag(ReplyMode.reply)
                    }
                } label: {
                    HStack(spacing: 4) {
                        Text(replyMode == .replyAll ? "Reply All" : "Reply")
                        Image(systemName: "chevron.up.chevron.down")
                            .font(.caption2.weight(.semibold))
                    }
                    .font(.subheadline)
                }
                .menuIndicator(.hidden)
                .fixedSize()
                .help("Choose Reply or Reply All")
                Menu {
                    ConversationActionsMenu(conversation: conversation)
                } label: {
                    Image(systemName: "ellipsis")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(.secondary)
                        .frame(width: 22, height: 22)
                }
                .menuIndicator(.hidden)
                .menuStyle(.borderlessButton)
                .fixedSize()
                .help(conversationActionsHelp)
                .accessibilityLabel("Conversation actions")
                .accessibilityIdentifier(ConversationMenuPresenter.actionsIdentifier)
                .background { ConversationMenuAnchor(id: conversation.id, place: .header) }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 6)
            Divider()
        }
    }

    private var conversationActionsHelp: String {
        let chord = preferences.hotkeys.display(for: .openConversationMenu)
        if chord == "None" { return "Conversation actions" }
        return "Conversation actions (\(chord))"
    }

    private func startEditing(_ title: String) {
        titleDraft = conversation.localTitle ?? title
        editing = true
    }

    private func saveTitle() {
        appState.renameConversation(conversation.id, title: titleDraft)
        editing = false
    }
}
