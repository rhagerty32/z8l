import Foundation
import UserNotifications

@main
enum MailWatchMain {
    static func main() {
        let delegate = MailWatchNotificationDelegate()
        UNUserNotificationCenter.current().delegate = delegate
        let task = Task { await MailWatchEngine.run() }
        withExtendedLifetime((delegate, task)) {
            RunLoop.main.run()
        }
    }
}
