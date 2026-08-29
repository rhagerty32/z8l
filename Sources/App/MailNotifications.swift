import AppKit
import UserNotifications

@MainActor
final class MailNotifications: NSObject, UNUserNotificationCenterDelegate {
    static let shared = MailNotifications()

    private weak var appState: AppState?
    private var didInstall = false

    func attach(_ state: AppState) {
        appState = state
        install()
        if AppPreferences.shared.desktopNotificationsEnabled {
            Task { await requestAuthorizationIfNeeded() }
        }
        refreshDockBadge()
    }

    func install() {
        guard !didInstall else { return }
        didInstall = true
        UNUserNotificationCenter.current().delegate = self
    }

    func requestAuthorizationIfNeeded() async {
        let center = UNUserNotificationCenter.current()
        let settings = await center.notificationSettings()
        switch settings.authorizationStatus {
        case .authorized, .provisional: return
        case .denied: return
        default:
            _ = try? await center.requestAuthorization(options: [.alert, .sound, .badge])
        }
    }

    func refreshDockBadge() {
        guard let application = NSApp else { return }
        guard AppPreferences.shared.dockUnreadBadge, let appState else {
            application.dockTile.badgeLabel = nil
            application.dockTile.display()
            syncDeliveredNotifications()
            return
        }
        let count = appState.inboxUnreadCount
        if count <= 0 {
            application.dockTile.badgeLabel = nil
        } else if count > 99 {
            application.dockTile.badgeLabel = "99+"
        } else {
            application.dockTile.badgeLabel = "\(count)"
        }
        application.dockTile.display()
        syncDeliveredNotifications()
    }

    func clear(for conversation: Conversation) {
        Task {
            await Self.removeDelivered(
                matching: NotificationMatch(
                    conversationID: conversation.id,
                    gmailThreadID: conversation.gmailThreadID
                )
            )
        }
    }

    func notifyNewMail(
        incoming: [UUID: [Message]],
        previouslyKnown: Set<String>,
        store: MockMailStore
    ) {
        guard AppPreferences.shared.desktopNotificationsEnabled else { return }
        guard !Self.isPreviewOrFixture else { return }

        var posted = 0
        for (conversationID, messages) in incoming {
            guard posted < 8 else { break }
            guard let conversation = store.conversation(id: conversationID) else { continue }
            if conversation.mailbox == .drafts || conversation.mailbox == .trash || conversation.mailbox == .spam {
                continue
            }
            if AppPreferences.shared.isThreadMuted(conversationID) { continue }

            let fresh = messages.filter { message in
                !previouslyKnown.contains(store.messageIdentity(message))
                    && !store.isSelf(message.from)
                    && !AppPreferences.shared.isSenderMuted(message.from)
            }
            guard let latest = fresh.max(by: { $0.sentAt < $1.sentAt }) else { continue }
            post(conversation: conversation, message: latest, extraCount: fresh.count - 1, store: store)
            posted += 1
        }
    }

    func openConversation(_ id: Conversation.ID) {
        NSApp.activate(ignoringOtherApps: true)
        if let window = NSApp.windows.first(where: { $0.canBecomeMain }) {
            window.makeKeyAndOrderFront(nil)
        }
        appState?.openConversationFromNotification(id)
    }

    func openGmailThread(_ threadID: String) {
        NSApp.activate(ignoringOtherApps: true)
        if let window = NSApp.windows.first(where: { $0.canBecomeMain }) {
            window.makeKeyAndOrderFront(nil)
        }
        appState?.openGmailThread(threadID)
    }

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        completionHandler([.banner, .list, .sound])
    }

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        let raw = response.notification.request.content.userInfo[Self.conversationKey] as? String
            ?? (response.notification.request.content.userInfo[MailWatchLink.threadKey] as? String)
        completionHandler()
        Task { @MainActor in
            guard let raw else { return }
            if let id = UUID(uuidString: raw) {
                MailNotifications.shared.openConversation(id)
            } else {
                MailNotifications.shared.openGmailThread(raw)
            }
        }
    }

    private func post(
        conversation: Conversation,
        message: Message,
        extraCount: Int,
        store: MockMailStore
    ) {
        let selfEmails = Set(store.accounts.map(\.email))
        let sender = store.displayName(for: message.from)
        let thread = conversation.title(people: store.people, selfEmails: selfEmails)
        let content = UNMutableNotificationContent()
        content.title = sender
        content.subtitle = thread
        var body = Self.preview(for: message)
        if extraCount > 0 {
            body = extraCount == 1
                ? "\(body)\n+1 more message"
                : "\(body)\n+\(extraCount) more messages"
        }
        content.body = body
        content.sound = .default
        var userInfo: [String: String] = [Self.conversationKey: conversation.id.uuidString]
        if let threadID = conversation.gmailThreadID, !threadID.isEmpty {
            userInfo[MailWatchLink.threadKey] = threadID
        }
        content.userInfo = userInfo
        content.threadIdentifier = conversation.gmailThreadID ?? conversation.id.uuidString
        let request = UNNotificationRequest(
            identifier: "mail.\(conversation.id.uuidString).\(store.messageIdentity(message))",
            content: content,
            trigger: nil
        )
        Task {
            do {
                try await UNUserNotificationCenter.current().add(request)
            } catch {
                print("[z8l] notification: \(error)")
            }
        }
    }

    func postTest() async {
        await requestAuthorizationIfNeeded()
        let content = UNMutableNotificationContent()
        content.title = "z8l"
        content.body = "Notifications are working."
        content.sound = .default
        let request = UNNotificationRequest(
            identifier: "mail.test.\(UUID().uuidString)",
            content: content,
            trigger: nil
        )
        do {
            try await UNUserNotificationCenter.current().add(request)
        } catch {
            print("[z8l] notification: \(error)")
        }
    }

    private func syncDeliveredNotifications() {
        guard let appState else { return }
        let conversations = appState.store.conversations(
            in: nil,
            accountID: nil,
            tab: nil,
            search: ""
        )
        let unreadIDs = Set(conversations.filter(\.unread).map(\.id))
        let unreadThreads = Set(conversations.filter(\.unread).compactMap(\.gmailThreadID))
        let knownIDs = Set(conversations.map(\.id))
        let knownThreads = Set(conversations.compactMap(\.gmailThreadID))
        let clearAll = !appState.isRestoringMail && unreadIDs.isEmpty
        Task {
            await Self.removeStaleDelivered(
                unreadIDs: unreadIDs,
                unreadThreads: unreadThreads,
                knownIDs: knownIDs,
                knownThreads: knownThreads,
                clearAll: clearAll
            )
        }
    }

    private struct NotificationMatch: Sendable {
        var conversationID: UUID?
        var gmailThreadID: String?
        var isTest: Bool = false
    }

    private static func removeDelivered(matching target: NotificationMatch) async {
        let ids = await mailNotificationIDs { candidate in
            if target.isTest { return candidate.isTest }
            if let id = target.conversationID, candidate.conversationID == id { return true }
            if let thread = target.gmailThreadID, !thread.isEmpty, candidate.gmailThreadID == thread {
                return true
            }
            return false
        }
        remove(identifiers: ids)
    }

    private static func removeStaleDelivered(
        unreadIDs: Set<UUID>,
        unreadThreads: Set<String>,
        knownIDs: Set<UUID>,
        knownThreads: Set<String>,
        clearAll: Bool
    ) async {
        let ids = await mailNotificationIDs { candidate in
            if clearAll { return true }
            if candidate.isTest { return false }
            if let id = candidate.conversationID, knownIDs.contains(id) {
                return !unreadIDs.contains(id)
            }
            if let thread = candidate.gmailThreadID, knownThreads.contains(thread) {
                return !unreadThreads.contains(thread)
            }
            return false
        }
        remove(identifiers: ids)
    }

    private static func mailNotificationIDs(
        where predicate: (NotificationMatch) -> Bool
    ) async -> [String] {
        let center = UNUserNotificationCenter.current()
        let delivered = await center.deliveredNotifications()
        let pending = await center.pendingNotificationRequests()
        var ids: [String] = []
        for notification in delivered {
            let request = notification.request
            guard let match = decode(request) else { continue }
            if predicate(match) { ids.append(request.identifier) }
        }
        for request in pending {
            guard let match = decode(request) else { continue }
            if predicate(match) { ids.append(request.identifier) }
        }
        return ids
    }

    private static func decode(_ request: UNNotificationRequest) -> NotificationMatch? {
        let identifier = request.identifier
        let info = request.content.userInfo
        var conversationID: UUID?
        var gmailThreadID: String?
        if identifier.hasPrefix("mail.test.") {
            return NotificationMatch(isTest: true)
        }
        if let raw = info[conversationKey] as? String {
            conversationID = UUID(uuidString: raw)
        }
        if let thread = info[MailWatchLink.threadKey] as? String, !thread.isEmpty {
            gmailThreadID = thread
        }
        if identifier.hasPrefix("mail.") {
            let rest = identifier.dropFirst(5)
            if let dot = rest.firstIndex(of: "."),
               let uuid = UUID(uuidString: String(rest[..<dot]))
            {
                conversationID = conversationID ?? uuid
            }
        } else if identifier.hasPrefix("watch.") {
            let rest = identifier.dropFirst(6)
            if let dot = rest.firstIndex(of: ".") {
                gmailThreadID = gmailThreadID ?? String(rest[..<dot])
            } else if !rest.isEmpty {
                gmailThreadID = gmailThreadID ?? String(rest)
            }
        } else if conversationID == nil, gmailThreadID == nil {
            return nil
        }
        if conversationID == nil, gmailThreadID == nil {
            let thread = request.content.threadIdentifier
            if !thread.isEmpty {
                if let uuid = UUID(uuidString: thread) {
                    conversationID = uuid
                } else {
                    gmailThreadID = thread
                }
            }
        }
        if conversationID == nil, gmailThreadID == nil {
            return identifier.hasPrefix("mail.") || identifier.hasPrefix("watch.")
                ? NotificationMatch()
                : nil
        }
        return NotificationMatch(conversationID: conversationID, gmailThreadID: gmailThreadID)
    }

    private static func remove(identifiers: [String]) {
        guard !identifiers.isEmpty else { return }
        let center = UNUserNotificationCenter.current()
        center.removeDeliveredNotifications(withIdentifiers: identifiers)
        center.removePendingNotificationRequests(withIdentifiers: identifiers)
    }

    nonisolated private static let conversationKey = "conversationID"

    private static func preview(for message: Message) -> String {
        var text = message.body.trimmingCharacters(in: .whitespacesAndNewlines)
        if text.isEmpty, let html = message.htmlBody {
            text = QuoteClipper.htmlToText(html).trimmingCharacters(in: .whitespacesAndNewlines)
        }
        text = text.replacingOccurrences(of: "\n", with: " ")
        if text.isEmpty, let attachment = message.visibleAttachments.first ?? message.attachments.first {
            return attachment.filename
        }
        if text.count > 180 {
            return String(text.prefix(179)) + "…"
        }
        return text
    }

    private static var isPreviewOrFixture: Bool {
        let env = ProcessInfo.processInfo.environment
        return env["Z8L_FIXTURES"] == "1" || env["XCODE_RUNNING_FOR_PREVIEWS"] == "1"
    }
}
