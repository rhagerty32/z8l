import AppKit
import Carbon

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    func applicationWillFinishLaunching(_ notification: Notification) {
        MailNotifications.shared.install()
        applyDockIcon()
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        applyDockIcon()
        MailNotifications.shared.refreshDockBadge()
        MailWatchService.syncWithPreferences()
        NSAppleEventManager.shared().setEventHandler(
            self,
            andSelector: #selector(handleGetURLEvent(_:replyEvent:)),
            forEventClass: AEEventClass(kInternetEventClass),
            andEventID: AEEventID(kAEGetURL)
        )
    }

    func application(_ application: NSApplication, open urls: [URL]) {
        urls.forEach(Self.routeOpenURL)
    }

    @objc private func handleGetURLEvent(
        _ event: NSAppleEventDescriptor,
        replyEvent: NSAppleEventDescriptor
    ) {
        guard
            let string = event.paramDescriptor(forKeyword: AEKeyword(keyDirectObject))?.stringValue,
            let url = URL(string: string)
        else { return }
        Self.routeOpenURL(url)
    }

    static func routeOpenURL(_ url: URL) {
        if MailWatchLink.consume(url) { return }
        GoogleAuthService.handleOpenURL(url)
    }

    /// Launching `z8l.app/Contents/MacOS/z8l` from the run script skips Launch
    /// Services, so apply the user-chosen (or compiled) icon ourselves.
    private func applyDockIcon() {
        AppPreferences.shared.apply()
    }
}
