import Foundation
import PostgresNIO

struct MailSnapshot: Sendable {
    var accounts: [Account]
    var people: [Person]
    var conversations: [Conversation]
    var messagesByConversation: [UUID: [Message]]
}

enum MailDatabaseError: LocalizedError {
    case notStarted
    case connectionFailed(String)

    var errorDescription: String? {
        switch self {
        case .notStarted:
            return "The mail database is not connected."
        case .connectionFailed(let message):
            return "Could not connect to Postgres. \(message)"
        }
    }
}

actor MailDatabase {
    static let shared = MailDatabase()

    private var client: PostgresClient?
    private var runTask: Task<Void, Never>?

    func start() async throws {
        if client != nil { return }
        try LocalPostgres.ensureRunning()
        let client = PostgresClient(configuration: Self.configuration())
        self.client = client
        runTask = Task { await client.run() }
        do {
            _ = try await client.query("SELECT 1")
            try await migrate(using: client)
        } catch {
            runTask?.cancel()
            runTask = nil
            self.client = nil
            throw MailDatabaseError.connectionFailed(error.localizedDescription)
        }
    }

    func upsertAccount(_ account: Account, historyID: String? = nil, lastSyncedAt: Date? = nil) async throws {
        let client = try requireClient()
        let history = historyID ?? ""
        let synced = lastSyncedAt?.timeIntervalSince1970 ?? 0
        try await client.query(
            """
            INSERT INTO accounts (email, display_name, color, history_id, last_synced_at)
            VALUES (\(account.email), \(account.displayName), \(account.color.rawValue), \(history), \(synced))
            ON CONFLICT (email) DO UPDATE SET
              display_name = EXCLUDED.display_name,
              color = EXCLUDED.color,
              history_id = CASE WHEN EXCLUDED.history_id = '' THEN accounts.history_id ELSE EXCLUDED.history_id END,
              last_synced_at = CASE WHEN EXCLUDED.last_synced_at = 0 THEN accounts.last_synced_at ELSE EXCLUDED.last_synced_at END
            """
        )
    }

    func deleteAccount(email: String) async throws {
        let client = try requireClient()
        try await client.query("DELETE FROM accounts WHERE email = \(email)")
    }

    func markRead(id: UUID) async throws {
        let client = try requireClient()
        try await client.query("UPDATE conversations SET unread = FALSE WHERE id = \(id)")
    }

    func markUnread(id: UUID) async throws {
        let client = try requireClient()
        try await client.query("UPDATE conversations SET unread = TRUE WHERE id = \(id)")
    }

    func upsertLocalConversation(_ conversation: Conversation) async throws {
        let client = try requireClient()
        let participants = try encodeJSON(conversation.participantEmails)
        let threadID = conversation.gmailThreadID ?? ""
        let localTitle = conversation.localTitle ?? ""
        let pinnedAt = conversation.pinnedAt?.timeIntervalSince1970 ?? 0
        let userLabelIDs = try encodeJSON(conversation.userLabelIDs)
        let forkParent = conversation.forkParentID?.uuidString ?? ""
        let forkMessageIDs = try encodeJSON(conversation.forkMessageIDs.map(\.uuidString))
        try await client.query(
            """
            INSERT INTO conversations (
              id, gmail_thread_id, account_email, mailbox, inbox_tab, subject,
              participant_emails, last_message_at, unread, local_title, pinned_at, user_label_ids,
              fork_parent_id, fork_message_ids
            )
            VALUES (
              \(conversation.id), \(threadID), \(conversation.accountID), \(conversation.mailbox.rawValue),
              \(conversation.inboxTab?.rawValue ?? ""), \(conversation.subject), \(participants),
              \(conversation.lastMessageAt.timeIntervalSince1970), \(conversation.unread), \(localTitle),
              \(pinnedAt), \(userLabelIDs), \(forkParent), \(forkMessageIDs)
            )
            ON CONFLICT (id) DO UPDATE SET
              mailbox = EXCLUDED.mailbox,
              inbox_tab = EXCLUDED.inbox_tab,
              subject = EXCLUDED.subject,
              participant_emails = EXCLUDED.participant_emails,
              last_message_at = EXCLUDED.last_message_at,
              unread = EXCLUDED.unread,
              local_title = EXCLUDED.local_title,
              pinned_at = EXCLUDED.pinned_at,
              user_label_ids = EXCLUDED.user_label_ids,
              fork_parent_id = EXCLUDED.fork_parent_id,
              fork_message_ids = EXCLUDED.fork_message_ids
            """
        )
    }

    func setMessagesConversation(ids: [UUID], conversationID: UUID) async throws {
        let client = try requireClient()
        for id in ids {
            try await client.query(
                "UPDATE messages SET conversation_id = \(conversationID) WHERE id = \(id)"
            )
        }
    }

    func updateMailbox(id: UUID, mailbox: Mailbox, inboxTab: InboxTab?) async throws {
        let client = try requireClient()
        try await client.query(
            """
            UPDATE conversations
            SET mailbox = \(mailbox.rawValue), inbox_tab = \(inboxTab?.rawValue ?? "")
            WHERE id = \(id)
            """
        )
    }

    func updateLocalTitle(id: UUID, title: String?) async throws {
        let client = try requireClient()
        let value = title?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        try await client.query("UPDATE conversations SET local_title = \(value) WHERE id = \(id)")
    }

    func updatePinnedAt(id: UUID, pinnedAt: Date?) async throws {
        let client = try requireClient()
        let value = pinnedAt?.timeIntervalSince1970 ?? 0
        try await client.query("UPDATE conversations SET pinned_at = \(value) WHERE id = \(id)")
    }

    func updateUserLabelIDs(id: UUID, labelIDs: [String]) async throws {
        let client = try requireClient()
        let value = try encodeJSON(labelIDs)
        try await client.query("UPDATE conversations SET user_label_ids = \(value) WHERE id = \(id)")
    }

    func updatePerson(_ person: Person) async throws {
        let client = try requireClient()
        try await client.query(
            """
            INSERT INTO people (email, name, color, title, company, phone, website, address, signature_text, name_locked)
            VALUES (
              \(person.email), \(person.name), \(person.color.rawValue),
              \(person.title), \(person.company), \(person.phone), \(person.website), \(person.address),
              \(person.signatureText), \(person.nameLocked)
            )
            ON CONFLICT (email) DO UPDATE SET
              name = EXCLUDED.name,
              color = EXCLUDED.color,
              title = EXCLUDED.title,
              company = EXCLUDED.company,
              phone = EXCLUDED.phone,
              website = EXCLUDED.website,
              address = EXCLUDED.address,
              signature_text = EXCLUDED.signature_text,
              name_locked = EXCLUDED.name_locked
            """
        )
    }

    func deleteMessage(id: UUID) async throws {
        let client = try requireClient()
        try await client.query("DELETE FROM messages WHERE id = \(id)")
    }

    func loadTeamMembers() async throws -> [String] {
        let client = try requireClient()
        var emails: [String] = []
        let rows = try await client.query("SELECT email FROM team_members ORDER BY email")
        for try await email in rows.decode(String.self) {
            emails.append(email)
        }
        return emails
    }

    func upsertTeamMember(_ email: String) async throws {
        let client = try requireClient()
        try await client.query(
            """
            INSERT INTO team_members (email)
            VALUES (\(email))
            ON CONFLICT (email) DO NOTHING
            """
        )
    }

    func deleteTeamMember(_ email: String) async throws {
        let client = try requireClient()
        try await client.query("DELETE FROM team_members WHERE email = \(email)")
    }

    func historyIDs() async throws -> [String: String] {
        let client = try requireClient()
        var result: [String: String] = [:]
        let rows = try await client.query("SELECT email, history_id FROM accounts")
        for try await (email, historyID) in rows.decode((String, String).self) {
            if !historyID.isEmpty {
                result[email] = historyID
            }
        }
        return result
    }

    struct PageCursorRecord: Sendable {
        var token: String
        var exhausted: Bool
    }

    func loadPageCursors() async throws -> [String: PageCursorRecord] {
        let client = try requireClient()
        var result: [String: PageCursorRecord] = [:]
        let rows = try await client.query("SELECT cursor_key, page_token, exhausted FROM page_cursors")
        for try await (key, token, exhausted) in rows.decode((String, String, Bool).self) {
            result[key] = PageCursorRecord(token: token, exhausted: exhausted)
        }
        return result
    }

    func upsertPageCursor(key: String, token: String, exhausted: Bool) async throws {
        let client = try requireClient()
        try await client.query(
            """
            INSERT INTO page_cursors (cursor_key, page_token, exhausted)
            VALUES (\(key), \(token), \(exhausted))
            ON CONFLICT (cursor_key) DO UPDATE SET
              page_token = EXCLUDED.page_token,
              exhausted = EXCLUDED.exhausted
            """
        )
    }

    func deletePageCursor(key: String) async throws {
        let client = try requireClient()
        try await client.query("DELETE FROM page_cursors WHERE cursor_key = \(key)")
    }

    func deletePageCursors(prefix: String) async throws {
        let client = try requireClient()
        let pattern = "\(prefix)%"
        try await client.query("DELETE FROM page_cursors WHERE cursor_key LIKE \(pattern)")
    }

    func deleteConversations(ids: [UUID]) async throws {
        guard !ids.isEmpty else { return }
        let client = try requireClient()
        for id in ids {
            try await client.query("DELETE FROM conversations WHERE id = \(id)")
        }
    }

    func applyDelta(
        account: Account,
        conversations: [Conversation],
        messages: [UUID: [Message]],
        people: [Person],
        removedConversationIDs: [UUID],
        historyID: String?
    ) async throws {
        try await deleteConversations(ids: removedConversationIDs)
        try await upsertMail(
            account: account,
            conversations: conversations,
            messages: messages,
            people: people,
            historyID: historyID,
            replaceMessages: true
        )
    }

    func upsertMail(
        account: Account,
        conversations: [Conversation],
        messages: [UUID: [Message]],
        people: [Person],
        historyID: String?,
        replaceMessages: Bool = false
    ) async throws {
        try await upsertAccount(account, historyID: historyID, lastSyncedAt: Date())
        let client = try requireClient()
        for person in people {
            try await client.query(
                """
                INSERT INTO people (email, name, color, title, company, phone, website, address, signature_text, name_locked)
                VALUES (
                  \(person.email), \(person.name), \(person.color.rawValue),
                  \(person.title), \(person.company), \(person.phone), \(person.website), \(person.address),
                  \(person.signatureText), \(person.nameLocked)
                )
                ON CONFLICT (email) DO UPDATE SET
                  name = CASE WHEN people.name_locked THEN people.name ELSE EXCLUDED.name END,
                  color = EXCLUDED.color,
                  title = CASE WHEN EXCLUDED.title = '' THEN people.title ELSE EXCLUDED.title END,
                  company = CASE WHEN EXCLUDED.company = '' THEN people.company ELSE EXCLUDED.company END,
                  phone = CASE WHEN EXCLUDED.phone = '' THEN people.phone ELSE EXCLUDED.phone END,
                  website = CASE WHEN EXCLUDED.website = '' THEN people.website ELSE EXCLUDED.website END,
                  address = CASE WHEN EXCLUDED.address = '' THEN people.address ELSE EXCLUDED.address END,
                  signature_text = CASE WHEN EXCLUDED.signature_text = '' THEN people.signature_text ELSE EXCLUDED.signature_text END,
                  name_locked = people.name_locked OR EXCLUDED.name_locked
                """
            )
        }
        for conversation in conversations {
            let participants = try encodeJSON(conversation.participantEmails)
            let threadID = conversation.gmailThreadID ?? ""
            let localTitle = conversation.localTitle ?? ""
            let pinnedAt = conversation.pinnedAt?.timeIntervalSince1970 ?? 0
            let userLabelIDs = try encodeJSON(conversation.userLabelIDs)
            let forkParent = conversation.forkParentID?.uuidString ?? ""
            let forkMessageIDs = try encodeJSON(conversation.forkMessageIDs.map(\.uuidString))
            try await client.query(
                """
                INSERT INTO conversations (
                  id, gmail_thread_id, account_email, mailbox, inbox_tab, subject,
                  participant_emails, last_message_at, unread, local_title, pinned_at, user_label_ids,
                  fork_parent_id, fork_message_ids
                )
                VALUES (
                  \(conversation.id), \(threadID), \(conversation.accountID), \(conversation.mailbox.rawValue),
                  \(conversation.inboxTab?.rawValue ?? ""), \(conversation.subject), \(participants),
                  \(conversation.lastMessageAt.timeIntervalSince1970), \(conversation.unread), \(localTitle),
                  \(pinnedAt), \(userLabelIDs), \(forkParent), \(forkMessageIDs)
                )
                ON CONFLICT (id) DO UPDATE SET
                  mailbox = EXCLUDED.mailbox,
                  inbox_tab = EXCLUDED.inbox_tab,
                  subject = EXCLUDED.subject,
                  participant_emails = EXCLUDED.participant_emails,
                  last_message_at = EXCLUDED.last_message_at,
                  unread = EXCLUDED.unread,
                  user_label_ids = EXCLUDED.user_label_ids
                """
            )
            let threadMessages = messages[conversation.id] ?? []
            if replaceMessages {
                let incomingPartial = !threadMessages.isEmpty && threadMessages.allSatisfy(\.isPartial)
                if !incomingPartial {
                    try await client.query("DELETE FROM messages WHERE conversation_id = \(conversation.id)")
                }
            }
            for message in threadMessages {
                let recipients = try encodeJSON(message.recipientEmails)
                let attachments = try encodeJSON(message.attachments.map(AttachmentDTO.init))
                let gmailID = message.gmailMessageID ?? ""
                try await client.query(
                    """
                    INSERT INTO messages (
                      id, gmail_message_id, conversation_id, from_email, sent_at, body,
                      quoted_body, raw_body, recipient_emails, attachments,
                      rfc_message_id, rfc_references, is_partial
                    )
                    VALUES (
                      \(message.id), \(gmailID), \(message.conversationID), \(message.from),
                      \(message.sentAt.timeIntervalSince1970), \(message.body),
                      \(message.quotedBody ?? ""), \(message.rawBody ?? message.body),
                      \(recipients), \(attachments),
                      \(message.rfcMessageID ?? ""), \(message.rfcReferences ?? ""),
                      \(message.isPartial)
                    )
                    ON CONFLICT (id) DO UPDATE SET
                      body = CASE WHEN messages.is_partial = FALSE AND EXCLUDED.is_partial = TRUE THEN messages.body ELSE EXCLUDED.body END,
                      quoted_body = CASE WHEN messages.is_partial = FALSE AND EXCLUDED.is_partial = TRUE THEN messages.quoted_body ELSE EXCLUDED.quoted_body END,
                      raw_body = CASE WHEN messages.is_partial = FALSE AND EXCLUDED.is_partial = TRUE THEN messages.raw_body ELSE EXCLUDED.raw_body END,
                      recipient_emails = EXCLUDED.recipient_emails,
                      attachments = CASE WHEN messages.is_partial = FALSE AND EXCLUDED.is_partial = TRUE THEN messages.attachments ELSE EXCLUDED.attachments END,
                      sent_at = EXCLUDED.sent_at,
                      rfc_message_id = COALESCE(NULLIF(EXCLUDED.rfc_message_id, ''), messages.rfc_message_id),
                      rfc_references = COALESCE(NULLIF(EXCLUDED.rfc_references, ''), messages.rfc_references),
                      is_partial = CASE WHEN messages.is_partial = FALSE AND EXCLUDED.is_partial = TRUE THEN FALSE ELSE EXCLUDED.is_partial END
                    """
                )
            }
        }
    }

    func loadSnapshot() async throws -> MailSnapshot {
        var snapshot = try await loadCatalog()
        snapshot.messagesByConversation = try await loadMessages(
            accountByConversation: Dictionary(
                uniqueKeysWithValues: snapshot.conversations.map { ($0.id, $0.accountID) }
            )
        )
        return snapshot
    }

    func loadCatalog() async throws -> MailSnapshot {
        let client = try requireClient()
        var accounts: [Account] = []
        let accountRows = try await client.query(
            "SELECT email, display_name, color FROM accounts ORDER BY email"
        )
        for try await (email, name, color) in accountRows.decode((String, String, String).self) {
            accounts.append(
                Account(
                    email: email,
                    displayName: name,
                    color: PersonColor(rawValue: color) ?? .hashed(from: email)
                )
            )
        }

        var people: [Person] = []
        let peopleRows = try await client.query(
            "SELECT email, name, color, title, company, phone, website, address, signature_text, name_locked FROM people"
        )
        for try await (email, name, color, title, company, phone, website, address, signatureText, nameLocked)
            in peopleRows.decode((String, String, String, String, String, String, String, String, String, Bool).self)
        {
            people.append(
                Person(
                    name: name,
                    email: email,
                    initials: Person.initials(from: name),
                    color: PersonColor(rawValue: color) ?? .hashed(from: email),
                    title: title,
                    company: company,
                    phone: phone,
                    website: website,
                    address: address,
                    signatureText: signatureText,
                    nameLocked: nameLocked
                )
            )
        }

        var conversations: [Conversation] = []
        let conversationRows = try await client.query(
            """
            SELECT id, gmail_thread_id, account_email, mailbox, inbox_tab, subject,
                   participant_emails, last_message_at, unread, local_title, pinned_at, user_label_ids,
                   fork_parent_id, fork_message_ids
            FROM conversations
            ORDER BY last_message_at DESC
            """
        )
        for try await (
            id, threadID, account, mailbox, inboxTab, subject, participantsJSON, lastAt, unread, localTitle, pinnedAt,
            userLabelJSON, forkParentRaw, forkMessageJSON
        )
            in conversationRows.decode(
                (UUID, String, String, String, String, String, String, Double, Bool, String, Double, String, String, String).self
            )
        {
            let box = Mailbox(rawValue: mailbox) ?? .inbox
            var tab = InboxTab(rawValue: inboxTab)
            if tab == nil, box == .inbox {
                tab = .primary
            }
            let local = localTitle.trimmingCharacters(in: .whitespacesAndNewlines)
            let forkParent = UUID(uuidString: forkParentRaw)
            let forkIDs = (decodeJSON(forkMessageJSON, as: [String].self) ?? []).compactMap(UUID.init(uuidString:))
            conversations.append(
                Conversation(
                    id: id,
                    accountID: account,
                    mailbox: box,
                    inboxTab: tab,
                    subject: subject,
                    participantEmails: decodeJSON(participantsJSON, as: [String].self) ?? [],
                    lastMessageAt: Date(timeIntervalSince1970: lastAt),
                    unread: unread,
                    gmailThreadID: threadID.isEmpty ? nil : threadID,
                    localTitle: local.isEmpty ? nil : local,
                    pinnedAt: pinnedAt > 0 ? Date(timeIntervalSince1970: pinnedAt) : nil,
                    userLabelIDs: decodeJSON(userLabelJSON, as: [String].self) ?? [],
                    forkParentID: forkParent,
                    forkMessageIDs: forkIDs
                )
            )
        }

        var peopleByEmail: [String: Person] = [:]
        for person in people {
            var copy = person
            copy.email = person.email.lowercased()
            if let existing = peopleByEmail[copy.email] {
                peopleByEmail[copy.email] = existing.merging(copy)
            } else {
                peopleByEmail[copy.email] = copy
            }
        }
        return MailSnapshot(
            accounts: accounts,
            people: Array(peopleByEmail.values),
            conversations: conversations,
            messagesByConversation: [:]
        )
    }

    func loadMessages(accountByConversation: [UUID: String]) async throws -> [UUID: [Message]] {
        let client = try requireClient()
        var messagesByConversation: [UUID: [Message]] = [:]
        let messageRows = try await client.query(
            """
            SELECT id, gmail_message_id, conversation_id, from_email, sent_at, body,
                   quoted_body, raw_body, recipient_emails, attachments,
                   rfc_message_id, rfc_references, is_partial
            FROM messages
            """
        )
        for try await (
            id, gmailID, conversationID, from, sentAt, body, quoted, raw, recipientsJSON, attachmentsJSON, rfcID, rfcRefs,
            isPartial
        ) in messageRows.decode(
            (UUID, String, UUID, String, Double, String, String, String, String, String, String, String, Bool).self
        ) {
            let dtos = decodeJSON(attachmentsJSON, as: [AttachmentDTO].self) ?? []
            let source = raw.isEmpty ? body : raw
            let accountEmail = accountByConversation[conversationID]
            let gmailMessageID = gmailID.isEmpty ? nil : gmailID
            let rfcMessageID = rfcID.isEmpty ? nil : rfcID
            let rfcReferences = rfcRefs.isEmpty ? nil : rfcRefs
            let quotedText = quoted.trimmingCharacters(in: .whitespacesAndNewlines)
            let message = Message(
                id: id,
                conversationID: conversationID,
                from: from,
                sentAt: Date(timeIntervalSince1970: sentAt),
                body: body,
                recipientEmails: decodeJSON(recipientsJSON, as: [String].self) ?? [],
                attachments: dtos.map {
                    $0.attachment(accountEmail: accountEmail, gmailMessageID: gmailMessageID)
                },
                gmailMessageID: gmailMessageID,
                quotedBody: quotedText.isEmpty ? nil : quotedText,
                rawBody: source,
                rfcMessageID: rfcMessageID,
                rfcReferences: rfcReferences,
                isPartial: isPartial
            )
            messagesByConversation[conversationID, default: []].append(message)
        }
        return messagesByConversation
    }

    private func requireClient() throws -> PostgresClient {
        guard let client else { throw MailDatabaseError.notStarted }
        return client
    }

    private func migrate(using client: PostgresClient) async throws {
        try await client.query(
            """
            CREATE TABLE IF NOT EXISTS accounts (
              email TEXT PRIMARY KEY,
              display_name TEXT NOT NULL,
              color TEXT NOT NULL,
              history_id TEXT NOT NULL DEFAULT '',
              last_synced_at DOUBLE PRECISION NOT NULL DEFAULT 0
            )
            """
        )
        try await client.query(
            """
            CREATE TABLE IF NOT EXISTS people (
              email TEXT PRIMARY KEY,
              name TEXT NOT NULL,
              color TEXT NOT NULL
            )
            """
        )
        try await client.query(
            """
            CREATE TABLE IF NOT EXISTS conversations (
              id UUID PRIMARY KEY,
              gmail_thread_id TEXT NOT NULL DEFAULT '',
              account_email TEXT NOT NULL REFERENCES accounts(email) ON DELETE CASCADE,
              mailbox TEXT NOT NULL,
              inbox_tab TEXT NOT NULL DEFAULT '',
              subject TEXT NOT NULL,
              participant_emails TEXT NOT NULL,
              last_message_at DOUBLE PRECISION NOT NULL,
              unread BOOLEAN NOT NULL DEFAULT FALSE
            )
            """
        )
        try await client.query(
            "ALTER TABLE conversations ADD COLUMN IF NOT EXISTS inbox_tab TEXT NOT NULL DEFAULT ''"
        )
        try await client.query(
            """
            CREATE TABLE IF NOT EXISTS messages (
              id UUID PRIMARY KEY,
              gmail_message_id TEXT NOT NULL DEFAULT '',
              conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
              from_email TEXT NOT NULL,
              sent_at DOUBLE PRECISION NOT NULL,
              body TEXT NOT NULL,
              recipient_emails TEXT NOT NULL,
              attachments TEXT NOT NULL DEFAULT '[]'
            )
            """
        )
        try await client.query(
            "CREATE INDEX IF NOT EXISTS conversations_account_idx ON conversations (account_email, mailbox)"
        )
        try await client.query(
            "ALTER TABLE messages ADD COLUMN IF NOT EXISTS quoted_body TEXT NOT NULL DEFAULT ''"
        )
        try await client.query(
            "ALTER TABLE messages ADD COLUMN IF NOT EXISTS raw_body TEXT NOT NULL DEFAULT ''"
        )
        try await client.query(
            "ALTER TABLE messages ADD COLUMN IF NOT EXISTS is_partial BOOLEAN NOT NULL DEFAULT FALSE"
        )
        try await client.query(
            "ALTER TABLE people ADD COLUMN IF NOT EXISTS title TEXT NOT NULL DEFAULT ''"
        )
        try await client.query(
            "ALTER TABLE people ADD COLUMN IF NOT EXISTS company TEXT NOT NULL DEFAULT ''"
        )
        try await client.query(
            "ALTER TABLE people ADD COLUMN IF NOT EXISTS phone TEXT NOT NULL DEFAULT ''"
        )
        try await client.query(
            "ALTER TABLE people ADD COLUMN IF NOT EXISTS website TEXT NOT NULL DEFAULT ''"
        )
        try await client.query(
            "ALTER TABLE people ADD COLUMN IF NOT EXISTS address TEXT NOT NULL DEFAULT ''"
        )
        try await client.query(
            "ALTER TABLE messages ADD COLUMN IF NOT EXISTS rfc_message_id TEXT NOT NULL DEFAULT ''"
        )
        try await client.query(
            "ALTER TABLE messages ADD COLUMN IF NOT EXISTS rfc_references TEXT NOT NULL DEFAULT ''"
        )
        try await client.query(
            "ALTER TABLE people ADD COLUMN IF NOT EXISTS signature_text TEXT NOT NULL DEFAULT ''"
        )
        try await client.query(
            "ALTER TABLE people ADD COLUMN IF NOT EXISTS name_locked BOOLEAN NOT NULL DEFAULT FALSE"
        )
        try await client.query(
            "ALTER TABLE conversations ADD COLUMN IF NOT EXISTS local_title TEXT NOT NULL DEFAULT ''"
        )
        try await client.query(
            "ALTER TABLE conversations ADD COLUMN IF NOT EXISTS pinned_at DOUBLE PRECISION NOT NULL DEFAULT 0"
        )
        try await client.query(
            "ALTER TABLE conversations ADD COLUMN IF NOT EXISTS user_label_ids TEXT NOT NULL DEFAULT '[]'"
        )
        try await client.query(
            "ALTER TABLE conversations ADD COLUMN IF NOT EXISTS fork_parent_id TEXT NOT NULL DEFAULT ''"
        )
        try await client.query(
            "ALTER TABLE conversations ADD COLUMN IF NOT EXISTS fork_message_ids TEXT NOT NULL DEFAULT '[]'"
        )
        try await client.query(
            """
            CREATE TABLE IF NOT EXISTS team_members (
              email TEXT PRIMARY KEY
            )
            """
        )
        try await client.query(
            """
            CREATE TABLE IF NOT EXISTS page_cursors (
              cursor_key TEXT PRIMARY KEY,
              page_token TEXT NOT NULL DEFAULT '',
              exhausted BOOLEAN NOT NULL DEFAULT FALSE
            )
            """
        )
    }

    private static func configuration() -> PostgresClient.Configuration {
        let username = ProcessInfo.processInfo.environment["Z8L_PGUSER"] ?? NSUserName()
        let database = ProcessInfo.processInfo.environment["Z8L_PGDATABASE"] ?? "z8l"
        let socket = ProcessInfo.processInfo.environment["Z8L_PGSOCKET"] ?? "/tmp/.s.PGSQL.5432"
        return PostgresClient.Configuration(
            unixSocketPath: socket,
            username: username,
            password: ProcessInfo.processInfo.environment["Z8L_PGPASSWORD"] ?? "",
            database: database
        )
    }

    private func encodeJSON<T: Encodable>(_ value: T) throws -> String {
        let data = try JSONEncoder().encode(value)
        return String(data: data, encoding: .utf8) ?? "[]"
    }

    private func decodeJSON<T: Decodable>(_ raw: String, as type: T.Type) -> T? {
        guard let data = raw.data(using: .utf8) else { return nil }
        return try? JSONDecoder().decode(type, from: data)
    }
}

private struct AttachmentDTO: Codable {
    var id: UUID
    var filename: String
    var byteCount: Int64
    var uti: String
    var kind: String
    var placeholderLabel: String?
    var gmailAttachmentID: String?
    var gmailMessageID: String?
    var accountEmail: String?
    var isInline: Bool
    var contentID: String?

    init(_ attachment: Attachment) {
        id = attachment.id
        filename = attachment.filename
        byteCount = attachment.byteCount
        uti = attachment.uti
        kind = attachment.kind == .image ? "image" : "file"
        placeholderLabel = attachment.placeholderLabel
        gmailAttachmentID = attachment.gmailAttachmentID
        gmailMessageID = attachment.gmailMessageID
        accountEmail = attachment.accountEmail
        isInline = attachment.isInline
        contentID = attachment.contentID
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decode(UUID.self, forKey: .id)
        filename = try container.decode(String.self, forKey: .filename)
        byteCount = try container.decode(Int64.self, forKey: .byteCount)
        uti = try container.decode(String.self, forKey: .uti)
        kind = try container.decode(String.self, forKey: .kind)
        placeholderLabel = try container.decodeIfPresent(String.self, forKey: .placeholderLabel)
        gmailAttachmentID = try container.decodeIfPresent(String.self, forKey: .gmailAttachmentID)
        gmailMessageID = try container.decodeIfPresent(String.self, forKey: .gmailMessageID)
        accountEmail = try container.decodeIfPresent(String.self, forKey: .accountEmail)
        isInline = try container.decodeIfPresent(Bool.self, forKey: .isInline) ?? false
        contentID = try container.decodeIfPresent(String.self, forKey: .contentID)
    }

    func attachment(accountEmail fallbackAccount: String?, gmailMessageID fallbackMessageID: String?) -> Attachment {
        let account = accountEmail?.isEmpty == false ? accountEmail : fallbackAccount
        let messageID = gmailMessageID?.isEmpty == false ? gmailMessageID : fallbackMessageID
        var value = Attachment(
            id: id,
            filename: filename,
            byteCount: byteCount,
            uti: uti,
            kind: kind == "image" ? .image : .file,
            placeholderLabel: placeholderLabel,
            fileURL: nil,
            gmailAttachmentID: gmailAttachmentID,
            gmailMessageID: messageID,
            accountEmail: account,
            isInline: isInline,
            contentID: contentID
        )
        value.fileURL = AttachmentFileStore.existingURL(for: value)
        return value
    }
}
