import Foundation
import FoundationModels

enum ReplyDraftError: LocalizedError {
    case unavailable(String)
    case emptyThread
    case emptyResponse

    var errorDescription: String? {
        switch self {
        case .unavailable(let message):
            return message
        case .emptyThread:
            return "Open a thread with messages before drafting a reply."
        case .emptyResponse:
            return "Apple Intelligence returned an empty draft."
        }
    }
}

@Generable(description: "What kind of reply this thread needs next")
enum SuggestedReplyKind {
    case thanks
    case answer
    case confirm
    case followup
}

@Generable(description: "The next email the user should send")
struct SuggestedEmailReply {
    @Guide(description: "thanks = they just thanked you; answer = they asked a question; confirm = they asked you to do something; followup = anything else")
    var kind: SuggestedReplyKind

    @Guide(description: "One or two short sentences of the reply body. No greeting. No sign-off. No bullet list. No names, years, or places that are not in the thread.")
    var body: String

    @Guide(description: "A two-word close such as Thanks or Glad it helped. Not a name.")
    var signOff: String
}

enum ReplyDraftGenerator {
    static var isAvailable: Bool {
        SystemLanguageModel.default.isAvailable
    }

    static var availabilityHelp: String {
        switch SystemLanguageModel.default.availability {
        case .available:
            return "Draft a reply with Apple Intelligence"
        case .unavailable(.deviceNotEligible):
            return "Apple Intelligence isn’t available on this Mac."
        case .unavailable(.appleIntelligenceNotEnabled):
            return "Turn on Apple Intelligence in System Settings to draft replies."
        case .unavailable(.modelNotReady):
            return "Apple Intelligence is still downloading. Try again in a bit."
        @unknown default:
            return "Apple Intelligence isn’t available right now."
        }
    }

    static func replyHTML(
        subject: String,
        messages: [Message],
        people: [String: Person],
        selfEmails: Set<String>,
        notes: String
    ) async throws -> String {
        guard isAvailable else {
            throw ReplyDraftError.unavailable(availabilityHelp)
        }
        let selfKeys = Set(selfEmails.map { $0.lowercased() })
        guard let lastInbound = messages.last(where: { !selfKeys.contains($0.from.lowercased()) }) else {
            throw ReplyDraftError.emptyThread
        }
        let addressAs = people[lastInbound.from.lowercased()]?.givenName
            ?? Person.givenName(from: displayName(email: lastInbound.from, mine: false, people: people))
        let allowed = allowedNames(messages: messages, people: people, selfKeys: selfKeys)
        let lastBody = visibleBody(lastInbound, limit: 2_400)
        let thanks = isBriefThanks(lastBody)
        let thread = transcript(
            messages: messages,
            people: people,
            selfEmails: selfEmails
        )
        guard !thread.isEmpty else { throw ReplyDraftError.emptyThread }

        let noteText = QuoteClipper.htmlToText(notes)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        let session = LanguageModelSession(instructions: instructions)
        let prompt = """
        You are \(selfLabel(selfEmails: selfEmails, people: people)). Write the NEXT message in this email thread.

        Address the reply to \(addressAs) only. Greeting will be added by the app — do not include it.
        Allowed names (do not mention anyone else): \(allowed.joined(separator: ", ")).

        Last inbound message, from \(addressAs) <\(lastInbound.from)>:
        \(lastBody.isEmpty ? "(empty)" : lastBody)

        \(thanks ? "That message is a short thank-you. The next message should be a brief, warm acknowledgment (one or two sentences). Do not recap the whole thread. Do not make a list." : "Decide what the next message is: answer a question, confirm you'll do something, or continue the conversation. Match their length.")

        Subject: \(subject.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "(no subject)" : subject)

        Earlier thread for context (quotes stripped):
        \(thread)
        \(noteText.isEmpty ? "" : "\nUser notes to follow:\n\(clamp(noteText, 1_200))\n")
        """
        let response = try await session.respond(
            to: prompt,
            generating: SuggestedEmailReply.self,
            options: GenerationOptions(temperature: 0.3, maximumResponseTokens: 220)
        )
        let text = assemble(
            response.content,
            addressAs: addressAs,
            lastWasThanks: thanks
        )
        guard !text.isEmpty else { throw ReplyDraftError.emptyResponse }
        return MailComposeHTML.wrapReply(text)
    }

    private static let instructions = """
    You write the user's next email in an existing thread.
    The greeting is inserted by the app. Output only kind, body, and signOff.
    Body: prose sentences only. Never use a hyphen list, never dump names, years, teams, or places.
    Only mention people from the allowed-names list.
    If the latest inbound is a thank-you, kind is thanks and body is a short acknowledgment.
    If they asked a question, kind is answer and you answer it from the thread without inventing facts.
    Match their tone. Keep it short.
    """

    private static func assemble(
        _ reply: SuggestedEmailReply,
        addressAs: String,
        lastWasThanks: Bool
    ) -> String {
        var body = clean(reply.body)
        body = stripBulletDump(body)
        if lastWasThanks || reply.kind == .thanks {
            body = firstParagraph(body)
        }
        body = stripLeadingGreeting(body)
        var signOff = clean(reply.signOff)
            .split(whereSeparator: \.isNewline)
            .first
            .map(String.init) ?? ""
        signOff = signOff.replacingOccurrences(of: ",", with: "")
        if signOff.lowercased().contains("best") && signOff.lowercased().contains("thank") {
            signOff = "Thanks"
        }
        if signOff.count > 28 {
            signOff = lastWasThanks ? "Thanks" : String(signOff.prefix(28))
        }
        if !addressAs.isEmpty {
            body = "Hi \(addressAs),\n\n\(body)"
        }
        if !signOff.isEmpty, !body.lowercased().contains(signOff.lowercased()) {
            body += "\n\n\(signOff)"
        }
        return body.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private static func selfLabel(selfEmails: Set<String>, people: [String: Person]) -> String {
        if let email = selfEmails.first {
            let name = people[email.lowercased()]?.name
            if let name, !name.isEmpty { return name }
            return email
        }
        return "Me"
    }

    private static func allowedNames(
        messages: [Message],
        people: [String: Person],
        selfKeys: Set<String>
    ) -> [String] {
        var seen = Set<String>()
        var names: [String] = []
        func add(_ email: String) {
            let key = email.lowercased()
            if seen.contains(key) { return }
            seen.insert(key)
            names.append(displayName(email: email, mine: selfKeys.contains(key), people: people))
        }
        for message in messages {
            add(message.from)
            for recipient in message.recipientEmails { add(recipient) }
        }
        return names
    }

    private static func isBriefThanks(_ text: String) -> Bool {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard t.count < 220, !t.isEmpty else { return false }
        let folded = t.lowercased()
        let markers = ["thank", "thanks", "thx", "appreciate", "great update", "sounds good", "got it"]
        return markers.contains { folded.contains($0) }
    }

    private static func stripLeadingGreeting(_ text: String) -> String {
        var lines = text.split(omittingEmptySubsequences: false, whereSeparator: \.isNewline).map(String.init)
        guard let first = lines.first?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() else {
            return text
        }
        let isGreeting = first.hasPrefix("hi ") || first.hasPrefix("hey ") || first.hasPrefix("hello ")
            || first == "hi" || first == "hey" || first.hasPrefix("hi,")
        if isGreeting {
            lines.removeFirst()
            while lines.first?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == true {
                lines.removeFirst()
            }
        }
        return lines.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private static func firstParagraph(_ text: String) -> String {
        let parts = text.components(separatedBy: "\n\n").map {
            $0.trimmingCharacters(in: .whitespacesAndNewlines)
        }.filter { !$0.isEmpty }
        return parts.first ?? text
    }

    private static func stripBulletDump(_ text: String) -> String {
        let lines = text.split(omittingEmptySubsequences: false, whereSeparator: \.isNewline).map(String.init)
        let bullets = lines.filter {
            let t = $0.trimmingCharacters(in: .whitespaces)
            return t.hasPrefix("-") || t.hasPrefix("•") || t.range(of: #"^\d+\.\s"#, options: .regularExpression) != nil
        }
        guard bullets.count >= 2 else { return text }
        let kept = lines.filter { line in
            let t = line.trimmingCharacters(in: .whitespaces)
            return !t.hasPrefix("-") && !t.hasPrefix("•") && t.range(of: #"^\d+\.\s"#, options: .regularExpression) == nil
        }
        let joined = kept.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
        return joined.isEmpty ? text : joined
    }

    private static func transcript(
        messages: [Message],
        people: [String: Person],
        selfEmails: Set<String>
    ) -> String {
        let selfKeys = Set(selfEmails.map { $0.lowercased() })
        let count = messages.count
        guard count > 0 else { return "" }

        var blocks: [String] = []
        blocks.reserveCapacity(count)
        for (index, message) in messages.enumerated() {
            let fromEnd = count - 1 - index
            let cap: Int
            if fromEnd == 0 {
                cap = 2_400
            } else if fromEnd <= 2 {
                cap = 1_400
            } else if fromEnd <= 5 {
                cap = 700
            } else {
                cap = 320
            }
            let email = message.from
            let mine = selfKeys.contains(email.lowercased())
            let name = displayName(email: email, mine: mine, people: people)
            let body = visibleBody(message, limit: cap)
            guard !body.isEmpty else { continue }
            blocks.append("[\(index + 1)/\(count)] \(name): \(body)")
        }
        guard !blocks.isEmpty else { return "" }

        let budget = 8_800
        var remaining = budget
        var kept = Array(repeating: Optional<String>.none, count: blocks.count)
        for index in blocks.indices.reversed() {
            let full = blocks[index]
            if full.count + 2 <= remaining {
                kept[index] = full
                remaining -= full.count + 2
                continue
            }
            let room = remaining - 2
            guard room > 80 else { continue }
            kept[index] = clamp(full, room)
            remaining = 0
        }
        return kept.compactMap { $0 }.joined(separator: "\n\n")
    }

    private static func displayName(email: String, mine: Bool, people: [String: Person]) -> String {
        if mine { return "Me" }
        if let person = people[email.lowercased()], !person.name.isEmpty, !person.name.contains("@") {
            return person.name
        }
        return email
    }

    private static func visibleBody(_ message: Message, limit: Int) -> String {
        let source = message.htmlBody ?? message.body
        let clipped = QuoteClipper.clip(html: message.htmlBody ?? message.rawBody, plain: message.body)
        var text = clipped.visible
        if text.count < 8 {
            text = QuoteClipper.htmlToText(source)
        }
        return clamp(text.trimmingCharacters(in: .whitespacesAndNewlines), limit)
    }

    private static func clean(_ raw: String) -> String {
        var text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if text.hasPrefix("```") {
            let lines = text.split(omittingEmptySubsequences: false, whereSeparator: \.isNewline).map(String.init)
            var inner = Array(lines.dropFirst())
            if inner.last?.hasPrefix("```") == true {
                inner.removeLast()
            }
            text = inner.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
        }
        text = text.replacingOccurrences(of: #"\*\*(.+?)\*\*"#, with: "$1", options: .regularExpression)
        while text.contains("\n\n\n") {
            text = text.replacingOccurrences(of: "\n\n\n", with: "\n\n")
        }
        return text.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private static func clamp(_ value: String, _ limit: Int) -> String {
        if value.count <= limit { return value }
        return String(value.prefix(limit - 1)) + "…"
    }
}
