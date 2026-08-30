import SwiftUI

struct ComposeNewView: View {
    @Environment(AppState.self) private var appState

    @State private var recipients: [String] = []
    @State private var cc: [String] = []
    @State private var bcc: [String] = []
    @State private var recipientsExpanded = true
    @State private var draggingEmail: String?
    @State private var subject = ""
    @State private var draft = ""
    @State private var attachments: [Attachment] = []
    @State private var showingImporter = false
    @FocusState private var composerFocused: Bool
    @State private var pendingLabels: [GmailLabel] = []
    @State private var recipientsBeforeSolo: (to: [String], cc: [String], bcc: [String])?

    var body: some View {
        VStack(spacing: 0) {
            header
            Spacer()
            ContentUnavailableView(
                "Starts as a room once you send",
                systemImage: "text.bubble"
            )
            Spacer()
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            ComposerView(
                caption: sendingAccount?.email ?? "",
                draft: $draft,
                attachments: $attachments,
                composerFocused: $composerFocused,
                isSending: appState.isSending,
                maxEditorHeight: 220,
                mentionPeople: appState.store.typeaheadPeople(),
                quotePeople: appState.store.typeaheadPeople(),
                gmailLabels: appState.gmailLabels,
                mergeContext: SnippetMergeContext(
                    recipient: recipients.first.map { appState.store.person(for: $0) },
                    sender: sendingAccount?.asPerson,
                    subject: subject
                ),
                onMentionAdded: { person in
                    RecipientMove.addCCIfAbsent(
                        person.email,
                        to: recipients,
                        cc: &cc,
                        bcc: bcc
                    )
                },
                onSolo: { person in
                    if recipientsBeforeSolo == nil {
                        recipientsBeforeSolo = (recipients, cc, bcc)
                    }
                    recipients = [person.email]
                    cc = []
                    bcc = []
                    recipientsExpanded = true
                },
                onReplyAllSlash: {
                    if let saved = recipientsBeforeSolo {
                        recipients = saved.to
                        cc = saved.cc
                        bcc = saved.bcc
                        recipientsBeforeSolo = nil
                    }
                    recipientsExpanded = true
                },
                onAttach: { showingImporter = true },
                onSend: send,
                pendingLabels: $pendingLabels
            )
        }
        .navigationTitle("New message")
        .toolbarTitleDisplayMode(.inline)
        .fileImporter(
            isPresented: $showingImporter,
            allowedContentTypes: [.item],
            allowsMultipleSelection: true
        ) { result in
            attachments.append(contentsOf: ComposeFileStore.importFiles(result))
        }
        .onChange(of: appState.pendingComposerDrop) { _, drop in
            guard let drop else { return }
            attachments.append(contentsOf: drop.attachments)
            composerFocused = true
            appState.clearPendingComposerDrop()
        }
        .onChange(of: appState.commandID) {
            handleMailCommand()
        }
        .onAppear {
            if let restored = appState.restoredDraft, restored.isNewMessage {
                recipients = restored.recipients
                cc = restored.cc
                bcc = restored.bcc
                recipientsExpanded = restored.recipients.isEmpty
                subject = restored.subject
                draft = restored.body
                attachments = restored.attachments
                appState.clearRestoredDraft()
                composerFocused = true
            }
        }
    }

    private var sendingAccount: Account? {
        appState.currentAccount
    }

    private var people: [Person] {
        appState.store.typeaheadPeople()
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("New message")
                    .font(.headline)
                Spacer()
            }
            RecipientHeader(
                to: $recipients,
                cc: $cc,
                bcc: $bcc,
                people: people,
                draggingEmail: $draggingEmail,
                expanded: $recipientsExpanded,
                onReceive: { receiveRecipient($0, into: $1) }
            )
            HStack(spacing: 8) {
                Text("Subject")
                    .foregroundStyle(.tertiary)
                    .lineLimit(1)
                    .fixedSize()
                    .frame(width: RecipientEditor.labelWidth, alignment: .leading)
                TextField("Conversation title", text: $subject)
                    .textFieldStyle(.plain)
            }
        }
        .padding(16)
        .overlay(alignment: .bottom) {
            Divider()
        }
    }

    private func receiveRecipient(_ email: String, into lane: RecipientLane) {
        RecipientMove.apply(email, to: lane, toEmails: &recipients, cc: &cc, bcc: &bcc)
    }

    private func send() {
        let body = draft
        guard let account = sendingAccount else { return }
        guard !recipients.isEmpty else { return }
        guard !MailComposeHTML.isBlank(draft) || !attachments.isEmpty else { return }
        let pending = attachments
        let to = recipients
        let copied = cc
        let hidden = bcc
        let title = subject
        draft = ""
        attachments = []
        appState.sendNew(
            from: account,
            to: to,
            subject: title,
            body: body,
            attachments: pending,
            cc: copied,
            bcc: hidden,
            labelNames: pendingLabels.map(\.name)
        )
        pendingLabels = []
        recipientsBeforeSolo = nil
    }

    private func handleMailCommand() {
        guard let command = appState.lastCommand else { return }
        switch command {
        case .sendDraft:
            send()
        case .attachFile:
            showingImporter = true
        case .reply, .replyAll:
            break
        case .findInThread, .findNext, .findPrevious:
            break
        }
    }
}
