import Foundation

enum Mailbox: String, CaseIterable, Identifiable, Hashable, Sendable {
    case inbox
    case sent
    case drafts
    case trash
    case spam

    var id: String { rawValue }

    static var folders: [Mailbox] { [.inbox, .sent, .drafts, .trash] }

    var title: String {
        switch self {
        case .inbox: "Inbox"
        case .sent: "Sent"
        case .drafts: "Drafts"
        case .trash: "Trash"
        case .spam: "Spam"
        }
    }

    var symbol: String {
        switch self {
        case .inbox: "tray"
        case .sent: "paperplane"
        case .drafts: "doc"
        case .trash: "trash"
        case .spam: "xmark.bin"
        }
    }
}
