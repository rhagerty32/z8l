import Foundation

enum ThreadFindField: Equatable {
    case body
    case quoted
}

struct ThreadFindHit: Equatable {
    var messageID: Message.ID
    var field: ThreadFindField
    var range: NSRange
}

enum ThreadFind {
    static func hits(in messages: [Message], query: String) -> [ThreadFindHit] {
        let needle = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !needle.isEmpty else { return [] }
        var result: [ThreadFindHit] = []
        for message in messages {
            for range in ranges(of: needle, in: bodyText(message)) {
                result.append(ThreadFindHit(messageID: message.id, field: .body, range: range))
            }
            for range in ranges(of: needle, in: quotedText(message)) {
                result.append(ThreadFindHit(messageID: message.id, field: .quoted, range: range))
            }
        }
        return result
    }

    static func bodyText(_ message: Message) -> String {
        if message.hasHTMLBody, let html = message.htmlBody {
            return String(MailRichText.attributed(html: html, dark: false).characters)
        }
        return message.body
    }

    static func quotedText(_ message: Message) -> String {
        if let html = message.htmlQuoted, !html.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return String(MailRichText.attributed(html: html, dark: false).characters)
        }
        return message.quotedBody ?? ""
    }

    static func ranges(of query: String, in text: String) -> [NSRange] {
        let haystack = text as NSString
        let needle = query as NSString
        guard needle.length > 0, haystack.length > 0 else { return [] }
        var results: [NSRange] = []
        var location = 0
        while location < haystack.length {
            let remaining = NSRange(location: location, length: haystack.length - location)
            let found = haystack.range(of: query, options: [.caseInsensitive, .diacriticInsensitive], range: remaining)
            if found.location == NSNotFound { break }
            results.append(found)
            location = found.location + max(found.length, 1)
        }
        return results
    }
}
