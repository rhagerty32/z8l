import Foundation

enum MailSearch {
    static func normalized(_ text: String) -> String {
        text.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    static func isStructured(_ text: String) -> Bool {
        text.range(
            of: #"(?i)\b(?:from|to|cc|bcc|subject|in|label|has|is|filename|after|before|newer_than|older_than):"#,
            options: .regularExpression
        ) != nil
    }

    /// Gmail `q` that searches From and Subject. Structured queries pass through.
    static func gmailQuery(from text: String) -> String {
        let trimmed = normalized(text)
        if isStructured(trimmed) { return trimmed }
        let escaped = trimmed
            .replacingOccurrences(of: "\\", with: "\\\\")
            .replacingOccurrences(of: "\"", with: "\\\"")
        return "{from:\"\(escaped)\" subject:\"\(escaped)\"}"
    }

    static func matches(
        _ conversation: Conversation,
        people: [String: Person],
        query: String
    ) -> Bool {
        let tokens = tokens(in: localQuery(from: query))
        guard !tokens.isEmpty else { return true }
        let haystack = haystack(for: conversation, people: people)
        return tokens.allSatisfy { haystack.contains($0) }
    }

    private static func localQuery(from text: String) -> String {
        let trimmed = normalized(text)
        guard isStructured(trimmed) else { return trimmed }
        var value = trimmed.replacingOccurrences(
            of: #"(?i)\b(?:from|to|cc|bcc|subject|in|label|has|is|filename|after|before|newer_than|older_than):"#,
            with: " ",
            options: .regularExpression
        )
        value = value.replacingOccurrences(of: "\"", with: " ")
        return value
    }

    private static func tokens(in query: String) -> [String] {
        query.lowercased().split { $0.isWhitespace }.map(String.init).filter { !$0.isEmpty }
    }

    private static func haystack(for conversation: Conversation, people: [String: Person]) -> String {
        var parts: [String] = [conversation.subject]
        if let localTitle = conversation.localTitle {
            parts.append(localTitle)
        }
        for email in conversation.participantEmails {
            let key = email.lowercased()
            parts.append(key)
            if let name = people[key]?.name {
                parts.append(name)
            }
        }
        return parts.joined(separator: " ").lowercased()
    }
}
