import SwiftUI

struct RootView: View {
    @Environment(AppState.self) private var appState
    @Environment(AppPreferences.self) private var preferences

    var body: some View {
        @Bindable var appState = appState
        Group {
            if appState.hasAccounts {
                MainSplitView()
            } else {
                SignInView()
            }
        }
        .sheet(isPresented: $appState.showingAccountPicker) {
            AccountPickerSheet()
                .environment(appState)
        }
        .onOpenURL { url in
            GoogleAuthService.handleOpenURL(url)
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
    }
}

struct MainSplitView: View {
    @Environment(AppState.self) private var appState
    @Environment(AppPreferences.self) private var preferences

    var body: some View {
        @Bindable var preferences = preferences
        columns
            .navigationSplitViewStyle(.balanced)
            .inspector(isPresented: $preferences.inspectorOpen) {
                ThreadInspector()
                    .inspectorColumnWidth(min: 240, ideal: 260, max: 360)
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
        @Bindable var preferences = preferences
        if preferences.conversationListOpen {
            NavigationSplitView(columnVisibility: columnVisibility) {
                SidebarView()
                    .navigationSplitViewColumnWidth(min: 180, ideal: 200, max: 240)
            } content: {
                ConversationListView()
                    .navigationSplitViewColumnWidth(min: 280, ideal: 320, max: 380)
            } detail: {
                detail
            }
        } else {
            NavigationSplitView(columnVisibility: columnVisibility) {
                SidebarView()
                    .navigationSplitViewColumnWidth(min: 180, ideal: 200, max: 240)
            } detail: {
                detail
            }
        }
    }

    private var columnVisibility: Binding<NavigationSplitViewVisibility> {
        Binding(
            get: {
                if preferences.sidebarOpen {
                    return .all
                }
                return preferences.conversationListOpen ? .doubleColumn : .detailOnly
            },
            set: { newValue in
                switch newValue {
                case .all:
                    preferences.sidebarOpen = true
                case .doubleColumn, .detailOnly:
                    preferences.sidebarOpen = false
                default:
                    break
                }
            }
        )
    }

    @ViewBuilder
    private var detail: some View {
        if appState.isComposing {
            ComposeNewView()
        } else if let conversation = appState.selectedConversation {
            ThreadView(conversationID: conversation.id)
        } else if appState.mailbox == .inbox && appState.inboxTab == nil {
            ContentUnavailableView(
                "Select a conversation",
                systemImage: "bubble.left.and.bubble.right",
                description: Text("Pick a thread from the list, or start a new message.")
            )
        } else {
            ContentUnavailableView(
                "No conversations",
                systemImage: appState.inboxTab?.symbol ?? appState.mailbox.symbol,
                description: Text("Nothing in \(appState.listTitle.lowercased()) yet.")
            )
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
