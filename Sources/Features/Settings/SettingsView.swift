import SwiftUI

struct SettingsView: View {
    @Environment(AppState.self) private var appState
    @Environment(AppPreferences.self) private var preferences
    @State private var teamDraft = ""
    @State private var teamStatus = ""

    var body: some View {
        TabView {
            Tab("General", systemImage: "gearshape") {
                generalForm
            }
            Tab("Hotkeys", systemImage: "keyboard") {
                HotkeysSettingsView()
            }
        }
    }

    private var generalForm: some View {
        Form {
            appearanceSection
            messagesSection
            threadListSection
            panelsSection
            appIconSection
            Section("Accounts") {
                if appState.store.accounts.isEmpty {
                    Text("No accounts yet. Add one from the sidebar.")
                        .foregroundStyle(.secondary)
                } else {
                    ForEach(appState.store.accounts) { account in
                        HStack {
                            PersonAvatar(person: appState.store.person(for: account.email), size: 28)
                            VStack(alignment: .leading) {
                                Text(account.displayName)
                                Text(account.email)
                                    .foregroundStyle(.secondary)
                            }
                            Spacer()
                            Button("Remove", role: .destructive) {
                                appState.removeAccount(account.id)
                            }
                        }
                    }
                }
                Button("Add Google account") {
                    Task { await appState.addGoogleAccount() }
                }
                .disabled(appState.isSigningIn)
                Button("Add sample mailbox") {
                    appState.showingAccountPicker = true
                }
            }
            Section {
                if teamMembers.isEmpty {
                    Text("No teammates yet.")
                        .foregroundStyle(.secondary)
                } else {
                    ForEach(teamMembers, id: \.email) { person in
                        HStack(spacing: 8) {
                            PersonAvatar(person: person, size: 28)
                            VStack(alignment: .leading, spacing: 1) {
                                Text(person.name)
                                Text(person.email)
                                    .foregroundStyle(.secondary)
                            }
                            Spacer()
                            Button("Remove", role: .destructive) {
                                appState.removeTeamMember(person.email)
                                teamStatus = ""
                            }
                        }
                    }
                }
                HStack {
                    TextField("name@company.com", text: $teamDraft)
                        .textFieldStyle(.roundedBorder)
                        .onSubmit(addTeamMember)
                    Button("Add") {
                        addTeamMember()
                    }
                    .disabled(!TeamAlignment.isValidEmail(teamDraft))
                }
                if !appState.workDomains.isEmpty {
                    let pending = appState.pendingDomainTeamEmails()
                    Button(autoAddLabel(pendingCount: pending.count)) {
                        let added = appState.autoAddTeamFromDomains()
                        if added == 0 {
                            teamStatus = "Everyone on \(domainList) is already on the team."
                        } else {
                            teamStatus = added == 1
                                ? "Added 1 person from \(domainList)."
                                : "Added \(added) people from \(domainList)."
                        }
                    }
                    .disabled(pending.isEmpty)
                } else {
                    Text("Sign in with a work email to auto-add people on your domain. Gmail and other public inboxes are skipped.")
                        .foregroundStyle(.secondary)
                }
                if !teamStatus.isEmpty {
                    Text(teamStatus)
                        .foregroundStyle(.secondary)
                }
            } header: {
                Text("Team members")
            } footer: {
                Text("In a thread with people outside the team, teammates sit on the right with you. If the thread is only your team, only you stay on the right.")
            }
            if let authError = appState.authError {
                Section("Google") {
                    Text(authError)
                        .foregroundStyle(.red)
                }
            }
        }
        .formStyle(.grouped)
        .padding()
    }

    @ViewBuilder
    private var appearanceSection: some View {
        @Bindable var preferences = preferences
        Section("Appearance") {
            Picker("Theme", selection: $preferences.appearance) {
                ForEach(AppAppearance.allCases) { mode in
                    Text(mode.title).tag(mode)
                }
            }
            .pickerStyle(.segmented)
        }
    }

    @ViewBuilder
    private var messagesSection: some View {
        @Bindable var preferences = preferences
        Section {
            Picker("Preview length", selection: $preferences.messagePreviewLength) {
                ForEach(MessagePreviewLength.allCases) { length in
                    Text(length.title).tag(length)
                }
            }
            .pickerStyle(.segmented)
        } header: {
            Text("Messages")
        } footer: {
            Text("Long messages collapse in the thread. Click a collapsed message to open the full thing.")
        }
    }

    @ViewBuilder
    private var threadListSection: some View {
        @Bindable var preferences = preferences
        Section {
            Toggle("Unread dot", isOn: $preferences.unreadShowDot)
            Toggle("Unread background", isOn: $preferences.unreadShowBackground)
            Toggle("Bold unread text", isOn: $preferences.unreadBold)
            VStack(alignment: .leading, spacing: 10) {
                Text("Accent")
                    .foregroundStyle(.secondary)
                HStack(spacing: 8) {
                    ForEach(UnreadAccent.allCases) { accent in
                        Button {
                            preferences.unreadAccent = accent
                        } label: {
                            Circle()
                                .fill(accent.color)
                                .frame(width: 22, height: 22)
                                .overlay {
                                    Circle()
                                        .strokeBorder(Color.primary.opacity(0.18), lineWidth: 1)
                                }
                                .overlay {
                                    if preferences.unreadAccent == accent {
                                        Circle()
                                            .strokeBorder(Color.primary.opacity(0.85), lineWidth: 2)
                                            .padding(-3)
                                    }
                                }
                        }
                        .buttonStyle(.plain)
                        .help(accent.title)
                        .accessibilityLabel(accent.title)
                    }
                }
                unreadPreview
            }
            .padding(.vertical, 4)
        } header: {
            Text("Thread list")
        } footer: {
            Text("Unread threads can use a dot, a light background, bold text, or any mix of the three. The accent colors the dot and the background.")
        }
    }

    private var unreadPreview: some View {
        let unread = true
        let weight: Font.Weight = unread && preferences.unreadBold ? .semibold : .regular
        return HStack(alignment: .top, spacing: 8) {
            Circle()
                .fill(Color.blue.opacity(0.85))
                .frame(width: 28, height: 28)
                .overlay {
                    Text("AF")
                        .font(.system(size: 10, weight: .semibold))
                        .foregroundStyle(.white)
                }
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    if unread && preferences.unreadShowDot {
                        Circle()
                            .fill(preferences.unreadAccent.color)
                            .frame(width: 6, height: 6)
                    }
                    Text("Revenue share split")
                        .font(.body.weight(weight))
                        .lineLimit(1)
                    Spacer()
                    Text("12:24 PM")
                        .font(.caption)
                        .foregroundStyle(.tertiary)
                }
                Text("Ashley Foggett: Thank you for the quick response.")
                    .font(.subheadline.weight(weight))
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 8)
        .background {
            RoundedRectangle(cornerRadius: 8, style: .continuous)
                .fill(unread && preferences.unreadShowBackground
                      ? preferences.unreadAccent.backgroundFill
                      : Color.primary.opacity(0.05))
        }
        .accessibilityLabel("Unread thread preview")
    }

    @ViewBuilder
    private var panelsSection: some View {
        @Bindable var preferences = preferences
        Section {
            Toggle("Sidebar", isOn: $preferences.sidebarOpen)
            Toggle("Conversation list", isOn: $preferences.conversationListOpen)
            Toggle("Inspector", isOn: $preferences.inspectorOpen)
        } header: {
            Text("Panels")
        } footer: {
            Text("These are the defaults when z8l opens. You can still hide a panel from the View menu or the toolbar.")
        }
    }

    @ViewBuilder
    private var appIconSection: some View {
        @Bindable var preferences = preferences
        Section {
            HStack(spacing: 16) {
                ForEach(AppIconStyle.allCases) { style in
                    Button {
                        preferences.appIcon = style
                    } label: {
                        VStack(spacing: 8) {
                            Image(nsImage: style.previewImage)
                                .resizable()
                                .interpolation(.high)
                                .frame(width: 72, height: 72)
                                .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                                .shadow(color: .black.opacity(0.18), radius: 6, y: 3)
                            Text(style.title)
                                .font(.caption)
                                .foregroundStyle(preferences.appIcon == style ? Color.accentColor : Color.secondary)
                        }
                        .padding(8)
                        .frame(maxWidth: .infinity)
                        .background(
                            RoundedRectangle(cornerRadius: 12, style: .continuous)
                                .fill(preferences.appIcon == style ? Color.accentColor.opacity(0.12) : Color.clear)
                        )
                        .overlay {
                            RoundedRectangle(cornerRadius: 12, style: .continuous)
                                .strokeBorder(
                                    preferences.appIcon == style ? Color.accentColor : Color.white.opacity(0.08),
                                    lineWidth: preferences.appIcon == style ? 2 : 1
                                )
                        }
                    }
                    .buttonStyle(.plain)
                    .help("Use the \(style.title.lowercased()) app icon in the Dock")
                }
            }
            .padding(.vertical, 4)
        } header: {
            Text("App icon")
        } footer: {
            Text("Light, Dark, and Clear are rendered from the Icon Composer file. This only changes the Dock icon while z8l is running.")
        }
    }

    private var teamMembers: [Person] {
        appState.teamEmails.sorted().map { appState.store.person(for: $0) }
    }

    private var domainList: String {
        appState.workDomains.joined(separator: ", ")
    }

    private func autoAddLabel(pendingCount: Int) -> String {
        if pendingCount == 0 {
            return "Add everyone from \(domainList)"
        }
        if pendingCount == 1 {
            return "Add 1 person from \(domainList)"
        }
        return "Add \(pendingCount) people from \(domainList)"
    }

    private func addTeamMember() {
        let raw = teamDraft
        if appState.addTeamMember(raw) {
            teamDraft = ""
            teamStatus = ""
        } else if TeamAlignment.isValidEmail(raw), appState.store.isSelf(raw) {
            teamStatus = "That's one of your own accounts."
        } else {
            teamStatus = "Enter a full email address."
        }
    }
}
