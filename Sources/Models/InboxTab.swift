import Foundation

enum InboxTab: String, CaseIterable, Identifiable, Hashable, Sendable {
    case primary
    case social
    case promotions
    case updates
    case forums
    case spam

    var id: String { rawValue }

    var title: String {
        switch self {
        case .primary: "Primary"
        case .social: "Social"
        case .promotions: "Promotions"
        case .updates: "Updates"
        case .forums: "Forums"
        case .spam: "Spam"
        }
    }

    var symbol: String {
        switch self {
        case .primary: "tray.full"
        case .social: "person.2"
        case .promotions: "tag"
        case .updates: "bell"
        case .forums: "bubble.left.and.bubble.right"
        case .spam: "xmark.bin"
        }
    }

    var mailbox: Mailbox {
        self == .spam ? .spam : .inbox
    }

    static var categories: [InboxTab] {
        [.primary, .social, .promotions, .updates, .forums]
    }

    static func from(labels: Set<String>) -> InboxTab? {
        if labels.contains("TRASH") || labels.contains("DRAFT") { return nil }
        if labels.contains("SPAM") { return .spam }
        if !labels.contains("INBOX") { return nil }
        if labels.contains("CATEGORY_SOCIAL") { return .social }
        if labels.contains("CATEGORY_PROMOTIONS") { return .promotions }
        if labels.contains("CATEGORY_UPDATES") { return .updates }
        if labels.contains("CATEGORY_FORUMS") { return .forums }
        return .primary
    }

    static func fromLatestMessage(labels: Set<String>, mailbox: Mailbox) -> InboxTab? {
        guard mailbox == .inbox else { return nil }
        var labels = labels
        labels.insert("INBOX")
        return from(labels: labels)
    }
}
