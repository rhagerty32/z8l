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
        let query = search.trimmingCharacters(in: .whitespacesAndNewlines)
        if !query.isEmpty {
            result = result.filter { conversation in
                MailSearch.matches(conversation, people: people, query: query)
            }
        }
        return result.sorted { $0.lastMessageAt > $1.lastMessageAt }
    }

    func conversation(id: Conversation.ID) -> Conversation? {
        allConversations.first { $0.id == id }
    }

    func conversation(gmailThreadID: String) -> Conversation? {
        let matches = allConversations.filter { $0.gmailThreadID == gmailThreadID }
        return matches.first { !$0.isFork } ?? matches.first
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
        if accounts.contains(where: { $0.email == account.email }) { return }
        for id in accounts.map(\.id) {
            removeAccount(id)
        }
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

    @discardableResult
    func send(
        conversationID: Conversation.ID,
        from accountEmail: String,
        body: String,
        recipients: [String],
        attachments: [Attachment],
        cc: [String] = [],
        bcc: [String] = []
    ) -> Message {
        let to = GmailOutgoing.uniquedEmails(recipients)
        let copied = GmailOutgoing.uniquedEmails(cc)
        let hidden = GmailOutgoing.uniquedEmails(bcc)
        let clip = QuoteClipper.clip(raw: body)
        let message = Message(
            id: UUID(),
            conversationID: conversationID,
            from: accountEmail,
            sentAt: Date(),
            body: clip.visible,
            recipientEmails: GmailOutgoing.uniquedEmails(to + copied + hidden),
            attachments: attachments,
            quotedBody: clip.quoted.isEmpty ? nil : clip.quoted,
            rawBody: body,
            htmlBody: clip.htmlBody.isEmpty ? nil : clip.htmlBody,
            htmlQuoted: clip.htmlQuoted.isEmpty ? nil : clip.htmlQuoted
        )
        messagesByConversation[conversationID, default: []].append(message)
        guard let index = allConversations.firstIndex(where: { $0.id == conversationID }) else { return message }
        var conversation = allConversations[index]
        conversation.lastMessageAt = message.sentAt
        conversation.unread = false
        var participants = Set(conversation.participantEmails)
        participants.insert(accountEmail)
        participants.formUnion(to)
        participants.formUnion(copied)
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
        attachments: [Attachment],
        cc: [String] = [],
        bcc: [String] = []
    ) -> Conversation {
        let recipients = GmailOutgoing.uniquedEmails(to)
        let copied = GmailOutgoing.uniquedEmails(cc)
        let hidden = GmailOutgoing.uniquedEmails(bcc)
        let id = UUID()
        let clip = QuoteClipper.clip(raw: body)
        let message = Message(
            id: UUID(),
            conversationID: id,
            from: accountID,
            sentAt: Date(),
            body: clip.visible,
            recipientEmails: GmailOutgoing.uniquedEmails(recipients + copied + hidden),
            attachments: attachments,
            quotedBody: clip.quoted.isEmpty ? nil : clip.quoted,
            rawBody: body,
            htmlBody: clip.htmlBody.isEmpty ? nil : clip.htmlBody,
            htmlQuoted: clip.htmlQuoted.isEmpty ? nil : clip.htmlQuoted
        )
        var participants = Set(recipients + copied)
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
        } else if allConversations[index].inboxTab == nil {
            allConversations[index].inboxTab = .primary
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
        if last.isBareForward {
            return "\(name): Forwarded the message"
        }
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
        ingest(conversations: conversations, messages: messages, people: extraPeople, reclip: true)
    }

    func ingest(
        conversations: [Conversation],
        messages: [UUID: [Message]],
        people extraPeople: [Person],
        reclip: Bool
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
            if var existing = byID[conversation.id] {
                let localTitle = existing.localTitle
                let pinnedAt = existing.pinnedAt
                let forkParentID = existing.forkParentID
                let forkMessageIDs = existing.forkMessageIDs
                let keepArchived = existing.mailbox == .archive && conversation.mailbox == .sent
                existing = conversation
                existing.localTitle = localTitle
                existing.pinnedAt = pinnedAt
                existing.forkParentID = forkParentID
                existing.forkMessageIDs = forkMessageIDs
                if keepArchived {
                    existing.mailbox = .archive
                    existing.inboxTab = nil
                }
                byID[conversation.id] = existing
            } else {
                byID[conversation.id] = conversation
            }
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
            messagesByConversation[id] = incoming.map { reclip ? reclipIfNeeded($0) : $0 }
        }
        redistributeForks()
        sortConversations()
    }

    func messageIdentity(_ message: Message) -> String {
        if let gmail = message.gmailMessageID, !gmail.isEmpty {
            return gmail
        }
        return message.id.uuidString
    }

    func knownMessageIDs() -> Set<String> {
        var ids = Set<String>()
        for messages in messagesByConversation.values {
            for message in messages {
                ids.insert(messageIdentity(message))
            }
        }
        return ids
    }

    func typeaheadPeople() -> [Person] {
        var result: [Person] = []
        var seen = Set<String>()
        for person in people.values {
            let key = person.email.lowercased()
            if seen.insert(key).inserted {
                result.append(person)
            }
        }
        for email in knownEmails() where seen.insert(email).inserted {
            result.append(person(for: email))
        }
        return result
    }

    func forkedConversations() -> [Conversation] {
        allConversations.filter(\.isFork)
    }

    func forks(of parentID: Conversation.ID) -> [Conversation] {
        allConversations.filter { $0.forkParentID == parentID }
    }

    @discardableResult
    func forkBranch(_ run: BranchRun, from parent: Conversation) -> Conversation? {
        let ids = run.messageIDs
        guard !ids.isEmpty, let first = run.entries.first?.message else { return nil }
        if let existing = allConversations.first(where: { fork in
            fork.forkParentID == parent.id && Set(fork.forkMessageIDs) == Set(ids)
        }) {
            return existing
        }
        var participants = Array(run.key.emails)
        if participants.isEmpty {
            participants = GmailOutgoing.uniquedEmails(
                run.entries.flatMap { [$0.message.from] + $0.message.recipientEmails }
            )
        }
        var fork = Conversation(
            id: UUID(),
            accountID: parent.accountID,
            mailbox: parent.mailbox,
            inboxTab: parent.inboxTab,
            subject: parent.subject,
            participantEmails: participants,
            lastMessageAt: run.entries.last?.message.sentAt ?? first.sentAt,
            unread: false,
            gmailThreadID: parent.gmailThreadID,
            localTitle: run.label,
            forkParentID: parent.id,
            forkMessageIDs: ids
        )
        allConversations.append(fork)
        redistributeForks()
        if let updated = conversation(id: fork.id) {
            fork = updated
        }
        sortConversations()
        return conversation(id: fork.id)
    }

    func unfork(_ id: Conversation.ID) -> Conversation.ID? {
        guard let fork = conversation(id: id), let parentID = fork.forkParentID else { return nil }
        let moving = messagesByConversation[id] ?? []
        var parentMessages = messagesByConversation[parentID] ?? []
        for var message in moving {
            message.conversationID = parentID
            parentMessages.append(message)
        }
        parentMessages.sort { $0.sentAt < $1.sentAt }
        messagesByConversation[parentID] = parentMessages
        messagesByConversation[id] = nil
        allConversations.removeAll { $0.id == id }
        if let last = parentMessages.last,
           let index = allConversations.firstIndex(where: { $0.id == parentID })
        {
            allConversations[index].lastMessageAt = last.sentAt
        }
        sortConversations()
        return parentID
    }

    func redistributeForks() {
        let forks = allConversations.filter(\.isFork)
        guard !forks.isEmpty else { return }
        for fork in forks {
            redistribute(fork: fork)
        }
    }

    private func redistribute(fork: Conversation) {
        guard let parentID = fork.forkParentID else { return }
        let audience = Set(fork.participantEmails.map { $0.lowercased() })
        var claimed = Set(fork.forkMessageIDs)
        claimed.formUnion((messagesByConversation[fork.id] ?? []).map(\.id))
        let parentMessages = messagesByConversation[parentID] ?? []
        for message in parentMessages where Timeline.messageFitsFork(message, audience: audience) {
            claimed.insert(message.id)
        }
        var byID: [Message.ID: Message] = [:]
        for message in parentMessages + (messagesByConversation[fork.id] ?? []) {
            byID[message.id] = message
        }
        var forkMessages: [Message] = []
        for id in claimed {
            guard var message = byID[id] else { continue }
            message.conversationID = fork.id
            forkMessages.append(message)
        }
        forkMessages.sort { $0.sentAt < $1.sentAt }
        let nextParent = parentMessages.filter { !claimed.contains($0.id) }.map { message -> Message in
            var copy = message
            copy.conversationID = parentID
            return copy
        }
        messagesByConversation[fork.id] = forkMessages
        messagesByConversation[parentID] = nextParent
        guard let forkIndex = allConversations.firstIndex(where: { $0.id == fork.id }) else { return }
        allConversations[forkIndex].forkMessageIDs = forkMessages.map(\.id)
        if let last = forkMessages.last {
            allConversations[forkIndex].lastMessageAt = last.sentAt
            allConversations[forkIndex].participantEmails = GmailOutgoing.uniquedEmails(
                forkMessages.flatMap { [$0.from] + $0.recipientEmails }
            )
        }
        if let last = nextParent.last,
           let parentIndex = allConversations.firstIndex(where: { $0.id == parentID })
        {
            allConversations[parentIndex].lastMessageAt = last.sentAt
        }
    }

    func renameConversation(_ id: Conversation.ID, localTitle: String?) {
        guard let index = allConversations.firstIndex(where: { $0.id == id }) else { return }
        let trimmed = localTitle?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        allConversations[index].localTitle = trimmed.isEmpty ? nil : trimmed
    }

    func setPinned(_ id: Conversation.ID, pinned: Bool) {
        guard let index = allConversations.firstIndex(where: { $0.id == id }) else { return }
        if pinned {
            if allConversations[index].pinnedAt == nil {
                allConversations[index].pinnedAt = Date()
            }
        } else {
            allConversations[index].pinnedAt = nil
        }
    }

    func setUserLabelIDs(_ id: Conversation.ID, labelIDs: [String]) {
        guard let index = allConversations.firstIndex(where: { $0.id == id }) else { return }
        allConversations[index].userLabelIDs = labelIDs
    }

    func pinnedConversations(accountID: Account.ID?) -> [Conversation] {
        let signedIn = Set(accounts.map(\.email))
        var result = allConversations.filter { $0.isPinned && signedIn.contains($0.accountID) }
        if let accountID {
            result = result.filter { $0.accountID == accountID }
        }
        return result.sorted { ($0.pinnedAt ?? .distantPast) < ($1.pinnedAt ?? .distantPast) }
    }

    func updatePerson(_ person: Person) {
        var copy = person
        copy.email = person.email.lowercased()
        if let existing = people[copy.email] {
            copy.photoURL = copy.photoURL ?? existing.photoURL
            copy.photoFetchedAt = copy.photoFetchedAt ?? existing.photoFetchedAt
        }
        people[copy.email] = copy
    }

    func materializeDisplay(in conversationID: Conversation.ID) {
        guard let messages = messagesByConversation[conversationID] else { return }
        var changed = false
        let next = messages.map { message -> Message in
            guard !message.isPartial, message.htmlBody == nil, let raw = message.rawBody, !raw.isEmpty else {
                return message
            }
            changed = true
            return processedDisplay(message)
        }
        if changed {
            messagesByConversation[conversationID] = next
        }
    }

    func reclipSender(_ email: String) {
        let key = email.lowercased()
        for (conversationID, messages) in messagesByConversation {
            messagesByConversation[conversationID] = messages.map { message in
                guard message.from.lowercased() == key else { return message }
                return processedDisplay(message)
            }
        }
    }

    private func processedDisplay(_ message: Message) -> Message {
        let key = message.from.lowercased()
        let clip = QuoteClipper.clip(raw: message.rawBody ?? message.body)
        let display = SignatureExtractor.applied(
            to: clip,
            senderName: people[key]?.name ?? "",
            senderEmail: key,
            knownSignature: people[key]?.signatureText ?? ""
        )
        var copy = message
        copy.body = display.body
        copy.quotedBody = display.quoted
        copy.htmlBody = display.htmlBody
        copy.htmlQuoted = display.htmlQuoted
        return copy
    }

    private func reclipIfNeeded(_ message: Message) -> Message {
        guard !message.isPartial, let raw = message.rawBody, !raw.isEmpty else { return message }
        let key = message.from.lowercased()
        let known = people[key]?.signatureText ?? ""
        guard !known.isEmpty else { return message }
        return processedDisplay(message)
    }

    func mergeDirectoryNames(_ names: [String: String]) {
        for (email, name) in names {
            let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmed.isEmpty else { continue }
            let key = email.lowercased()
            var person = person(for: key)
            if person.nameLocked { continue }
            person.email = key
            person.name = Person.richerName(person.name, trimmed, email: key)
            person.initials = Person.initials(from: person.name)
            people[key] = person
        }
    }

    func removeConversations(_ ids: [UUID]) {
        guard !ids.isEmpty else { return }
        var dropping = Set(ids)
        dropping.formUnion(allConversations.filter { fork in
            guard let parent = fork.forkParentID else { return false }
            return dropping.contains(parent)
        }.map(\.id))
        allConversations.removeAll { dropping.contains($0.id) }
        for id in dropping {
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
                guard conversation.accountID == accountID, !conversation.isFork else { return nil }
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
            people: snapshot.people,
            reclip: true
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

}
