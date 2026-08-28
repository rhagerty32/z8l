import SwiftUI

struct ComposeNewView: View {
    @Environment(AppState.self) private var appState

    @State private var toText = ""
    @State private var recipients: [String] = []
    @State private var subject = ""
    @State private var draft = ""
    @State private var attachments: [Attachment] = []
    @State private var showingImporter = false
    @FocusState private var composerFocused: Bool
    @FocusState private var toFocused: Bool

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
                onAttach: { showingImporter = true },
                onSend: send
            )
        }
        .navigationTitle("New message")
        .fileImporter(
            isPresented: $showingImporter,
            allowedContentTypes: [.item],
            allowsMultipleSelection: true
        ) { result in
            attachments.append(contentsOf: ComposeFileStore.importFiles(result))
        }
        .onChange(of: appState.commandID) {
            handleMailCommand()
        }
        .onAppear {
            if let restored = appState.restoredDraft, restored.isNewMessage {
                recipients = restored.recipients
                subject = restored.subject
                draft = restored.body
                attachments = restored.attachments
                appState.clearRestoredDraft()
                composerFocused = true
            } else {
                toFocused = true
            }
        }
    }

    private var sendingAccount: Account? {
        if let id = appState.selectedAccountID {
            return appState.store.accounts.first { $0.id == id }
        }
        return appState.store.accounts.first
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("New message")
                .font(.headline)
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text("To")
                    .foregroundStyle(.tertiary)
                    .frame(width: 56, alignment: .leading)
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        ForEach(recipients, id: \.self) { email in
                            recipientChip(email)
                        }
                        TextField("Name or email", text: $toText)
                            .textFieldStyle(.plain)
                            .focused($toFocused)
                            .frame(minWidth: 120)
                            .onSubmit { commitRecipient() }
                    }
                }
            }
            HStack(spacing: 8) {
                Text("Subject")
                    .foregroundStyle(.tertiary)
                    .frame(width: 56, alignment: .leading)
                TextField("Conversation title", text: $subject)
                    .textFieldStyle(.plain)
            }
        }
        .padding(16)
        .overlay(alignment: .bottom) {
            Divider()
        }
    }

    private func recipientChip(_ email: String) -> some View {
        HStack(spacing: 4) {
            Text(appState.store.person(for: email).name)
                .font(.caption)
            Button {
                recipients.removeAll { $0 == email }
            } label: {
                Image(systemName: "xmark")
                    .font(.caption2)
            }
            .buttonStyle(.plain)
        }
        .padding(.horizontal, 8)
        .padding(.vertical, 4)
        .background(.quaternary, in: Capsule())
    }

    private func commitRecipient() {
        let raw = toText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !raw.isEmpty else { return }
        if let person = resolvePerson(raw), !recipients.contains(person.email) {
            recipients.append(person.email)
            toText = ""
            return
        }
        if raw.contains("@"), !recipients.contains(raw) {
            recipients.append(raw)
            toText = ""
        }
    }

    private func resolvePerson(_ query: String) -> Person? {
        let q = query.lowercased()
        if let person = appState.store.people.values.first(where: { $0.email.lowercased() == q }) {
            return person
        }
        return appState.store.people.values.first {
            $0.name.lowercased().contains(q) || $0.email.lowercased().contains(q)
        }
    }

    private func send() {
        commitRecipient()
        let body = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let account = sendingAccount else { return }
        guard !recipients.isEmpty else { return }
        guard !body.isEmpty || !attachments.isEmpty else { return }
        let pending = attachments
        let to = recipients
        let title = subject
        draft = ""
        attachments = []
        appState.sendNew(
            from: account,
            to: to,
            subject: title,
            body: body,
            attachments: pending
        )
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
        }
    }
}
