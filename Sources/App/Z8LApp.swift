import SwiftUI

@main
struct Z8LApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    @State private var appState = AppState()
    @State private var preferences = AppPreferences.shared

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(appState)
                .environment(preferences)
        }
        .defaultSize(width: 1280, height: 800)
        .windowResizability(.contentMinSize)
        .windowToolbarStyle(.unifiedCompact(showsTitle: false))
        .commands {
            MailCommands(appState: appState, preferences: preferences)
        }

        Settings {
            SettingsView()
                .environment(appState)
                .environment(preferences)
                .preferredColorScheme(preferences.appearance.colorScheme)
                .frame(minWidth: 920, minHeight: 760)
        }
    }
}
