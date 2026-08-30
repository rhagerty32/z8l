import SwiftUI
import AppKit
import UserNotifications

struct SettingsView: View {
    @Environment(AppState.self) private var appState
    @Environment(AppPreferences.self) private var preferences
    @State private var teamDraft = ""
    @State private var teamStatus = ""
    @State private var muteDraft = ""
    @State private var notificationAuth: UNAuthorizationStatus = .notDetermined

    var body: some View {
        TabView {
            Tab("General", systemImage: "gearshape") {
                generalForm
            }
            Tab("Hotkeys", systemImage: "keyboard") {
                HotkeysSettingsView()
            }
            Tab("Slash commands", systemImage: "slash.circle") {
                SlashCommandsSettingsView()
            }
            Tab("Labels", systemImage: "tag") {
                LabelsSettingsView()
            }
            Tab("Signature", systemImage: "signature") {
                SignatureSettingsView()
                    .frame(minWidth: 880, minHeight: 640)
            }
        }
    }

    private var generalForm: some View {
        Form {
            appearanceSection
            notificationsSection
            messagesSection
            threadListSection
            panelsSection
            appIconSection
            Section("Account") {
                if let account = appState.currentAccount {
                    HStack {
                        PersonAvatar(person: appState.store.person(for: account.email), size: 28)
                        VStack(alignment: .leading) {
                            Text(account.displayName)
                            Text(account.email)
                                .foregroundStyle(.secondary)
                        }
                        Spacer()
                        Button("Sign Out", role: .destructive) {
                            appState.removeAccount(account.id)
                        }
                    }
                } else {
                    Text("No account signed in.")
                        .foregroundStyle(.secondary)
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
        .task {
            notificationAuth = await UNUserNotificationCenter.current().notificationSettings().authorizationStatus
        }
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
    private var notificationsSection: some View {
        @Bindable var preferences = preferences
        Section {
            Toggle("Desktop notifications", isOn: $preferences.desktopNotificationsEnabled)
            Toggle("Unread count on Dock", isOn: $preferences.dockUnreadBadge)
            if preferences.desktopNotificationsEnabled {
                Button("Send test notification") {
                    Task { await MailNotifications.shared.postTest() }
                }
            }
            if preferences.desktopNotificationsEnabled, notificationAuth == .denied {
                Text("Notifications are off in System Settings.")
                    .foregroundStyle(.secondary)
                Button("Open System Settings") {
                    if let url = URL(string: "x-apple.systempreferences:com.apple.Notifications-Settings.extension") {
                        NSWorkspace.shared.open(url)
                    }
                }
            }
        } header: {
            Text("Notifications")
        } footer: {
            Text(MailWatchService.statusText + " Your own sends are skipped. Use Send test notification to verify banners.")
        }
        Section {
            if preferences.mutedThreadIDs.isEmpty {
                Text("No muted threads.")
                    .foregroundStyle(.secondary)
            } else {
                ForEach(mutedThreads, id: \.id) { item in
                    HStack {
                        Text(item.title)
                            .lineLimit(1)
                        Spacer()
                        Button("Unmute", role: .destructive) {
                            preferences.setThreadMuted(item.id, muted: false)
                        }
                    }
                }
            }
        } header: {
            Text("Muted threads")
        } footer: {
            Text("Mute a thread from its context menu. Muted threads stay unread but never banner.")
        }
        Section {
            if preferences.mutedSenders.isEmpty {
                Text("No muted senders.")
                    .foregroundStyle(.secondary)
            } else {
                ForEach(preferences.mutedSenders, id: \.self) { rule in
                    HStack {
                        Text(rule)
                        Spacer()
                        Button("Remove", role: .destructive) {
                            preferences.removeMutedSender(rule)
                        }
                    }
                }
            }
            HStack {
                TextField("name@company.com or @company.com", text: $muteDraft)
                    .textFieldStyle(.roundedBorder)
                    .onSubmit(addMutedSender)
                Button("Mute") {
                    addMutedSender()
                }
                .disabled(AppPreferences.normalizedMuteRule(muteDraft) == nil)
            }
        } header: {
            Text("Muted senders")
        } footer: {
            Text("Mute an address or a whole domain with @company.com.")
        }
        .onChange(of: preferences.desktopNotificationsEnabled) { _, enabled in
            guard enabled else { return }
            Task {
                await MailNotifications.shared.requestAuthorizationIfNeeded()
                notificationAuth = await UNUserNotificationCenter.current().notificationSettings().authorizationStatus
            }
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
        Section {
            Toggle("Sent mailbox (legacy)", isOn: $preferences.legacySentMailbox)
        } header: {
            Text("Mailboxes")
        } footer: {
            Text("Sent mail stays in the inbox by default, like a chat. Turn this on for a separate Sent folder.")
        }
    }

    private var unreadPreview: some View {
        let unread = true
        let weight: Font.Weight = unread && preferences.unreadBold ? .semibold : .regular
        return VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 6) {
                if unread && preferences.unreadShowDot {
                    Circle()
                        .fill(preferences.unreadAccent.color)
                        .frame(width: 6, height: 6)
                }
                Text("Revenue share split")
                    .font(.body.weight(weight))
                    .lineLimit(1)
                    .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
                Text("12:24 PM")
                    .font(.caption)
                    .foregroundStyle(.tertiary)
                    .fixedSize()
            }
            Text("Ashley Foggett: Thank you for the quick response.")
                .font(.subheadline.weight(weight))
                .foregroundStyle(.secondary)
                .lineLimit(1)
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

    private var mutedThreads: [(id: UUID, title: String)] {
        let selfEmails = Set(appState.store.accounts.map(\.email))
        return preferences.mutedThreadIDs.sorted { $0.uuidString < $1.uuidString }.map { id in
            if let conversation = appState.store.conversation(id: id) {
                return (id, conversation.title(people: appState.store.people, selfEmails: selfEmails))
            }
            return (id, "Muted thread")
        }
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

    private func addMutedSender() {
        if preferences.addMutedSender(muteDraft) {
            muteDraft = ""
        }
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
