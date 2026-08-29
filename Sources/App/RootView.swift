import SwiftUI

struct RootView: View {
    @Environment(AppState.self) private var appState
    @Environment(AppPreferences.self) private var preferences

    var body: some View {
        Group {
            if appState.hasAccounts {
                MainSplitView()
                    .frame(minWidth: 400, minHeight: 360)
            } else {
                SignInView()
            }
        }
        .onOpenURL { url in
            AppDelegate.routeOpenURL(url)
        }
        .task {
            await appState.startIfNeeded()
        }
        .alert(
            "Couldn't send",
            isPresented: Binding(
                get: { appState.sendError != nil },
                set: { if !$0 { appState.sendError = nil } }
            )
        ) {
            Button("OK", role: .cancel) {
                appState.sendError = nil
            }
        } message: {
            Text(appState.sendError ?? "")
        }
        .background {
            HotkeyMonitorInstaller()
        }
        .preferredColorScheme(preferences.appearance.colorScheme)
        .onChange(of: preferences.legacySentMailbox) { _, enabled in
            if !enabled, appState.mailbox == .sent {
                appState.selectInboxTab(.primary)
            }
        }
    }
}

struct MainSplitView: View {
    @Environment(AppState.self) private var appState
    @Environment(AppPreferences.self) private var preferences

    var body: some View {
        @Bindable var preferences = preferences
        columns
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .inspector(isPresented: $preferences.inspectorOpen) {
                ThreadInspector()
                    .inspectorColumnWidth(min: 100, ideal: 200, max: 280)
            }
            .toolbar {
                ToolbarItem(placement: .primaryAction) {
                    Button("New Message", systemImage: "square.and.pencil") {
                        appState.beginCompose()
                    }
                    .help("New Message (\(preferences.hotkeys.display(for: .newMessage)))")
                }
                ToolbarItem(placement: .automatic) {
                    Button(
                        preferences.inspectorOpen ? "Hide Inspector" : "Show Inspector",
                        systemImage: "sidebar.trailing"
                    ) {
                        preferences.inspectorOpen.toggle()
                    }
                    .help("Toggle Inspector (\(preferences.hotkeys.display(for: .toggleInspector)))")
                }
            }
    }

    @ViewBuilder
    private var columns: some View {
        GeometryReader { geo in
            HSplitView {
                if preferences.sidebarOpen {
                    SidebarView()
                        .frame(minWidth: 100, idealWidth: 180, maxWidth: 220)
                        .frame(maxHeight: .infinity)
                }
                if preferences.conversationListOpen {
                    ConversationListView()
                        .frame(minWidth: 120, idealWidth: 240, maxWidth: 300)
                        .frame(maxHeight: .infinity)
                }
                NavigationStack {
                    detail
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                }
                .frame(minWidth: 48, maxWidth: .infinity, maxHeight: .infinity)
            }
            .frame(width: geo.size.width, height: geo.size.height)
        }
    }

    @ViewBuilder
    private var detail: some View {
        if appState.isComposing {
            ComposeNewView()
        } else if let conversation = appState.selectedConversation {
            ThreadView(conversationID: conversation.id)
                .id(conversation.id)
                .transaction { $0.disablesAnimations = true }
        } else if appState.isRestoringMail || appState.isSyncing {
            ProgressView("Loading inbox…")
                .controlSize(.regular)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else if appState.navigableConversations.isEmpty {
            ContentUnavailableView(
                appState.authError == nil ? "No conversations" : "Couldn't load mail",
                systemImage: appState.authError == nil ? appState.listSymbol : "exclamationmark.triangle",
                description: Text(
                    appState.authError
                        ?? "Nothing in \(appState.listTitle.lowercased()) yet."
                )
            )
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else {
            ContentUnavailableView(
                "Select a conversation",
                systemImage: "bubble.left.and.bubble.right",
                description: Text("Pick a thread from the list, or start a new message.")
            )
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }
}

#Preview("Signed in") {
    RootView()
        .environment(AppState.previewPopulated())
        .environment(AppPreferences.shared)
        .frame(width: 1280, height: 800)
}

#Preview("Sign in") {
    RootView()
        .environment(AppState())
        .environment(AppPreferences.shared)
        .frame(width: 900, height: 640)
}
