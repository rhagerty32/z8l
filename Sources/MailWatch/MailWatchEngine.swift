import Foundation
import UserNotifications

enum MailWatchEngine {
    static let pollInterval: Duration = .seconds(45)

    static func run() async {
        await requestNotifications()
        while !Task.isCancelled {
            if MailWatchDefaults.notificationsEnabled, !uiAppIsRunning() {
                await pollOnce()
            }
            try? await Task.sleep(for: pollInterval)
        }
    }

    private static func requestNotifications() async {
        let center = UNUserNotificationCenter.current()
        let settings = await center.notificationSettings()
        if settings.authorizationStatus == .notDetermined || settings.authorizationStatus == .denied {
            _ = try? await center.requestAuthorization(options: [.alert, .sound, .badge])
        }
    }

    private static func uiAppIsRunning() -> Bool {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/bin/pgrep")
        process.arguments = ["-x", "z8l"]
        process.standardOutput = Pipe()
        process.standardError = Pipe()
        do {
            try process.run()
            process.waitUntilExit()
            return process.terminationStatus == 0
        } catch {
            return false
        }
    }

    private static func pollOnce() async {
        let sessions = TokenStore.loadAll()
        guard !sessions.isEmpty else { return }
        var state = MailWatchState.load()
        for session in sessions {
            do {
                try await poll(session: session, state: &state)
            } catch {
                print("[z8l-mailwatch] \(session.email): \(error.localizedDescription)")
            }
        }
    }

    private static func poll(session: GoogleAccountSession, state: inout MailWatchState) async throws {
        let token = try await GoogleTokenRefresh.validAccessToken(for: session.email)
        let client = GmailAPIClient(accessToken: token)
        let email = session.email
        guard let start = state.historyByEmail[email], !start.isEmpty else {
            let profile = try await client.profile()
            if let historyID = profile.historyId, !historyID.isEmpty {
                state.setHistory(historyID, for: email)
            }
            return
        }
        let delta: (records: [GmailHistoryRecord], historyId: String)
        do {
            delta = try await client.history(startHistoryId: start)
        } catch let error as GmailAPIError where error.isNotFound {
            let profile = try await client.profile()
            if let historyID = profile.historyId, !historyID.isEmpty {
                state.setHistory(historyID, for: email)
            }
            return
        } catch let error as GmailAPIError {
            if case .http(400, let message) = error, message.lowercased().contains("history") {
                let profile = try await client.profile()
                if let historyID = profile.historyId, !historyID.isEmpty {
                    state.setHistory(historyID, for: email)
                }
                return
            }
            throw error
        }
        var posted = 0
        for record in delta.records {
            for wrapper in record.messagesAdded ?? [] {
                guard posted < 8 else { break }
                guard let ref = wrapper.message, let messageID = ref.id, !messageID.isEmpty else { continue }
                if shouldSkip(labels: ref.labelIds) { continue }
                if try await notifyIfIncoming(
                    client: client,
                    messageID: messageID,
                    selfEmail: email
                ) {
                    posted += 1
                }
            }
        }
        if !delta.historyId.isEmpty {
            state.setHistory(delta.historyId, for: email)
        }
    }

    private static func shouldSkip(labels: [String]?) -> Bool {
        let set = Set(labels ?? [])
        return set.contains("SENT")
            || set.contains("DRAFT")
            || set.contains("SPAM")
            || set.contains("TRASH")
    }

    private static func notifyIfIncoming(
        client: GmailAPIClient,
        messageID: String,
        selfEmail: String
    ) async throws -> Bool {
        let message = try await client.messageMetadata(id: messageID)
        if shouldSkip(labels: message.labelIds) { return false }
        let fromRaw = header("From", in: message) ?? ""
        let parsed = parseFrom(fromRaw)
        if parsed.email.lowercased() == selfEmail.lowercased() { return false }
        if MailWatchDefaults.isSenderMuted(parsed.email) { return false }
        let subject = header("Subject", in: message) ?? ""
        let snippet = (message.snippet ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let threadID = message.threadId ?? ""
        let content = UNMutableNotificationContent()
        content.title = parsed.name.isEmpty ? parsed.email : parsed.name
        content.subtitle = subject
        content.body = snippet.isEmpty ? "New message" : snippet
        content.sound = .default
        if !threadID.isEmpty {
            content.userInfo = [MailWatchLink.threadKey: threadID]
            content.threadIdentifier = threadID
        }
        let request = UNNotificationRequest(
            identifier: "watch.\(threadID).\(messageID)",
            content: content,
            trigger: nil
        )
        try await UNUserNotificationCenter.current().add(request)
        return true
    }

    private static func header(_ name: String, in message: GmailMessage) -> String? {
        message.payload?.headers?.first { $0.name.lowercased() == name.lowercased() }?.value
    }

    private static func parseFrom(_ raw: String) -> (name: String, email: String) {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if let start = trimmed.firstIndex(of: "<"), let end = trimmed.firstIndex(of: ">") {
            let email = String(trimmed[trimmed.index(after: start)..<end])
                .trimmingCharacters(in: .whitespacesAndNewlines)
            var name = String(trimmed[..<start]).trimmingCharacters(in: .whitespacesAndNewlines)
            if name.hasPrefix("\""), name.hasSuffix("\""), name.count >= 2 {
                name = String(name.dropFirst().dropLast())
            }
            return (name, email)
        }
        return ("", trimmed)
    }

    static func parentAppURL() -> URL {
        let executable = URL(fileURLWithPath: Bundle.main.executablePath ?? CommandLine.arguments[0])
        return executable.deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
    }
}

final class MailWatchNotificationDelegate: NSObject, UNUserNotificationCenterDelegate, @unchecked Sendable {
    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        let threadID = response.notification.request.content.userInfo[MailWatchLink.threadKey] as? String
        completionHandler()
        guard let threadID, !threadID.isEmpty else {
            openParentApp(nil)
            return
        }
        openParentApp(MailWatchLink.url(threadID: threadID))
    }

    private func openParentApp(_ url: URL?) {
        let app = MailWatchEngine.parentAppURL()
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/bin/open")
        if let url {
            process.arguments = ["-a", app.path, url.absoluteString]
        } else {
            process.arguments = ["-a", app.path]
        }
        try? process.run()
    }
}
