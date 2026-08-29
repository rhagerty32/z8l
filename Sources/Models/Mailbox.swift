import Foundation

enum Mailbox: String, CaseIterable, Identifiable, Hashable, Sendable {
    case inbox
    case sent
    case drafts
    case trash
    case spam
    case archive

    var id: String { rawValue }

    static var otherFolders: [Mailbox] { [.sent, .drafts, .spam, .trash] }

    static func sidebarFolders(includeSent: Bool) -> [Mailbox] {
        includeSent ? otherFolders : otherFolders.filter { $0 != .sent }
    }

    var title: String {
        switch self {
        case .inbox: "Inbox"
        case .sent: "Sent"
        case .drafts: "Drafts"
        case .trash: "Trash"
        case .spam: "Spam"
        case .archive: "Archive"
        }
    }

    var symbol: String {
        switch self {
        case .inbox: "tray"
        case .sent: "paperplane"
        case .drafts: "doc"
        case .trash: "trash"
        case .spam: "xmark.bin"
        case .archive: "archivebox"
        }
    }
}
