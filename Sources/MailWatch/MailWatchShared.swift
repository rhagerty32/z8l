import Foundation

struct MailWatchState: Codable {
    var historyByEmail: [String: String] = [:]

    static func load() -> MailWatchState {
        guard let data = try? Data(contentsOf: fileURL) else { return MailWatchState() }
        return (try? JSONDecoder().decode(MailWatchState.self, from: data)) ?? MailWatchState()
    }

    static func publish(historyByEmail: [String: String]) {
        var state = load()
        var changed = false
        for (email, historyID) in historyByEmail where !historyID.isEmpty {
            if state.historyByEmail[email] != historyID {
                state.historyByEmail[email] = historyID
                changed = true
            }
        }
        if changed { state.save() }
    }

    mutating func setHistory(_ historyID: String, for email: String) {
        historyByEmail[email] = historyID
        save()
    }

    private func save() {
        try? FileManager.default.createDirectory(at: Self.directoryURL, withIntermediateDirectories: true)
        guard let data = try? JSONEncoder().encode(self) else { return }
        try? data.write(to: Self.fileURL, options: .atomic)
    }

    private static var directoryURL: URL {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("z8l", isDirectory: true)
    }

    private static var fileURL: URL {
        directoryURL.appendingPathComponent("mailwatch.json")
    }
}

enum MailWatchDefaults {
    static func suite() -> UserDefaults {
        UserDefaults(suiteName: "app.z8l") ?? .standard
    }

    static var notificationsEnabled: Bool {
        let defaults = suite()
        return defaults.object(forKey: "z8l.desktopNotificationsEnabled") as? Bool ?? true
    }

    static func isSenderMuted(_ email: String) -> Bool {
        let key = email.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !key.isEmpty else { return false }
        let rules: [String]
        if let data = suite().data(forKey: "z8l.mutedSenders"),
           let decoded = try? JSONDecoder().decode([String].self, from: data)
        {
            rules = decoded
        } else {
            rules = []
        }
        return rules.contains { rule in
            if rule.hasPrefix("@") {
                return key.hasSuffix(rule)
            }
            return key == rule
        }
    }
}

enum MailWatchLink {
    static let scheme = "z8l"
    static let threadHost = "thread"
    static let opened = Notification.Name("z8l.openGmailThread")
    static let threadKey = "gmailThreadID"

    nonisolated(unsafe) static var pendingThreadID: String?

    static func url(threadID: String) -> URL {
        URL(string: "\(scheme)://\(threadHost)/\(threadID)")!
    }

    static func consume(_ url: URL) -> Bool {
        guard url.scheme?.lowercased() == scheme else { return false }
        let threadID = threadID(from: url)
        guard let threadID, !threadID.isEmpty else { return true }
        pendingThreadID = threadID
        NotificationCenter.default.post(
            name: opened,
            object: nil,
            userInfo: [threadKey: threadID]
        )
        return true
    }

    static func threadID(from url: URL) -> String? {
        if url.host?.lowercased() == threadHost {
            let path = url.path.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
            return path.isEmpty ? nil : path
        }
        if let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems,
           let value = items.first(where: { $0.name == "thread" })?.value
        {
            return value
        }
        return nil
    }
}
