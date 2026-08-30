import Foundation

struct SyncedMail: Sendable {
    var conversations: [Conversation]
    var messages: [UUID: [Message]]
    var people: [Person]
    var historyID: String?
    var pageCursors: [String: String] = [:]
}

struct SyncedDelta: Sendable {
    var conversations: [Conversation]
    var messages: [UUID: [Message]]
    var people: [Person]
    var removedConversationIDs: [UUID]
    var historyID: String
}

enum GmailSyncError: Error {
    case historyExpired
}

enum GmailSync {
    static let inboxLimit = 50
    static let sentLimit = 25
    static let draftsLimit = 10
    static let trashLimit = 10
    static let spamLimit = 25
    static let pageSize = 40

    static func gmailQuery(mailbox: Mailbox, tab: InboxTab?, includeSentInInbox: Bool = false) -> String {
        if let tab {
            switch tab {
            case .primary:
                if includeSentInInbox {
                    return "(in:inbox category:primary) OR (in:sent -in:inbox -in:drafts -in:spam -in:trash)"
                }
                return "in:inbox category:primary"
            case .social: return "in:inbox category:social"
            case .promotions: return "in:inbox category:promotions"
            case .updates: return "in:inbox category:updates"
            case .forums: return "in:inbox category:forums"
            case .spam: return "in:spam"
            }
        }
        switch mailbox {
        case .inbox: return "in:inbox"
        case .sent: return "in:sent"
        case .drafts: return "in:drafts"
        case .trash: return "in:trash"
        case .spam: return "in:spam"
        case .archive: return "in:all -in:inbox -in:spam -in:trash -in:drafts"
        }
    }

    static func unreadQuery(includeSent: Bool) -> String {
        if includeSent {
            return "is:unread -in:drafts -in:spam -in:trash"
        }
        return "in:inbox is:unread"
    }

    static func listPage(
        accessToken: String,
        query: String,
        pageToken: String?,
        maxResults: Int = pageSize
    ) async throws -> GmailThreadPage {
        let client = GmailAPIClient(accessToken: accessToken)
        return try await client.threadPage(query: query, maxResults: maxResults, pageToken: pageToken)
    }

    static func hydrate(
        email: String,
        accessToken: String,
        threadIDs: [String],
        detail: GmailThreadDetail = .metadata
    ) async throws -> SyncedMail {
        guard !threadIDs.isEmpty else {
            return SyncedMail(conversations: [], messages: [:], people: [])
        }
        let client = GmailAPIClient(accessToken: accessToken)
        let threads = try await fetchThreads(client: client, ids: threadIDs, detail: detail)
        let mapped = mapThreads(threads, accountEmail: email, isPartial: detail == .metadata)
        return SyncedMail(
            conversations: mapped.conversations,
            messages: mapped.messages,
            people: mapped.people
        )
    }

    static func pull(
        email: String,
        accessToken: String,
        progress: @escaping @Sendable (Double, String) async -> Void,
        onInbox: (@Sendable (SyncedMail) async -> Void)? = nil
    ) async throws -> SyncedMail {
        let client = GmailAPIClient(accessToken: accessToken)
        await progress(0.04, "Connecting to Gmail…")

        async let profileTask = client.profile()
        async let inboxPageTask = client.threadPage(labelIds: ["INBOX"], maxResults: inboxLimit)
        async let sentPageTask = client.threadPage(labelIds: ["SENT"], maxResults: sentLimit)
        async let draftsPageTask = client.threadPage(labelIds: ["DRAFT"], maxResults: draftsLimit)
        async let trashPageTask = client.threadPage(labelIds: ["TRASH"], maxResults: trashLimit)
        async let spamPageTask = client.threadPage(labelIds: ["SPAM"], maxResults: spamLimit)

        var orderedIDs: [String] = []
        var seen = Set<String>()
        var pageCursors: [String: String] = [:]
        func append(_ page: GmailThreadPage, key: String) {
            for id in page.ids where seen.insert(id).inserted {
                orderedIDs.append(id)
            }
            pageCursors[key] = page.nextPageToken ?? ""
        }

        await progress(0.08, "Listing inbox…")
        let inboxPage = try await inboxPageTask
        append(inboxPage, key: "box:inbox")
        let inboxIDs = inboxPage.ids
        var inboxThreads: [GmailThread] = []
        if !inboxIDs.isEmpty {
            await progress(0.12, "Loading inbox…")
            let inboxCount = inboxIDs.count
            inboxThreads = try await fetchThreads(
                client: client,
                ids: inboxIDs,
                detail: .metadata
            ) { done in
                let fraction = 0.12 + 0.38 * (Double(done) / Double(max(inboxCount, 1)))
                await progress(fraction, "Loading inbox \(done) of \(inboxCount)…")
            }
            if let onInbox {
                let mapped = mapThreads(inboxThreads, accountEmail: email, isPartial: true)
                await onInbox(
                    SyncedMail(
                        conversations: mapped.conversations,
                        messages: mapped.messages,
                        people: mapped.people
                    )
                )
            }
        }

        append(try await sentPageTask, key: "box:sent")
        append(try await draftsPageTask, key: "box:drafts")
        append(try await trashPageTask, key: "box:trash")
        append(try await spamPageTask, key: "box:spam")

        let inboxSet = Set(inboxIDs)
        let restIDs = orderedIDs.filter { !inboxSet.contains($0) }
        var restThreads: [GmailThread] = []
        if !restIDs.isEmpty {
            await progress(0.52, "Fetching \(restIDs.count) more threads…")
            let restCount = restIDs.count
            restThreads = try await fetchThreads(
                client: client,
                ids: restIDs,
                detail: .metadata
            ) { done in
                let fraction = 0.52 + 0.44 * (Double(done) / Double(max(restCount, 1)))
                await progress(fraction, "Fetching \(done) of \(restCount)…")
            }
        }

        let mapped = mapThreads(
            inboxThreads + restThreads,
            accountEmail: email,
            isPartial: true
        )
        let profile = try await profileTask
        await progress(0.97, "Saving…")
        return SyncedMail(
            conversations: mapped.conversations,
            messages: mapped.messages,
            people: mapped.people,
            historyID: profile.historyId,
            pageCursors: pageCursors
        )
    }

    static func pullChanges(
        email: String,
        accessToken: String,
        startHistoryId: String
    ) async throws -> SyncedDelta {
        let client = GmailAPIClient(accessToken: accessToken)
        let records: [GmailHistoryRecord]
        let historyID: String
        do {
            (records, historyID) = try await client.history(startHistoryId: startHistoryId)
        } catch let error as GmailAPIError where error.isNotFound {
            throw GmailSyncError.historyExpired
        } catch let error as GmailAPIError {
            if case .http(400, let message) = error, message.lowercased().contains("history") {
                throw GmailSyncError.historyExpired
            }
            throw error
        }

        var orderedIDs: [String] = []
        var seen = Set<String>()
        for record in records {
            for id in record.threadIDs where seen.insert(id).inserted {
                orderedIDs.append(id)
            }
        }

        guard !orderedIDs.isEmpty else {
            return SyncedDelta(
                conversations: [],
                messages: [:],
                people: [],
                removedConversationIDs: [],
                historyID: historyID
            )
        }

        var found: [GmailThread] = []
        var missing: [String] = []
        try await withThrowingTaskGroup(of: (String, GmailThread?).self) { group in
            var next = 0
            func enqueue() {
                guard next < orderedIDs.count else { return }
                let id = orderedIDs[next]
                next += 1
                group.addTask {
                    (id, try await client.threadIfExists(id: id))
                }
            }
            for _ in 0..<min(5, orderedIDs.count) {
                enqueue()
            }
            for try await (id, thread) in group {
                if let thread {
                    found.append(thread)
                } else {
                    missing.append(id)
                }
                enqueue()
            }
        }

        let mapped = mapThreads(found, accountEmail: email, isPartial: false)
        var removed = missing.map { StableID.uuid("thread", email, $0) }
        removed.append(contentsOf: mapped.droppedConversationIDs)
        removed = Array(Set(removed))
        return SyncedDelta(
            conversations: mapped.conversations,
            messages: mapped.messages,
            people: mapped.people,
            removedConversationIDs: removed,
            historyID: historyID
        )
    }

    static func peekNewThreads(
        email: String,
        accessToken: String,
        knownThreadIDs: Set<String>
    ) async throws -> SyncedMail {
        let client = GmailAPIClient(accessToken: accessToken)
        var orderedIDs: [String] = []
        var seen = Set<String>()
        func take(_ page: GmailThreadPage) {
            for id in page.ids where seen.insert(id).inserted {
                orderedIDs.append(id)
            }
        }
        take(try await client.threadPage(labelIds: ["INBOX"], maxResults: 20))
        take(try await client.threadPage(labelIds: ["SENT"], maxResults: 8))
        let fresh = orderedIDs.filter { !knownThreadIDs.contains($0) }
        guard !fresh.isEmpty else {
            return SyncedMail(conversations: [], messages: [:], people: [])
        }
        return try await hydrate(email: email, accessToken: accessToken, threadIDs: fresh)
    }

    private static func fetchThreads(
        client: GmailAPIClient,
        ids: [String],
        detail: GmailThreadDetail,
        progress: (@Sendable (Int) async -> Void)? = nil
    ) async throws -> [GmailThread] {
        var threads: [GmailThread] = []
        threads.reserveCapacity(ids.count)
        try await withThrowingTaskGroup(of: GmailThread.self) { group in
            var next = 0
            func enqueue() {
                guard next < ids.count else { return }
                let id = ids[next]
                next += 1
                group.addTask {
                    try await client.thread(id: id, detail: detail)
                }
            }
            for _ in 0..<min(detail.parallelism, ids.count) {
                enqueue()
            }
            for try await thread in group {
                threads.append(thread)
                if let progress {
                    await progress(threads.count)
                }
                enqueue()
            }
        }
        return threads
    }

    private static func mapThreads(
        _ threads: [GmailThread],
        accountEmail: String,
        isPartial: Bool
    ) -> (
        conversations: [Conversation],
        messages: [UUID: [Message]],
        people: [Person],
        droppedConversationIDs: [UUID]
    ) {
        var conversations: [Conversation] = []
        var messages: [UUID: [Message]] = [:]
        var peopleByEmail: [String: Person] = [:]
        var dropped: [UUID] = []
        for thread in threads {
            switch mapThread(
                thread,
                accountEmail: accountEmail,
                people: &peopleByEmail,
                isPartial: isPartial
            ) {
            case .some(let mapped):
                conversations.append(mapped.conversation)
                messages[mapped.conversation.id] = mapped.messages
            case .none:
                dropped.append(StableID.uuid("thread", accountEmail, thread.id))
            }
        }
        return (conversations, messages, Array(peopleByEmail.values), dropped)
    }

    private static func mapThread(
        _ thread: GmailThread,
        accountEmail: String,
        people: inout [String: Person],
        isPartial: Bool
    ) -> (conversation: Conversation, messages: [Message])? {
        let gmailMessages = (thread.messages ?? []).sorted { lhs, rhs in
            (Double(lhs.internalDate ?? "0") ?? 0) < (Double(rhs.internalDate ?? "0") ?? 0)
        }
        guard !gmailMessages.isEmpty else { return nil }
        let conversationID = StableID.uuid("thread", accountEmail, thread.id)
        var mapped: [Message] = []
        var participants = Set<String>()
        participants.insert(accountEmail.lowercased())
        var subject = ""
        var unread = false
        var allLabels = Set<String>()

        for gmail in gmailMessages {
            let headers = Dictionary(
                (gmail.payload?.headers ?? []).map { ($0.name.lowercased(), $0.value) },
                uniquingKeysWith: { _, last in last }
            )
            if subject.isEmpty {
                subject = headers["subject"] ?? ""
            }
            let from = MailAddressParser.parseMailbox(headers["from"] ?? "")
            let to = MailAddressParser.parseList(headers["to"] ?? "")
            let cc = MailAddressParser.parseList(headers["cc"] ?? "")
            let fromEmail = from?.email ?? accountEmail.lowercased()
            remember(from, people: &people)
            for mailboxAddr in to + cc {
                remember(mailboxAddr, people: &people)
            }
            let recipients = (to + cc).map(\.email)
            participants.insert(fromEmail)
            participants.formUnion(recipients)
            let labels = Set(gmail.labelIds ?? [])
            allLabels.formUnion(labels)
            if labels.contains("UNREAD") {
                unread = true
            }
            let sentAt: Date = {
                if let raw = gmail.internalDate, let ms = Double(raw) {
                    return Date(timeIntervalSince1970: ms / 1000)
                }
                return Date()
            }()
            if isPartial {
                let snippet = (gmail.snippet ?? "")
                    .replacingOccurrences(of: "\n", with: " ")
                    .trimmingCharacters(in: .whitespacesAndNewlines)
                mapped.append(
                    Message(
                        id: StableID.uuid("msg", accountEmail, gmail.id),
                        conversationID: conversationID,
                        from: fromEmail,
                        sentAt: sentAt,
                        body: snippet,
                        recipientEmails: recipients,
                        attachments: [],
                        gmailMessageID: gmail.id,
                        quotedBody: nil,
                        rawBody: snippet,
                        rfcMessageID: headers["message-id"],
                        rfcReferences: headers["references"],
                        isPartial: true
                    )
                )
                continue
            }
            let clipped = GmailMIME.decodeAndClip(gmail.payload)
            let senderName = people[fromEmail]?.name ?? from?.name ?? ""
            let display = SignatureExtractor.applied(
                to: clipped,
                senderName: senderName,
                senderEmail: fromEmail,
                knownSignature: people[fromEmail]?.signatureText ?? ""
            )
            if display.profile.hasContent {
                let person = people[fromEmail] ?? Person.unknown(fromEmail)
                people[fromEmail] = person.applying(display.profile)
            }
            mapped.append(
                Message(
                    id: StableID.uuid("msg", accountEmail, gmail.id),
                    conversationID: conversationID,
                    from: fromEmail,
                    sentAt: sentAt,
                    body: display.body,
                    recipientEmails: recipients,
                    attachments: GmailMIME.attachments(
                        from: gmail.payload,
                        messageID: gmail.id,
                        accountEmail: accountEmail
                    ),
                    gmailMessageID: gmail.id,
                    quotedBody: display.quoted,
                    rawBody: clipped.raw,
                    rfcMessageID: headers["message-id"],
                    rfcReferences: headers["references"],
                    isPartial: false,
                    htmlBody: display.htmlBody,
                    htmlQuoted: display.htmlQuoted
                )
            )
        }

        guard let last = mapped.last, let mailbox = mailbox(from: allLabels) else { return nil }
        let latestLabels = Set(gmailMessages.last?.labelIds ?? [])
        let conversation = Conversation(
            id: conversationID,
            accountID: accountEmail,
            mailbox: mailbox,
            inboxTab: InboxTab.fromLatestMessage(labels: latestLabels, mailbox: mailbox),
            subject: subject,
            participantEmails: Array(participants),
            lastMessageAt: last.sentAt,
            unread: unread,
            gmailThreadID: thread.id,
            userLabelIDs: GmailLabel.userLabelIDs(in: allLabels)
        )
        return (conversation, mapped)
    }

    private static func remember(
        _ mailbox: (name: String?, email: String)?,
        people: inout [String: Person]
    ) {
        guard let mailbox else { return }
        if var existing = people[mailbox.email] {
            if !existing.nameLocked,
               let name = mailbox.name?.trimmingCharacters(in: .whitespacesAndNewlines),
               !name.isEmpty
            {
                existing.name = Person.richerName(existing.name, name, email: mailbox.email)
                existing.initials = Person.initials(from: existing.name)
            }
            people[mailbox.email] = existing
            return
        }
        let name = mailbox.name?.trimmingCharacters(in: .whitespacesAndNewlines)
        let display = (name?.isEmpty == false ? name! : mailbox.email.split(separator: "@").first.map(String.init))
            ?? mailbox.email
        people[mailbox.email] = Person(
            name: display,
            email: mailbox.email,
            initials: Person.initials(from: display),
            color: .hashed(from: mailbox.email)
        )
    }

    private static func mailbox(from labels: Set<String>) -> Mailbox? {
        if labels.contains("TRASH") { return .trash }
        if labels.contains("SPAM") { return .spam }
        if labels.contains("DRAFT") { return .drafts }
        if labels.contains("INBOX") { return .inbox }
        if labels.contains("SENT") { return .sent }
        return .archive
    }
}
