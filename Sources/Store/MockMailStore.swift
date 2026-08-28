import Foundation

@Observable
@MainActor
final class MockMailStore: MailStore {
    private(set) var accounts: [Account] = []
    private(set) var people: [String: Person] = Fixtures.people
    private var allConversations: [Conversation] = []
    private var messagesByConversation: [UUID: [Message]] = [:]

    func conversations(in mailbox: Mailbox?, accountID: Account.ID?, tab: InboxTab?, search: String) -> [Conversation] {
        let signedIn = Set(accounts.map(\.email))
        var result = allConversations.filter { signedIn.contains($0.accountID) }
        if let mailbox {
            result = result.filter { $0.mailbox == mailbox }
        }
        if let accountID {
            result = result.filter { $0.accountID == accountID }
        }
        if let tab {
            result = result.filter { $0.inboxTab == tab }
        }
        let query = search.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if !query.isEmpty {
            result = result.filter { conversation in
                matches(conversation, query: query, selfEmails: signedIn)
            }
        }
        return result.sorted { $0.lastMessageAt > $1.lastMessageAt }
    }

    func conversation(id: Conversation.ID) -> Conversation? {
        allConversations.first { $0.id == id }
    }

    func knownEmails() -> Set<String> {
        var emails = Set(people.keys.map { $0.lowercased() })
        emails.formUnion(accounts.map { $0.email.lowercased() })
        for conversation in allConversations {
            emails.formUnion(conversation.participantEmails.map { $0.lowercased() })
        }
        return emails
    }

    func messages(in conversationID: Conversation.ID) -> [Message] {
        (messagesByConversation[conversationID] ?? []).sorted { $0.sentAt < $1.sentAt }
    }

    func addAccount(_ account: Account) {
        guard !accounts.contains(where: { $0.email == account.email }) else { return }
        accounts.append(account)
        let key = account.email.lowercased()
        if people[key] == nil {
            var person = account.asPerson
            person.email = key
            people[key] = person
        }
        let isSample = Fixtures.pickerAccounts.contains { $0.email == account.email }
        if isSample {
            let seed = Fixtures.seed(for: account)
            allConversations.append(contentsOf: seed.conversations)
            for (id, messages) in seed.messages {
                messagesByConversation[id] = messages
            }
        }
        sortConversations()
    }

    func removeAccount(_ id: Account.ID) {
        accounts.removeAll { $0.email == id }
        allConversations.removeAll { $0.accountID == id }
        messagesByConversation = messagesByConversation.filter { key, _ in
            allConversations.contains { $0.id == key }
        }
    }

    func availableAccountsToAdd() -> [Account] {
        let added = Set(accounts.map(\.email))
        return Fixtures.pickerAccounts.filter { !added.contains($0.email) }
    }

    @discardableResult
    func send(
        conversationID: Conversation.ID,
        from accountEmail: String,
        body: String,
        recipients: [String],
        attachments: [Attachment]
    ) -> Message {
        let message = Message(
            id: UUID(),
            conversationID: conversationID,
            from: accountEmail,
            sentAt: Date(),
            body: body,
            recipientEmails: recipients,
            attachments: attachments
        )
        messagesByConversation[conversationID, default: []].append(message)
        guard let index = allConversations.firstIndex(where: { $0.id == conversationID }) else { return message }
        var conversation = allConversations[index]
        conversation.lastMessageAt = message.sentAt
        conversation.unread = false
        var participants = Set(conversation.participantEmails)
        participants.insert(accountEmail)
        participants.formUnion(recipients)
        conversation.participantEmails = Array(participants)
        allConversations[index] = conversation
        sortConversations()
        return message
    }

    func createConversation(
        accountID: String,
        to: [String],
        subject: String,
        body: String,
        attachments: [Attachment]
    ) -> Conversation {
        let id = UUID()
        let message = Message(
            id: UUID(),
            conversationID: id,
            from: accountID,
            sentAt: Date(),
            body: body,
            recipientEmails: to,
            attachments: attachments
        )
        var participants = Set(to)
        participants.insert(accountID)
        let conversation = Conversation(
            id: id,
            accountID: accountID,
            mailbox: .inbox,
            inboxTab: .primary,
            subject: subject,
            participantEmails: Array(participants),
            lastMessageAt: message.sentAt,
            unread: false
        )
        allConversations.append(conversation)
        messagesByConversation[id] = [message]
        sortConversations()
        return conversation
    }

    func markRead(_ id: Conversation.ID) {
        guard let index = allConversations.firstIndex(where: { $0.id == id }) else { return }
        allConversations[index].unread = false
    }

    func markUnread(_ id: Conversation.ID) {
        guard let index = allConversations.firstIndex(where: { $0.id == id }) else { return }
        allConversations[index].unread = true
    }

    func moveConversation(_ id: Conversation.ID, to mailbox: Mailbox) {
        guard let index = allConversations.firstIndex(where: { $0.id == id }) else { return }
        allConversations[index].mailbox = mailbox
        if mailbox != .inbox {
            allConversations[index].inboxTab = nil
        }
        sortConversations()
    }

    func person(for email: String) -> Person {
        let key = email.lowercased()
        if let person = people[key] {
            return person
        }
        if let account = accounts.first(where: { $0.email.lowercased() == key }) {
            return account.asPerson
        }
        return Person.unknown(key)
    }

    func displayName(for email: String) -> String {
        if isSelf(email) {
            return "You"
        }
        return person(for: email).name
    }

    func isSelf(_ email: String) -> Bool {
        let key = email.lowercased()
        return accounts.contains { $0.email.lowercased() == key }
    }

    func unreadCount(in mailbox: Mailbox, accountID: Account.ID? = nil, tab: InboxTab? = nil) -> Int {
        conversations(in: mailbox, accountID: accountID, tab: tab, search: "").filter(\.unread).count
    }

    func snippet(for conversation: Conversation) -> String {
        guard let last = messages(in: conversation.id).last else { return "" }
        let name = displayName(for: last.from)
        let body = last.body.replacingOccurrences(of: "\n", with: " ")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        if body.isEmpty, let attachment = last.visibleAttachments.first ?? last.attachments.first {
            return "\(name): \(attachment.filename)"
        }
        return "\(name): \(body)"
    }

    func sendingAccount(for conversation: Conversation) -> Account? {
        accounts.first { $0.email == conversation.accountID } ?? accounts.first
    }

    func ingest(
        conversations: [Conversation],
        messages: [UUID: [Message]],
        people extraPeople: [Person]
    ) {
        for person in extraPeople {
            let key = person.email.lowercased()
            var merged = person
            merged.email = key
            if let existing = people[key] {
                merged = existing.merging(merged)
                if merged.photoURL == nil {
                    merged.photoURL = existing.photoURL
                    merged.photoFetchedAt = existing.photoFetchedAt
                }
            }
            people[key] = merged
        }
        var byID = Dictionary(uniqueKeysWithValues: allConversations.map { ($0.id, $0) })
        for conversation in conversations {
            byID[conversation.id] = conversation
        }
        allConversations = Array(byID.values)
        for (id, incoming) in messages {
            let incomingPartial = !incoming.isEmpty && incoming.allSatisfy(\.isPartial)
            if incomingPartial,
               let existing = messagesByConversation[id],
               existing.contains(where: { !$0.isPartial })
            {
                continue
            }
            messagesByConversation[id] = incoming
        }
        sortConversations()
    }

    func removeConversations(_ ids: [UUID]) {
        guard !ids.isEmpty else { return }
        let dropping = Set(ids)
        allConversations.removeAll { dropping.contains($0.id) }
        for id in ids {
            messagesByConversation.removeValue(forKey: id)
        }
    }

    func removeMessage(_ id: Message.ID) {
        for (conversationID, messages) in messagesByConversation {
            guard let index = messages.firstIndex(where: { $0.id == id }) else { continue }
            var next = messages
            next.remove(at: index)
            messagesByConversation[conversationID] = next
            if let last = next.last,
               let conversationIndex = allConversations.firstIndex(where: { $0.id == conversationID }) {
                allConversations[conversationIndex].lastMessageAt = last.sentAt
            }
            sortConversations()
            return
        }
    }

    func gmailThreadIDs(for accountID: Account.ID) -> Set<String> {
        Set(
            allConversations.compactMap { conversation in
                guard conversation.accountID == accountID else { return nil }
                return conversation.gmailThreadID
            }
        )
    }

    func applySnapshot(_ snapshot: MailSnapshot) {
        for account in snapshot.accounts {
            if !accounts.contains(where: { $0.email == account.email }) {
                accounts.append(account)
            }
            let key = account.email.lowercased()
            if people[key] == nil {
                var person = account.asPerson
                person.email = key
                people[key] = person
            }
        }
        ingest(
            conversations: snapshot.conversations,
            messages: snapshot.messagesByConversation,
            people: snapshot.people
        )
        hydratePhotos(ProfilePhotoSync.hydrate())
    }

    func hydratePhotos(_ photos: [CachedPhoto]) {
        for photo in photos {
            let key = photo.email.lowercased()
            var person = person(for: key)
            person.photoURL = photo.fileURL
            person.photoFetchedAt = photo.fetchedAt
            people[key] = person
        }
    }

    private func sortConversations() {
        allConversations.sort { $0.lastMessageAt > $1.lastMessageAt }
    }

    private func matches(_ conversation: Conversation, query: String, selfEmails: Set<String>) -> Bool {
        let title = conversation.title(people: people, selfEmails: selfEmails).lowercased()
        if title.contains(query) { return true }
        if snippet(for: conversation).lowercased().contains(query) { return true }
        if conversation.subject.lowercased().contains(query) { return true }
        for email in conversation.participantEmails {
            if email.lowercased().contains(query) { return true }
            if person(for: email).name.lowercased().contains(query) { return true }
        }
        for message in messages(in: conversation.id) {
            if message.body.lowercased().contains(query) { return true }
            if (message.quotedBody ?? "").lowercased().contains(query) { return true }
            if (message.rawBody ?? "").lowercased().contains(query) { return true }
            if message.attachments.contains(where: { $0.filename.lowercased().contains(query) }) {
                return true
            }
        }
        return false
    }
}
