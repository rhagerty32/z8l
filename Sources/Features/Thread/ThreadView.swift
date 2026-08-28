import SwiftUI

struct ThreadView: View {
    @Environment(AppState.self) private var appState
    let conversationID: Conversation.ID

    @State private var draft = ""
    @State private var pendingAttachments: [Attachment] = []
    @State private var replyMode: ReplyMode = .replyAll
    @State private var showingImporter = false
    @FocusState private var composerFocused: Bool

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
        .task {
            await appState.ensureFullThread(conversationID)
        }
    }

    private var conversation: Conversation? {
        appState.store.conversation(id: conversationID)
    }

    private var messages: [Message] {
        appState.store.messages(in: conversationID)
    }

    private func thread(_ conversation: Conversation) -> some View {
        let items = Timeline.items(messages: messages, store: appState.store)
        return VStack(spacing: 0) {
            ThreadHeader(conversation: conversation, replyMode: $replyMode)
            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(alignment: .center, spacing: 8) {
                        ForEach(items) { item in
                            timelineRow(item, conversation: conversation)
                                .id(item.id)
                        }
                    }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 12)
                    .frame(maxWidth: .infinity)
                }
                .onAppear {
                    composerFocused = true
                    scrollToEnd(items: items, proxy: proxy)
                }
                .onChange(of: items.last?.id) { _, _ in
                    scrollToEnd(items: items, proxy: proxy)
                }
            }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            ComposerView(
                caption: composerCaption(for: conversation),
                draft: $draft,
                attachments: $pendingAttachments,
                composerFocused: $composerFocused,
                isSending: appState.isSending,
                onAttach: { showingImporter = true },
                onSend: { send(in: conversation) }
            )
        }
        .navigationTitle(conversation.title(
            people: appState.store.people,
            selfEmails: Set(appState.store.accounts.map(\.email))
        ))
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
    }

    @ViewBuilder
    private func timelineRow(_ item: TimelineItem, conversation: Conversation) -> some View {
        switch item {
        case .date(let date):
            DateSeparator(date: date)
        case .event(let event):
            SystemEventRow(event: event)
        case .message(let message, let grouped, let caption):
            MessageBubble(
                message: message,
                grouped: grouped,
                subsetCaption: caption,
                outgoing: appState.isOutgoing(sender: message.from, in: conversation)
            )
        }
    }

    private func scrollToEnd(items: [TimelineItem], proxy: ScrollViewProxy) {
        guard let last = items.last else { return }
        Task { @MainActor in
            proxy.scrollTo(last.id, anchor: .bottom)
        }
    }

    private func composerCaption(for conversation: Conversation) -> String {
        let selfEmails = Set(appState.store.accounts.map(\.email))
        let others = conversation.participantEmails.filter { !selfEmails.contains($0) }
        switch replyMode {
        case .replyAll:
            let names = others.map { appState.store.person(for: $0).name }
            if names.isEmpty {
                return "Reply all"
            }
            return "Reply all · \(names.joined(separator: ", "))"
        case .reply:
            if let target = replyTarget(in: conversation) {
                return "Reply · \(appState.store.person(for: target).name)"
            }
            return "Reply"
        }
    }

    private func replyTarget(in conversation: Conversation) -> String? {
        let lastOther = messages.last { !appState.store.isSelf($0.from) }
        if let lastOther {
            return lastOther.from
        }
        return conversation.participantEmails.first { !appState.store.isSelf($0) }
    }

    private func send(in conversation: Conversation) {
        let body = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !body.isEmpty || !pendingAttachments.isEmpty else { return }
        guard appState.store.sendingAccount(for: conversation) != nil else { return }
        let attachments = pendingAttachments
        let recipients: [String]
        switch replyMode {
        case .replyAll:
            recipients = conversation.participantEmails.filter { !appState.store.isSelf($0) }
        case .reply:
            if let target = replyTarget(in: conversation) {
                recipients = [target]
            } else {
                recipients = conversation.participantEmails.filter { !appState.store.isSelf($0) }
            }
        }
        draft = ""
        pendingAttachments = []
        appState.sendReply(
            conversation: conversation,
            body: body,
            recipients: recipients,
            attachments: attachments
        )
    }

    private func applyRestoredDraft(_ restored: RestoredDraft?) {
        guard let restored, !restored.isNewMessage, restored.conversationID == conversationID else { return }
        draft = restored.body
        pendingAttachments = restored.attachments
        composerFocused = true
        appState.clearRestoredDraft()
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
            composerFocused = true
        case .replyAll:
            replyMode = .replyAll
            composerFocused = true
        }
    }
}

enum ReplyMode: Hashable {
    case replyAll
    case reply
}

struct ThreadHeader: View {
    @Environment(AppState.self) private var appState
    let conversation: Conversation
    @Binding var replyMode: ReplyMode

    init(conversation: Conversation, replyMode: Binding<ReplyMode>) {
        self.conversation = conversation
        self._replyMode = replyMode
    }

    var body: some View {
        let selfEmails = Set(appState.store.accounts.map(\.email))
        let others = conversation.participantEmails
            .filter { !selfEmails.contains($0) }
            .map { appState.store.person(for: $0) }
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .center, spacing: 12) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(conversation.title(people: appState.store.people, selfEmails: selfEmails))
                        .font(.headline)
                    HStack(spacing: 8) {
                        AvatarStack(people: others, size: 22)
                        Text(others.map(\.name).joined(separator: ", "))
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
                }
                Spacer(minLength: 8)
                Picker("Reply", selection: $replyMode) {
                    Text("Reply All").tag(ReplyMode.replyAll)
                    Text("Reply").tag(ReplyMode.reply)
                }
                .pickerStyle(.menu)
                .fixedSize()
                .controlSize(.small)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 10)
            Divider()
        }
    }
}
