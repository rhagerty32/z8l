import SwiftUI

struct ThreadInspector: View {
    @Environment(AppState.self) private var appState
    @Environment(AppPreferences.self) private var preferences

    var body: some View {
        Group {
            if let conversation = appState.selectedConversation, !appState.isComposing {
                inspector(for: conversation)
            } else {
                ContentUnavailableView(
                    "No conversation",
                    systemImage: "sidebar.trailing",
                    description: Text("People and files for the open thread show up here.")
                )
            }
        }
        .frame(minWidth: 0, maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
    }

    private func inspector(for conversation: Conversation) -> some View {
        let people = conversation.participantEmails.map { appState.store.person(for: $0) }
        let files = appState.store.messages(in: conversation.id)
            .flatMap(\.visibleAttachments)
        return ScrollView {
            VStack(alignment: .leading, spacing: 10) {
                Text("People")
                    .font(.caption)
                    .foregroundStyle(.tertiary)
                ForEach(people) { person in
                    InspectorPersonRow(
                        person: person,
                        isSelf: appState.store.isSelf(person.email)
                    )
                }
                Button(preferences.isThreadMuted(conversation.id) ? "Unmute thread" : "Mute thread") {
                    preferences.setThreadMuted(
                        conversation.id,
                        muted: !preferences.isThreadMuted(conversation.id)
                    )
                }
                .buttonStyle(.borderless)
                if !appState.gmailLabels.isEmpty {
                    Text("Labels")
                        .font(.caption)
                        .foregroundStyle(.tertiary)
                        .padding(.top, 4)
                    ForEach(appState.gmailLabels) { label in
                        Button {
                            appState.toggleUserLabel(label.id, on: conversation.id)
                        } label: {
                            HStack(spacing: 6) {
                                LabelTagIcon(label: label)
                                Text(label.name)
                                    .foregroundStyle(.primary)
                                Spacer()
                                if conversation.userLabelIDs.contains(label.id) {
                                    Image(systemName: "checkmark")
                                        .foregroundStyle(.secondary)
                                }
                            }
                        }
                        .buttonStyle(.plain)
                    }
                }
                if !files.isEmpty {
                    Text("Files")
                        .font(.caption)
                        .foregroundStyle(.tertiary)
                        .padding(.top, 4)
                    ForEach(files) { attachment in
                        InspectorAttachmentRow(attachment: attachment, conversation: conversation)
                    }
                }
            }
            .padding(12)
            .padding(.top, 2)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .scrollContentBackground(.hidden)
        .contentMargins(.top, 0, for: .scrollContent)
    }
}

private struct InspectorPersonRow: View {
    @Environment(AppState.self) private var appState
    @Environment(AppPreferences.self) private var preferences
    let person: Person
    var isSelf: Bool
    @State private var showingProfile = false
    @State private var renaming = false
    @State private var nameDraft = ""

    var body: some View {
        HStack(alignment: .top, spacing: 8) {
            PersonAvatar(person: person, size: 28)
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    if renaming, !isSelf {
                        InlineRenameField(
                            text: $nameDraft,
                            style: .body(semibold: true),
                            onSubmit: commitRename,
                            onCancel: { renaming = false }
                        )
                    } else {
                        Text(isSelf ? "You" : person.name)
                            .font(.subheadline.weight(.medium))
                            .help(isSelf ? "You" : "Double-click to edit name")
                            .highPriorityGesture(
                                TapGesture(count: 2).onEnded {
                                    guard !isSelf else { return }
                                    nameDraft = person.name
                                    renaming = true
                                }
                            )
                    }
                }
                Text(person.email)
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .textSelection(.enabled)
                    .lineLimit(1)
                if !person.title.isEmpty || !person.company.isEmpty {
                    Text([person.title, person.company].filter { !$0.isEmpty }.joined(separator: " · "))
                        .font(.caption)
                        .foregroundStyle(.tertiary)
                        .lineLimit(1)
                }
            }
            Spacer(minLength: 0)
            if !isSelf {
                let exact = preferences.mutedSenders.contains(person.email.lowercased())
                let muted = preferences.isSenderMuted(person.email)
                Button(exact ? "Unmute" : "Mute") {
                    if exact {
                        preferences.removeMutedSender(person.email.lowercased())
                    } else {
                        preferences.addMutedSender(person.email)
                    }
                }
                .buttonStyle(.borderless)
                .font(.caption)
                .disabled(muted && !exact)
                .help(muted && !exact ? "Muted by a domain rule in Settings" : "Mute notifications from this sender")
            }
        }
        .contentShape(Rectangle())
        .pointerStyle(.link)
        .onTapGesture {
            guard !renaming else { return }
            showingProfile = true
        }
        .popover(isPresented: $showingProfile, arrowEdge: .leading) {
            PersonProfilePopover(person: person, isSelf: isSelf)
        }
    }

    private func commitRename() {
        appState.renamePerson(email: person.email, name: nameDraft)
        renaming = false
    }
}
