import Foundation

struct ParticipantEvent: Identifiable, Hashable, Sendable {
    enum Kind: Hashable, Sendable {
        case added
    }

    var id: String
    var personEmail: String
    var kind: Kind
}

struct AudienceKey: Hashable, Sendable {
    var emails: Set<String>

    init(_ emails: some Sequence<String>) {
        self.emails = Set(emails.map { $0.lowercased() })
    }
}

struct BranchEntry: Hashable, Sendable {
    var message: Message
    var grouped: Bool
}

enum BranchContent: Hashable, Sendable, Identifiable {
    case message(BranchEntry)
    case event(ParticipantEvent)

    var id: String {
        switch self {
        case .message(let entry):
            return entry.message.id.uuidString
        case .event(let event):
            return event.id
        }
    }
}

struct BranchRun: Identifiable, Hashable, Sendable {
    var id: String
    var key: AudienceKey
    var label: String
    var entries: [BranchEntry]
    var contents: [BranchContent]

    var messageIDs: [Message.ID] {
        entries.map(\.message.id)
    }
}

struct BranchCluster: Identifiable, Hashable, Sendable {
    var id: String
    var runs: [BranchRun]
}

enum TimelineItem: Identifiable, Hashable {
    case date(Date)
    case event(ParticipantEvent)
    case message(Message, grouped: Bool)
    case branchCluster(BranchCluster)

    var id: String {
        switch self {
        case .date(let date):
            return "date-\(Calendar.current.startOfDay(for: date).timeIntervalSince1970)"
        case .event(let event):
            return event.id
        case .message(let message, _):
            return message.id.uuidString
        case .branchCluster(let cluster):
            return "cluster-\(cluster.id)"
        }
    }
}

@MainActor
enum Timeline {
    static func items(messages: [Message], store: any MailStore) -> [TimelineItem] {
        let sorted = messages.sorted { $0.sentAt < $1.sentAt }
        let keys = audienceKeys(messages: sorted)
        let runsByStart = branchRuns(messages: sorted, keys: keys, store: store)
        var consumed = Set<Message.ID>()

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

            if consumed.contains(message.id) {
                continue
            }

            if index == 0 {
                seen.formUnion(involved)
                items.append(.message(message, grouped: false))
                lastFrom = message.from
                continue
            }

            if let run = runsByStart[message.id] {
                let decorated = decorateRun(run, seenBefore: seen)
                items.append(.branchCluster(BranchCluster(id: decorated.id, runs: [decorated])))
                for entry in run.entries {
                    seen.formUnion(Set([entry.message.from] + entry.message.recipientEmails))
                }
                consumed.formUnion(run.messageIDs)
                lastFrom = run.entries.last?.message.from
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

            let grouped = lastFrom == message.from
            items.append(.message(message, grouped: grouped))
            lastFrom = message.from

            emitAddedRecipients(addedAsRecipient, message: message, into: &items, lastFrom: &lastFrom)
        }

        return coalesceBranches(items)
    }

    static func messageFitsFork(_ message: Message, audience: Set<String>) -> Bool {
        let involved = Set(([message.from] + message.recipientEmails).map { $0.lowercased() })
        guard !involved.isEmpty else { return false }
        return involved.isSubset(of: audience)
    }

    static func run(containing messageID: Message.ID, in items: [TimelineItem]) -> BranchRun? {
        for item in items {
            if case .branchCluster(let cluster) = item {
                if let run = cluster.runs.first(where: { $0.messageIDs.contains(messageID) }) {
                    return run
                }
            }
        }
        return nil
    }

    private static func coalesceBranches(_ items: [TimelineItem]) -> [TimelineItem] {
        var result: [TimelineItem] = []
        var pending: [BranchRun] = []

        func flush() {
            guard !pending.isEmpty else { return }
            result.append(
                .branchCluster(
                    BranchCluster(id: pending[0].id, runs: pending)
                )
            )
            pending = []
        }

        for item in items {
            if case .branchCluster(let cluster) = item {
                pending.append(contentsOf: cluster.runs)
            } else {
                flush()
                result.append(item)
            }
        }
        flush()
        return result
    }

    private static func decorateRun(_ run: BranchRun, seenBefore: Set<String>) -> BranchRun {
        var seen = seenBefore
        var contents: [BranchContent] = []
        for (offset, entry) in run.entries.enumerated() {
            let message = entry.message
            let involved = Set([message.from] + message.recipientEmails)
            let newcomers = involved.subtracting(seen)
            let announceJoins = offset > 0
            if announceJoins {
                for email in newcomers.filter({ $0 == message.from }).sorted() {
                    contents.append(
                        .event(
                            ParticipantEvent(
                                id: "\(message.id.uuidString)-add-before-\(email)",
                                personEmail: email,
                                kind: .added
                            )
                        )
                    )
                }
            }
            contents.append(.message(entry))
            seen.formUnion(involved)
            if announceJoins {
                for email in newcomers.filter({ $0 != message.from }).sorted() {
                    contents.append(
                        .event(
                            ParticipantEvent(
                                id: "\(message.id.uuidString)-add-after-\(email)",
                                personEmail: email,
                                kind: .added
                            )
                        )
                    )
                }
            }
        }
        var decorated = run
        decorated.contents = contents
        return decorated
    }

    private static func emitAddedRecipients(
        _ emails: Set<String>,
        message: Message,
        into items: inout [TimelineItem],
        lastFrom: inout String?
    ) {
        for email in emails.sorted() {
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

    private static func audienceKeys(messages: [Message]) -> [AudienceKey?] {
        var keys: [AudienceKey?] = []
        var seen = Set<String>()
        for (index, message) in messages.enumerated() {
            let involved = Set(([message.from] + message.recipientEmails).map { $0.lowercased() })
            if index == 0 {
                seen.formUnion(involved)
                keys.append(nil)
                continue
            }
            seen.formUnion(involved)
            keys.append(branchKey(message: message, room: seen))
        }
        return keys
    }

    private static func branchRuns(
        messages: [Message],
        keys: [AudienceKey?],
        store: any MailStore
    ) -> [Message.ID: BranchRun] {
        var runs: [Message.ID: BranchRun] = [:]
        var index = 0
        let calendar = Calendar.current
        while index < messages.count {
            guard let key = keys[index] else {
                index += 1
                continue
            }
            var audience = key.emails
            let start = index
            let startDay = calendar.startOfDay(for: messages[start].sentAt)
            var end = start + 1
            while end < messages.count,
                  let nextKey = keys[end],
                  calendar.startOfDay(for: messages[end].sentAt) == startDay,
                  continuesAudience(audience, next: nextKey.emails)
            {
                audience.formUnion(nextKey.emails)
                end += 1
            }
            var entries: [BranchEntry] = []
            for cursor in start..<end {
                let grouped = cursor > start && messages[cursor].from == messages[cursor - 1].from
                entries.append(BranchEntry(message: messages[cursor], grouped: grouped))
            }
            let first = messages[start]
            let runKey = AudienceKey(audience)
            runs[first.id] = BranchRun(
                id: first.id.uuidString,
                key: runKey,
                label: branchLabel(key: runKey, store: store),
                entries: entries,
                contents: entries.map { .message($0) }
            )
            index = end
        }
        return runs
    }

    /// Same side conversation when people are CC'd in (or dropped) without jumping to a disjoint subset.
    private static func continuesAudience(_ current: Set<String>, next: Set<String>) -> Bool {
        next.isSubset(of: current) || current.isSubset(of: next)
    }

    private static func branchKey(message: Message, room: Set<String>) -> AudienceKey? {
        let from = message.from.lowercased()
        let recips = Set(message.recipientEmails.map { $0.lowercased() })
        let others = room.subtracting([from])
        guard others.count >= 2 else { return nil }
        guard !others.isSubset(of: recips) else { return nil }
        var involved = recips
        involved.insert(from)
        return AudienceKey(involved)
    }

    private static func branchLabel(key: AudienceKey, store: any MailStore) -> String {
        let others = key.emails.filter { !store.isSelf($0) }.map { store.displayName(for: $0) }.sorted()
        let includesSelf = key.emails.contains { store.isSelf($0) }
        let names = (includesSelf ? ["You"] : []) + others
        switch names.count {
        case 0:
            return "Subset"
        case 1:
            return names[0] == "You" ? "You only" : names[0]
        case 2:
            return "\(names[0]) and \(names[1])"
        default:
            let head = names.dropLast().joined(separator: ", ")
            return "\(head), and \(names.last!)"
        }
    }
}
