import Foundation
import FoundationModels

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

@Generable(description: "A summary of an email thread or one long email")
struct EmailSummary {
    @Guide(description: "One short sentence for the reader, 25 words maximum. Latest thread state wins; never present someone else's task as the reader's. Lead with the reader's next step, or who they are waiting on, or the key outcome, with concrete numbers/names/dates. No category labels, no topic lists, no greeting, no bullets. No names, years, or places that are not in the email.")
    var summary: String
}

@main
struct ReplyDraftCLI {
    static func main() async {
        if CommandLine.arguments.contains("--status") {
            printStatus()
            return
        }
        do {
            if CommandLine.arguments.contains("--summarize") {
                try await summarize()
            } else {
                try await generate()
            }
        } catch let error as CLIError {
            FileHandle.standardError.write(Data("\(error.localizedDescription)\n".utf8))
            // Exit 2 means the on-device model is unavailable, so the app can
            // show a typed unavailable state instead of a generic failure.
            if case .unavailable = error { exit(2) }
            exit(1)
        } catch {
            FileHandle.standardError.write(Data("\(error.localizedDescription)\n".utf8))
            exit(1)
        }
    }

    static func printStatus() {
        let available = SystemLanguageModel.default.isAvailable
        let help: String
        switch SystemLanguageModel.default.availability {
        case .available:
            help = "Draft a reply with Apple Intelligence"
        case .unavailable(.deviceNotEligible):
            help = "Apple Intelligence isn’t available on this Mac."
        case .unavailable(.appleIntelligenceNotEnabled):
            help = "Turn on Apple Intelligence in System Settings to draft replies."
        case .unavailable(.modelNotReady):
            help = "Apple Intelligence is still downloading. Try again in a bit."
        @unknown default:
            help = "Apple Intelligence isn’t available right now."
        }
        let payload: [String: Any] = ["available": available, "help": help]
        guard let data = try? JSONSerialization.data(withJSONObject: payload),
              let text = String(data: data, encoding: .utf8)
        else {
            print("{\"available\":false,\"help\":\"Apple Intelligence isn’t available right now.\"}")
            return
        }
        print(text)
    }

    static func generate() async throws {
        guard SystemLanguageModel.default.isAvailable else {
            throw CLIError.unavailable
        }
        let raw = String(data: FileHandle.standardInput.readDataToEndOfFile(), encoding: .utf8) ?? ""
        let prompt = extractPrompt(raw)
        guard !prompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            throw CLIError.emptyPrompt
        }
        let instructions = """
        You write the user's next email in an existing thread.
        The greeting is inserted by the app. Output only kind, body, and signOff.
        Body: prose sentences only. Never use a hyphen list, never dump names, years, teams, or places.
        Only mention people from the allowed-names list.
        If the latest inbound is a thank-you, kind is thanks and body is a short acknowledgment.
        If they asked a question, kind is answer and you answer it from the thread without inventing facts.
        Match their tone. Keep it short.
        """
        let session = LanguageModelSession(instructions: instructions)
        let response = try await session.respond(
            to: prompt,
            generating: SuggestedEmailReply.self,
            options: GenerationOptions(temperature: 0.3, maximumResponseTokens: 220)
        )
        let kind: String
        switch response.content.kind {
        case .thanks: kind = "thanks"
        case .answer: kind = "answer"
        case .confirm: kind = "confirm"
        case .followup: kind = "followup"
        }
        let payload: [String: String] = [
            "kind": kind,
            "body": response.content.body,
            "signOff": response.content.signOff,
        ]
        let data = try JSONSerialization.data(withJSONObject: payload)
        FileHandle.standardOutput.write(data)
        FileHandle.standardOutput.write(Data("\n".utf8))
    }

    static func summarize() async throws {
        guard SystemLanguageModel.default.isAvailable else {
            throw CLIError.unavailable
        }
        let raw = String(data: FileHandle.standardInput.readDataToEndOfFile(), encoding: .utf8) ?? ""
        let prompt = extractPrompt(raw)
        guard !prompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            throw CLIError.emptyPrompt
        }
        let instructions = """
        You summarize email for the reader (labeled Me in threads). Output only the summary.
        One short sentence, 25 words maximum, ideally fewer. Read the whole thread; the latest state wins. Do not echo the last message, and never present someone else's task as the reader's.
        Lead with the reader's next step if they have one. If they are blocked on someone else, say who and what they are waiting on. If it is done, give the key outcome. Include concrete specifics (numbers, names, dates); no generic filler.
        Style examples only, do not copy their facts: "Add install costs to the 17+4 camera quote; Michael is confirming garage lane counts." "Waiting on Dana's signed MSA before you can send the invoice." "Venue booked for June 12; nothing needed from you."
        No category labels, no lists of topics, no bullets, no greeting. Cut every word that does not help the reader act.
        Never invent facts, names, dates, or amounts that are not in the email.
        """
        let session = LanguageModelSession(instructions: instructions)
        let response = try await session.respond(
            to: prompt,
            generating: EmailSummary.self,
            options: GenerationOptions(temperature: 0.2, maximumResponseTokens: 80)
        )
        let payload: [String: Any] = [
            "summary": response.content.summary,
        ]
        let data = try JSONSerialization.data(withJSONObject: payload)
        FileHandle.standardOutput.write(data)
        FileHandle.standardOutput.write(Data("\n".utf8))
    }

    static func extractPrompt(_ raw: String) -> String {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let data = trimmed.data(using: .utf8),
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let prompt = object["prompt"] as? String
        else {
            return trimmed
        }
        return prompt
    }
}

enum CLIError: LocalizedError {
    case unavailable
    case emptyPrompt

    var errorDescription: String? {
        switch self {
        case .unavailable:
            return "Apple Intelligence isn’t available right now."
        case .emptyPrompt:
            return "Open a thread with messages before drafting a reply."
        }
    }
}
