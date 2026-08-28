import Foundation

struct ParticipantEvent: Identifiable, Hashable, Sendable {
    enum Kind: Hashable, Sendable {
        case added
    }

    var id: String
    var personEmail: String
    var kind: Kind
}

enum TimelineItem: Identifiable, Hashable {
    case date(Date)
    case event(ParticipantEvent)
    case message(Message, grouped: Bool, subsetCaption: String?)

    var id: String {
        switch self {
        case .date(let date):
            return "date-\(Calendar.current.startOfDay(for: date).timeIntervalSince1970)"
        case .event(let event):
            return event.id
        case .message(let message, _, _):
            return message.id.uuidString
        }
    }
}

@MainActor
enum Timeline {
    static func items(messages: [Message], store: any MailStore) -> [TimelineItem] {
        let sorted = messages.sorted { $0.sentAt < $1.sentAt }
        var items: [TimelineItem] = []
        var seen = Set<String>()
        var lastFrom: String?
        var lastDay: Date?
        let calendar = Calendar.current

        for (index, message) in sorted.enumerated() {
            let involved = Set([message.from] + message.recipientEmails)
            let day = calendar.startOfDay(for: message.sentAt)
            if lastDay != day {
                items.append(.date(message.sentAt))
                lastFrom = nil
                lastDay = day
            }

            if index == 0 {
                seen.formUnion(involved)
                items.append(
                    .message(message, grouped: false, subsetCaption: nil)
                )
                lastFrom = message.from
                continue
            }

            let newcomers = involved.subtracting(seen)
            let addedAsSender = newcomers.filter { $0 == message.from }
            let addedAsRecipient = newcomers.filter { $0 != message.from }

            for email in addedAsSender.sorted() {
                items.append(
                    .event(
                        ParticipantEvent(
                            id: "\(message.id.uuidString)-add-before-\(email)",
                            personEmail: email,
                            kind: .added
                        )
                    )
                )
                lastFrom = nil
            }

            seen.formUnion(involved)
            let caption = subsetCaption(message: message, room: seen, store: store)
            let grouped = lastFrom == message.from
            items.append(.message(message, grouped: grouped, subsetCaption: caption))
            lastFrom = message.from

            for email in addedAsRecipient.sorted() {
                items.append(
                    .event(
                        ParticipantEvent(
                            id: "\(message.id.uuidString)-add-after-\(email)",
                            personEmail: email,
                            kind: .added
                        )
                    )
                )
                lastFrom = nil
            }
        }

        return items
    }

    private static func subsetCaption(
        message: Message,
        room: Set<String>,
        store: any MailStore
    ) -> String? {
        let others = room.subtracting([message.from])
        guard others.count >= 2 else { return nil }
        let recips = Set(message.recipientEmails)
        guard !others.isSubset(of: recips) else { return nil }

        if recips.count == 1, let only = recips.first {
            if store.isSelf(only) {
                return "Sent to you only"
            }
            return "Sent to \(store.displayName(for: only)) only"
        }

        let names = recips.map { store.displayName(for: $0) }.sorted()
        if names.isEmpty {
            return "Sent to a subset"
        }
        return "Sent to \(names.joined(separator: ", "))"
    }
}
