import SwiftUI

struct SlashCommandsSettingsView: View {
    @Environment(AppPreferences.self) private var preferences
    @Environment(AppState.self) private var appState
    @State private var trigger = ""
    @State private var bodyHTML = ""
    @State private var attachments: [Attachment] = []
    @State private var pendingLabels: [GmailLabel] = []
    @State private var editingID: UUID?
    @State private var note = ""
    @FocusState private var composerFocused: Bool

    var body: some View {
        Form {
            Section {
                labeledRow("/quote @name", detail: "Insert that person’s last message as a quote")
                labeledRow("/unquote", detail: "Remove quoted blocks from the draft")
                labeledRow("/solo @name", detail: "Reply only to that person")
                labeledRow("/all", detail: "Reply to everyone in the thread")
                labeledRow("/label name", detail: "Apply a Gmail label when you send")
            } header: {
                Text("Built-in")
            } footer: {
                Text("Type / in the composer, then a command. Same idea as @mentions.")
            }

            Section {
                if preferences.slashSnippets.isEmpty {
                    Text("No custom snippets yet.")
                        .foregroundStyle(.secondary)
                } else {
                    ForEach(preferences.slashSnippets) { snippet in
                        Button {
                            load(snippet)
                        } label: {
                            HStack {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(snippet.slash)
                                    Text(preview(snippet.html))
                                        .font(.caption)
                                        .foregroundStyle(.secondary)
                                        .lineLimit(2)
                                }
                                Spacer()
                                if editingID == snippet.id {
                                    Text("Editing")
                                        .font(.caption)
                                        .foregroundStyle(.tertiary)
                                }
                            }
                        }
                        .buttonStyle(.plain)
                        .contextMenu {
                            Button("Delete", role: .destructive) {
                                if editingID == snippet.id { resetEditor() }
                                preferences.removeSnippet(snippet.id)
                            }
                        }
                    }
                    .onDelete { offsets in
                        for id in offsets.map({ preferences.slashSnippets[$0].id }) {
                            if editingID == id { resetEditor() }
                            preferences.removeSnippet(id)
                        }
                    }
                }
            } header: {
                Text("Snippets")
            }

            Section {
                TextField("Trigger", text: $trigger, prompt: Text("intro"))
                    .onSubmit(save)
                ComposerView(
                    caption: "Snippet body",
                    draft: $bodyHTML,
                    attachments: $attachments,
                    composerFocused: $composerFocused,
                    maxEditorHeight: 220,
                    mentionPeople: appState.store.typeaheadPeople(),
                    showsAttach: false,
                    showsSend: false,
                    slashEnabled: false,
                    showsMergeTagBar: true,
                    onAttach: {},
                    onSend: {},
                    pendingLabels: $pendingLabels
                )
                HStack {
                    Button(editingID == nil ? "Add snippet" : "Save snippet", action: save)
                        .disabled(!canSave)
                    if editingID != nil {
                        Button("Cancel") {
                            resetEditor()
                        }
                    }
                    Spacer()
                    if !note.isEmpty {
                        Text(note)
                            .foregroundStyle(.secondary)
                    }
                }
            } header: {
                Text(editingID == nil ? "New snippet" : "Edit snippet")
            } footer: {
                Text("The trigger is the word after /. Use merge tags like {{First Name}} for the To person. Missing values turn into a warn highlight when you run the snippet.")
            }
        }
        .formStyle(.grouped)
        .padding()
    }

    private var normalizedTrigger: String {
        SlashSnippet.normalizedTrigger(trigger)
    }

    private var canSave: Bool {
        !normalizedTrigger.isEmpty && !MailComposeHTML.isBlank(bodyHTML)
    }

    private func labeledRow(_ command: String, detail: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(command)
            Text(detail)
                .font(.caption)
                .foregroundStyle(.secondary)
        }
    }

    private func preview(_ html: String) -> String {
        let text = QuoteClipper.htmlToText(html)
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: "\n", with: " ")
        return text.isEmpty ? "Empty" : text
    }

    private func load(_ snippet: SlashSnippet) {
        editingID = snippet.id
        trigger = snippet.trigger
        bodyHTML = snippet.html
        attachments = []
        note = ""
        composerFocused = true
    }

    private func resetEditor() {
        editingID = nil
        trigger = ""
        bodyHTML = ""
        attachments = []
        note = ""
    }

    private func save() {
        let name = normalizedTrigger
        guard !name.isEmpty else { return }
        if SlashCatalog.reserved.contains(name) {
            note = "/\(name) is a built-in command."
            return
        }
        if let other = preferences.slashSnippets.first(where: { $0.trigger == name && $0.id != editingID }) {
            note = "\(other.slash) already exists."
            return
        }
        let snippet = SlashSnippet(id: editingID ?? UUID(), trigger: name, html: bodyHTML)
        preferences.upsertSnippet(snippet)
        let slash = snippet.slash
        resetEditor()
        note = "Saved \(slash)."
    }
}