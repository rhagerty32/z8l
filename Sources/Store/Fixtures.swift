import Foundation

enum FixtureID {
    static let offsite = UUID(uuidString: "11111111-1111-1111-1111-111111111111")!
    static let maya = UUID(uuidString: "22222222-2222-2222-2222-222222222222")!
    static let invoice = UUID(uuidString: "33333333-3333-3333-3333-333333333333")!
}

enum Fixtures {
    static let personal = Account(
        email: "ryan@z8l.app",
        displayName: "Ryan",
        color: .green
    )

    static let work = Account(
        email: "work@northline.co",
        displayName: "Ryan",
        color: .blue
    )

    static let empty = Account(
        email: "lee@gmail.com",
        displayName: "Lee Park",
        color: .orange
    )

    static let pickerAccounts: [Account] = [personal, work, empty]

    static let maya = Person(
        name: "Maya Chen",
        email: "maya@northline.co",
        initials: "MC",
        color: .blue
    )

    static let jordan = Person(
        name: "Jordan Lee",
        email: "jordan@northline.co",
        initials: "JL",
        color: .purple
    )

    static let priya = Person(
        name: "Priya Shah",
        email: "priya@northline.co",
        initials: "PS",
        color: .orange
    )

    static let billing = Person(
        name: "Acme Billing",
        email: "billing@acme.com",
        initials: "AB",
        color: .cyan
    )

    static var people: [String: Person] {
        let all = [
            maya,
            jordan,
            priya,
            billing,
            personal.asPerson,
            work.asPerson,
            empty.asPerson,
        ]
        return Dictionary(uniqueKeysWithValues: all.map { ($0.email, $0) })
    }

    static func seed(for account: Account) -> (conversations: [Conversation], messages: [UUID: [Message]]) {
        switch account.email {
        case personal.email:
            let offsite = offsiteThread()
            let mayaThread = mayaThread()
            return (
                [offsite.conversation, mayaThread.conversation],
                [
                    offsite.conversation.id: offsite.messages,
                    mayaThread.conversation.id: mayaThread.messages,
                ]
            )
        case work.email:
            let invoice = invoiceThread()
            return ([invoice.conversation], [invoice.conversation.id: invoice.messages])
        default:
            return ([], [:])
        }
    }

    private static func date(daysAgo: Int, hour: Int, minute: Int) -> Date {
        let calendar = Calendar.current
        let day = calendar.date(byAdding: .day, value: -daysAgo, to: Date()) ?? Date()
        return calendar.date(bySettingHour: hour, minute: minute, second: 0, of: day) ?? day
    }

    private static func offsiteThread() -> (conversation: Conversation, messages: [Message]) {
        let id = FixtureID.offsite
        let messages: [Message] = [
            Message(
                id: UUID(uuidString: "11111111-1111-1111-1111-000000000001")!,
                conversationID: id,
                from: maya.email,
                sentAt: date(daysAgo: 1, hour: 11, minute: 2),
                body: "Can we lock the offsite to Oct 3–5? The lodge still has space if we confirm today.",
                recipientEmails: [personal.email],
                attachments: []
            ),
            Message(
                id: UUID(uuidString: "11111111-1111-1111-1111-000000000002")!,
                conversationID: id,
                from: personal.email,
                sentAt: date(daysAgo: 1, hour: 11, minute: 18),
                body: "Works for me. I’ll check the budget and reply here.",
                recipientEmails: [maya.email],
                attachments: []
            ),
            Message(
                id: UUID(uuidString: "11111111-1111-1111-1111-000000000003")!,
                conversationID: id,
                from: jordan.email,
                sentAt: date(daysAgo: 1, hour: 11, minute: 41),
                body: "I’m in. Deck from last year is attached — ignore the catering slide, that’s changed.",
                recipientEmails: [maya.email, personal.email],
                attachments: [
                    Attachment(
                        id: UUID(uuidString: "11111111-1111-1111-1111-a00000000001")!,
                        filename: "offsite-deck.pdf",
                        byteCount: 2_400_000,
                        uti: "com.adobe.pdf",
                        kind: .file,
                        placeholderLabel: nil,
                        fileURL: nil
                    ),
                ]
            ),
            Message(
                id: UUID(uuidString: "11111111-1111-1111-1111-000000000004")!,
                conversationID: id,
                from: maya.email,
                sentAt: date(daysAgo: 0, hour: 9, minute: 4),
                body: "Thanks. Looping Priya in for catering.",
                recipientEmails: [personal.email, jordan.email, priya.email],
                attachments: []
            ),
            Message(
                id: UUID(uuidString: "11111111-1111-1111-1111-000000000005")!,
                conversationID: id,
                from: priya.email,
                sentAt: date(daysAgo: 0, hour: 9, minute: 22),
                body: "Got it. Dietary notes in the sheet. Lodge photo for the invite.",
                recipientEmails: [maya.email, jordan.email, personal.email],
                attachments: [
                    Attachment(
                        id: UUID(uuidString: "11111111-1111-1111-1111-a00000000002")!,
                        filename: "dietary.xlsx",
                        byteCount: 84_000,
                        uti: "org.openxmlformats.spreadsheetml.sheet",
                        kind: .file,
                        placeholderLabel: nil,
                        fileURL: nil
                    ),
                    Attachment(
                        id: UUID(uuidString: "11111111-1111-1111-1111-a00000000003")!,
                        filename: "lodge.jpg",
                        byteCount: 1_200_000,
                        uti: "public.jpeg",
                        kind: .image,
                        placeholderLabel: "Lodge exterior",
                        fileURL: nil
                    ),
                ]
            ),
            Message(
                id: UUID(uuidString: "11111111-1111-1111-1111-000000000006")!,
                conversationID: id,
                from: maya.email,
                sentAt: date(daysAgo: 0, hour: 14, minute: 14),
                body: "Can you actually make Friday? Don’t want to put Jordan on the spot in the thread.",
                recipientEmails: [personal.email],
                attachments: []
            ),
            Message(
                id: UUID(uuidString: "11111111-1111-1111-1111-000000000007")!,
                conversationID: id,
                from: personal.email,
                sentAt: date(daysAgo: 0, hour: 14, minute: 19),
                body: "I can do Friday. Keep it between us.",
                recipientEmails: [maya.email],
                attachments: []
            ),
            Message(
                id: UUID(uuidString: "11111111-1111-1111-1111-000000000008")!,
                conversationID: id,
                from: maya.email,
                sentAt: date(daysAgo: 0, hour: 14, minute: 22),
                body: "Thanks. I’ll keep the invite as Thu–Fri.",
                recipientEmails: [personal.email],
                attachments: []
            ),
            Message(
                id: UUID(uuidString: "11111111-1111-1111-1111-000000000009")!,
                conversationID: id,
                from: jordan.email,
                sentAt: date(daysAgo: 0, hour: 15, minute: 4),
                body: "Priya the lodge photo is perfect. Let’s send invites today.",
                recipientEmails: [maya.email, personal.email, priya.email],
                attachments: []
            ),
        ]

        let conversation = Conversation(
            id: id,
            accountID: personal.email,
            mailbox: .inbox,
            inboxTab: .primary,
            subject: "Q4 offsite",
            participantEmails: [maya.email, jordan.email, priya.email, personal.email],
            lastMessageAt: messages.last?.sentAt ?? Date(),
            unread: true
        )
        return (conversation, messages)
    }

    private static func mayaThread() -> (conversation: Conversation, messages: [Message]) {
        let id = FixtureID.maya
        let messages: [Message] = [
            Message(
                id: UUID(uuidString: "22222222-2222-2222-2222-000000000001")!,
                conversationID: id,
                from: maya.email,
                sentAt: date(daysAgo: 1, hour: 18, minute: 2),
                body: "Running 10 late — grab a table if you get there first?",
                recipientEmails: [personal.email],
                attachments: []
            ),
            Message(
                id: UUID(uuidString: "22222222-2222-2222-2222-000000000002")!,
                conversationID: id,
                from: maya.email,
                sentAt: date(daysAgo: 1, hour: 18, minute: 3),
                body: "This is the place.",
                recipientEmails: [personal.email],
                attachments: [
                    Attachment(
                        id: UUID(uuidString: "22222222-2222-2222-2222-a00000000001")!,
                        filename: "cafe.jpg",
                        byteCount: 640_000,
                        uti: "public.jpeg",
                        kind: .image,
                        placeholderLabel: "Cafe storefront",
                        fileURL: nil
                    ),
                ]
            ),
            Message(
                id: UUID(uuidString: "22222222-2222-2222-2222-000000000003")!,
                conversationID: id,
                from: personal.email,
                sentAt: date(daysAgo: 1, hour: 18, minute: 5),
                body: "On my way, 10 min.",
                recipientEmails: [maya.email],
                attachments: []
            ),
        ]

        let conversation = Conversation(
            id: id,
            accountID: personal.email,
            mailbox: .inbox,
            inboxTab: .primary,
            subject: "",
            participantEmails: [maya.email, personal.email],
            lastMessageAt: messages.last?.sentAt ?? Date(),
            unread: false
        )
        return (conversation, messages)
    }

    private static func invoiceThread() -> (conversation: Conversation, messages: [Message]) {
        let id = FixtureID.invoice
        let messages: [Message] = [
            Message(
                id: UUID(uuidString: "33333333-3333-3333-3333-000000000001")!,
                conversationID: id,
                from: billing.email,
                sentAt: date(daysAgo: 3, hour: 8, minute: 11),
                body: "Invoice 1842 for September retainer is attached. Net 15.",
                recipientEmails: [work.email],
                attachments: [
                    Attachment(
                        id: UUID(uuidString: "33333333-3333-3333-3333-a00000000001")!,
                        filename: "INV-1842.pdf",
                        byteCount: 112_000,
                        uti: "com.adobe.pdf",
                        kind: .file,
                        placeholderLabel: nil,
                        fileURL: nil
                    ),
                ]
            ),
            Message(
                id: UUID(uuidString: "33333333-3333-3333-3333-000000000002")!,
                conversationID: id,
                from: work.email,
                sentAt: date(daysAgo: 3, hour: 16, minute: 40),
                body: "Paid just now. Please send the receipt to this thread.",
                recipientEmails: [billing.email],
                attachments: []
            ),
            Message(
                id: UUID(uuidString: "33333333-3333-3333-3333-000000000003")!,
                conversationID: id,
                from: billing.email,
                sentAt: date(daysAgo: 3, hour: 16, minute: 51),
                body: "Payment received. Receipt attached.",
                recipientEmails: [work.email],
                attachments: [
                    Attachment(
                        id: UUID(uuidString: "33333333-3333-3333-3333-a00000000002")!,
                        filename: "receipt-1842.pdf",
                        byteCount: 96_000,
                        uti: "com.adobe.pdf",
                        kind: .file,
                        placeholderLabel: nil,
                        fileURL: nil
                    ),
                ]
            ),
        ]

        let conversation = Conversation(
            id: id,
            accountID: work.email,
            mailbox: .inbox,
            inboxTab: .updates,
            subject: "Invoice 1842",
            participantEmails: [billing.email, work.email],
            lastMessageAt: messages.last?.sentAt ?? Date(),
            unread: false
        )
        return (conversation, messages)
    }
}
