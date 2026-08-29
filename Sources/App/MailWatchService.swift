import Foundation
import ServiceManagement

@MainActor
enum MailWatchService {
    static let plistName = "app.z8l.mailwatch.plist"

    static func syncWithPreferences() {
        if ProcessInfo.processInfo.environment["Z8L_FIXTURES"] == "1" { return }
        let service = SMAppService.agent(plistName: plistName)
        let enabled = AppPreferences.shared.desktopNotificationsEnabled
        do {
            if enabled {
                switch service.status {
                case .enabled:
                    break
                default:
                    try service.register()
                }
            } else if service.status == .enabled {
                try service.unregister()
            }
        } catch {
            print("[z8l] mailwatch agent: \(error.localizedDescription)")
        }
    }

    static var statusText: String {
        switch SMAppService.agent(plistName: plistName).status {
        case .enabled:
            "Background watcher is running. Banners still fire after you quit z8l."
        case .requiresApproval:
            "Allow z8l in System Settings → General → Login Items & Extensions."
        case .notFound:
            "Watcher isn’t in this build. Run ./scripts/update.sh and reopen z8l."
        case .notRegistered:
            "Background watcher isn’t registered yet."
        default:
            "Background watcher status unknown."
        }
    }
}

