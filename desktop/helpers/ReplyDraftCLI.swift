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

@main
struct ReplyDraftCLI {
    static func main() async {
        if CommandLine.arguments.contains("--status") {
            printStatus()
            return
        }
        do {
            try await generate()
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
