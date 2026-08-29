import Foundation

enum TeamAlignment {
    static let consumerDomains: Set<String> = [
        "gmail.com", "googlemail.com", "yahoo.com", "ymail.com", "aol.com",
        "hotmail.com", "outlook.com", "live.com", "msn.com", "icloud.com",
        "me.com", "mac.com", "proton.me", "protonmail.com", "pm.me",
        "gmx.com", "mail.com", "zoho.com", "fastmail.com", "hey.com",
    ]

    static func normalize(_ email: String) -> String {
        email.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    }

    static func domain(of email: String) -> String? {
        let parts = normalize(email).split(separator: "@", maxSplits: 1)
        guard parts.count == 2 else { return nil }
        let domain = String(parts[1])
        return domain.contains(".") ? domain : nil
    }

    static func isValidEmail(_ email: String) -> Bool {
        let value = normalize(email)
        guard let at = value.firstIndex(of: "@") else { return false }
        let local = value[..<at]
        return !local.isEmpty && domain(of: value) != nil
    }

    static func workDomains(fromAccountEmails emails: [String]) -> [String] {
        var seen = Set<String>()
        var result: [String] = []
        for email in emails {
            guard let domain = domain(of: email), !consumerDomains.contains(domain) else { continue }
            if seen.insert(domain).inserted {
                result.append(domain)
            }
        }
        return result.sorted()
    }

    /// You are always on the right. Teammates join you on the right only when
    /// the thread also includes someone who is not you and not on the team.
    static func isOutgoing(
        sender: String,
        participants: [String],
        selfEmails: Set<String>,
        teamEmails: Set<String>
    ) -> Bool {
        let from = normalize(sender)
        let selves = Set(selfEmails.map(normalize))
        if selves.contains(from) { return true }
        let team = Set(teamEmails.map(normalize))
        let room = Set(participants.map(normalize)).union([from])
        let hasOutsider = room.contains { email in
            !selves.contains(email) && !team.contains(email)
        }
        guard hasOutsider else { return false }
        return team.contains(from)
    }

    static func isTeamSender(
        _ sender: String,
        selfEmails: Set<String>,
        teamEmails: Set<String>
    ) -> Bool {
        let from = normalize(sender)
        let selves = Set(selfEmails.map(normalize))
        if selves.contains(from) { return true }
        return Set(teamEmails.map(normalize)).contains(from)
    }
}
