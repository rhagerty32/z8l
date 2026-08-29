import Foundation

@MainActor
protocol MailStore: AnyObject {
    var accounts: [Account] { get }
    var people: [String: Person] { get }

    func conversations(in mailbox: Mailbox?, accountID: Account.ID?, tab: InboxTab?, search: String) -> [Conversation]
    func conversation(id: Conversation.ID) -> Conversation?
    func conversation(gmailThreadID: String) -> Conversation?
    func messages(in conversationID: Conversation.ID) -> [Message]
    func addAccount(_ account: Account)
    func removeAccount(_ id: Account.ID)
    func send(
        conversationID: Conversation.ID,
        from accountEmail: String,
        body: String,
        recipients: [String],
        attachments: [Attachment],
        cc: [String],
        bcc: [String]
    ) -> Message
    func createConversation(
        accountID: String,
        to: [String],
        subject: String,
        body: String,
        attachments: [Attachment],
        cc: [String],
        bcc: [String]
    ) -> Conversation
    func markRead(_ id: Conversation.ID)
    func markUnread(_ id: Conversation.ID)
    func moveConversation(_ id: Conversation.ID, to mailbox: Mailbox)
    func person(for email: String) -> Person
    func displayName(for email: String) -> String
    func isSelf(_ email: String) -> Bool
    func unreadCount(in mailbox: Mailbox, accountID: Account.ID?, tab: InboxTab?) -> Int
    func snippet(for conversation: Conversation) -> String
    func sendingAccount(for conversation: Conversation) -> Account?
    func ingest(
        conversations: [Conversation],
        messages: [UUID: [Message]],
        people extraPeople: [Person]
    )
    func removeConversations(_ ids: [UUID])
    func removeMessage(_ id: Message.ID)
    func gmailThreadIDs(for accountID: Account.ID) -> Set<String>
}

extension MailStore {
    func unreadCount(in mailbox: Mailbox) -> Int {
        unreadCount(in: mailbox, accountID: nil, tab: nil)
    }
}
