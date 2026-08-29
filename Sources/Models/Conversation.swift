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
    var localTitle: String? = nil
    var pinnedAt: Date? = nil
    var userLabelIDs: [String] = []
    var forkParentID: Conversation.ID? = nil
    var forkMessageIDs: [Message.ID] = []

    var isPinned: Bool { pinnedAt != nil }
    var isFork: Bool { forkParentID != nil }

    func title(people: [String: Person], selfEmails: Set<String>) -> String {
        if let local = localTitle?.trimmingCharacters(in: .whitespacesAndNewlines), !local.isEmpty {
            return local
        }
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
