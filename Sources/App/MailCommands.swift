import SwiftUI

struct MailCommands: Commands {
    var appState: AppState
    var preferences: AppPreferences

    var body: some Commands {
        CommandGroup(replacing: .newItem) {
            Button("New Message") {
                HotkeyRouter.perform(.newMessage, appState: appState, preferences: preferences)
            }
            .mailHotkey(.newMessage, bindings: preferences.hotkeys)
            .disabled(!appState.hasAccounts)
        }

        CommandGroup(after: .newItem) {
            Button("Search Mail") {
                HotkeyRouter.perform(.searchMail, appState: appState, preferences: preferences)
            }
            .mailHotkey(.searchMail, bindings: preferences.hotkeys)
            .disabled(!appState.hasAccounts)
        }

        CommandMenu("Message") {
            Button("Send") {
                appState.issue(.sendDraft)
            }
            .mailHotkey(preferences.hotkeys.menuSendAction, bindings: preferences.hotkeys)
            .disabled(!canSend)

            Button("Attach File") {
                HotkeyRouter.perform(.attachFile, appState: appState, preferences: preferences)
            }
            .mailHotkey(.attachFile, bindings: preferences.hotkeys)
            .disabled(!canCompose)

            Divider()

            Button("Reply") {
                HotkeyRouter.perform(.reply, appState: appState, preferences: preferences)
            }
            .mailHotkey(.reply, bindings: preferences.hotkeys)
            .disabled(!canReply)

            Button("Reply All") {
                HotkeyRouter.perform(.replyAll, appState: appState, preferences: preferences)
            }
            .mailHotkey(.replyAll, bindings: preferences.hotkeys)
            .disabled(!canReply)

            Divider()

            Button("Mark as Unread") {
                HotkeyRouter.perform(.markUnread, appState: appState, preferences: preferences)
            }
            .mailHotkey(.markUnread, bindings: preferences.hotkeys)
            .disabled(appState.selectedConversation == nil)

            Button(
                appState.selectedConversation?.mailbox == .trash ? "Delete Forever" : "Delete",
                role: .destructive
            ) {
                if let id = appState.selectedConversationID {
                    appState.deleteConversation(id)
                }
            }
            .disabled(appState.selectedConversation == nil)

            Button("Cancel Compose") {
                HotkeyRouter.perform(.cancelCompose, appState: appState, preferences: preferences)
            }
            .mailHotkey(.cancelCompose, bindings: preferences.hotkeys)
            .disabled(!appState.isComposing)
        }

        CommandGroup(after: .sidebar) {
            Button(preferences.inspectorOpen ? "Hide Inspector" : "Show Inspector") {
                HotkeyRouter.perform(.toggleInspector, appState: appState, preferences: preferences)
            }
            .mailHotkey(.toggleInspector, bindings: preferences.hotkeys)
            .disabled(!appState.hasAccounts)

            Button(preferences.sidebarOpen ? "Hide Sidebar" : "Show Sidebar") {
                HotkeyRouter.perform(.toggleSidebar, appState: appState, preferences: preferences)
            }
            .mailHotkey(.toggleSidebar, bindings: preferences.hotkeys)

            Button(preferences.conversationListOpen ? "Hide Conversation List" : "Show Conversation List") {
                HotkeyRouter.perform(.toggleConversationList, appState: appState, preferences: preferences)
            }
            .mailHotkey(.toggleConversationList, bindings: preferences.hotkeys)

            Divider()

            Button("Inbox") {
                HotkeyRouter.perform(.goInbox, appState: appState, preferences: preferences)
            }
            .mailHotkey(.goInbox, bindings: preferences.hotkeys)
            .disabled(!appState.hasAccounts)

            Button("Sent") {
                HotkeyRouter.perform(.goSent, appState: appState, preferences: preferences)
            }
            .mailHotkey(.goSent, bindings: preferences.hotkeys)
            .disabled(!appState.hasAccounts)

            Button("Drafts") {
                HotkeyRouter.perform(.goDrafts, appState: appState, preferences: preferences)
            }
            .mailHotkey(.goDrafts, bindings: preferences.hotkeys)
            .disabled(!appState.hasAccounts)

            Button("Trash") {
                HotkeyRouter.perform(.goTrash, appState: appState, preferences: preferences)
            }
            .mailHotkey(.goTrash, bindings: preferences.hotkeys)
            .disabled(!appState.hasAccounts)

            Divider()

            Button("Next Conversation") {
                HotkeyRouter.perform(.nextConversation, appState: appState, preferences: preferences)
            }
            .mailHotkey(.nextConversation, bindings: preferences.hotkeys)
            .disabled(!appState.hasAccounts)

            Button("Previous Conversation") {
                HotkeyRouter.perform(.previousConversation, appState: appState, preferences: preferences)
            }
            .mailHotkey(.previousConversation, bindings: preferences.hotkeys)
            .disabled(!appState.hasAccounts)

            Divider()

            Button("Refresh") {
                HotkeyRouter.perform(.refresh, appState: appState, preferences: preferences)
            }
            .mailHotkey(.refresh, bindings: preferences.hotkeys)
            .disabled(!appState.hasAccounts || appState.isSyncing)
        }
    }

    private var canCompose: Bool {
        appState.hasAccounts && (appState.isComposing || appState.selectedConversation != nil)
    }

    private var canSend: Bool {
        canCompose && !appState.isSending
    }

    private var canReply: Bool {
        appState.hasAccounts && appState.selectedConversation != nil && !appState.isComposing
    }
}
