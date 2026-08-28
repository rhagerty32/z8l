import Foundation

struct Conversation: Identifiable, Hashable, Sendable {
    var id: UUID
    var accountID: String
    var mailbox: Mailbox
    var inboxTab: InboxTab? = nil
    var subject: String
    var participantEmails: [String]
    var lastMessageAt: Date
    var unread: Bool
    var gmailThreadID: String? = nil

    func title(people: [String: Person], selfEmails: Set<String>) -> String {
        let trimmed = subject.trimmingCharacters(in: .whitespacesAndNewlines)
        if !trimmed.isEmpty {
            return trimmed
        }
        let others = participantEmails.filter { !selfEmails.contains($0) }
        if others.isEmpty {
            return "You"
        }
        return others.map { people[$0]?.name ?? $0 }.joined(separator: ", ")
    }
}
