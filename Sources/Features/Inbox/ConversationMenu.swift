import AppKit
import SwiftUI

enum ConversationMenuPlace: Equatable, Sendable {
    case header
    case list
}

struct ConversationMenuRequest: Equatable {
    var token: Int
    var conversationID: Conversation.ID
    var place: ConversationMenuPlace
}

enum ConversationActionsAnchorKind: Equatable, Sendable {
    case focusedRow
    case header
    case selectedRow
    case none
}

struct ConversationActionsAnchorInput: Equatable, Sendable {
    var focusedRow: Bool
    var focusInThread: Bool
    var typing: Bool
    var listRowVisible: Bool
    var headerAvailable: Bool
    var hasSelection: Bool
}

/// Same anchor rules as desktop `chooseConversationActionsAnchor`.
func chooseConversationActionsAnchor(_ input: ConversationActionsAnchorInput) -> ConversationActionsAnchorKind {
    if input.focusedRow { return .focusedRow }
    let preferHeader = input.headerAvailable && (!input.listRowVisible || (input.focusInThread && !input.typing))
    if preferHeader { return .header }
    if input.listRowVisible && input.hasSelection { return .selectedRow }
    if input.headerAvailable && input.hasSelection { return .header }
    return .none
}

enum MailFocusRegion: Equatable, Sendable {
    case conversationList
    case thread
}

struct MailFocusRegionMarker: NSViewRepresentable {
    var region: MailFocusRegion

    func makeNSView(context: Context) -> MailFocusRegionView {
        let view = MailFocusRegionView()
        view.region = region
        return view
    }

    func updateNSView(_ nsView: MailFocusRegionView, context: Context) {
        nsView.region = region
    }
}

final class MailFocusRegionView: NSView {
    var region: MailFocusRegion = .thread

    override func hitTest(_ point: NSPoint) -> NSView? { nil }
}

enum MailFocusProbe {
    @MainActor
    static func region(containing responder: NSResponder?) -> MailFocusRegion? {
        var current: NSResponder? = responder
        var hops = 0
        while let node = current, hops < 32 {
            if let view = node as? NSView {
                switch view.accessibilityIdentifier() {
                case "mail-focus-thread": return .thread
                case "mail-focus-list": return .conversationList
                default: break
                }
                if let region = marker(in: view, depth: 2) { return region }
                if let parent = view.superview {
                    for sibling in parent.subviews where sibling !== view {
                        if let region = marker(in: sibling, depth: 6) { return region }
                    }
                }
            }
            current = node.nextResponder
            hops += 1
        }
        return nil
    }

    private static func marker(in view: NSView, depth: Int) -> MailFocusRegion? {
        if let marker = view as? MailFocusRegionView { return marker.region }
        if depth <= 0 { return nil }
        for subview in view.subviews {
            if let region = marker(in: subview, depth: depth - 1) { return region }
        }
        return nil
    }
}

struct ConversationMenuAnchor: NSViewRepresentable {
    var id: Conversation.ID
    var place: ConversationMenuPlace

    func makeNSView(context: Context) -> ConversationMenuAnchorView {
        ConversationMenuAnchorView()
    }

    func updateNSView(_ nsView: ConversationMenuAnchorView, context: Context) {
        nsView.conversationID = id
        nsView.place = place
        ConversationMenuAnchors.register(nsView)
    }

    static func dismantleNSView(_ nsView: ConversationMenuAnchorView, coordinator: Coordinator) {
        ConversationMenuAnchors.unregister(nsView)
    }
}

final class ConversationMenuAnchorView: NSView {
    var conversationID: Conversation.ID?
    var place: ConversationMenuPlace = .list

    override var acceptsFirstResponder: Bool { true }

    override func hitTest(_ point: NSPoint) -> NSView? { nil }
}

@MainActor
enum ConversationMenuAnchors {
    private static var headers: [Conversation.ID: WeakAnchor] = [:]
    private static var rows: [Conversation.ID: WeakAnchor] = [:]

    static func register(_ view: ConversationMenuAnchorView) {
        guard let id = view.conversationID else { return }
        let box = WeakAnchor(view)
        switch view.place {
        case .header: headers[id] = box
        case .list: rows[id] = box
        }
    }

    static func unregister(_ view: ConversationMenuAnchorView) {
        guard let id = view.conversationID else { return }
        switch view.place {
        case .header:
            if headers[id]?.view === view { headers[id] = nil }
        case .list:
            if rows[id]?.view === view { rows[id] = nil }
        }
    }

    static func view(id: Conversation.ID, place: ConversationMenuPlace) -> NSView? {
        let box = place == .header ? headers[id] : rows[id]
        return box?.view
    }
}

private final class WeakAnchor {
    weak var view: NSView?
    init(_ view: NSView) { self.view = view }
}

struct ConversationMenuEntry: Identifiable {
    var id: String
    var title: String = ""
    var destructive = false
    var disabled = false
    var divider = false
    var label: GmailLabel?
    var checked = false
    var children: [ConversationMenuEntry] = []
    var hotkey: HotkeyAction?
    var perform: @MainActor () -> Void = { @MainActor in }
}

@MainActor
enum ConversationActions {
    static func entries(
        for conversation: Conversation,
        appState: AppState,
        preferences: AppPreferences
    ) -> [ConversationMenuEntry] {
        var entries: [ConversationMenuEntry] = []
        entries.append(ConversationMenuEntry(
            id: "pin",
            title: conversation.isPinned ? "Unpin" : "Pin"
        ) {
            appState.setConversationPinned(conversation.id, pinned: !conversation.isPinned)
        })
        if conversation.isFork {
            entries.append(ConversationMenuEntry(id: "merge", title: "Merge back into original thread") {
                appState.unforkConversation(conversation.id)
            })
        }
        let muted = preferences.isThreadMuted(conversation.id)
        entries.append(ConversationMenuEntry(
            id: "mute",
            title: muted ? "Unmute notifications" : "Mute notifications"
        ) {
            preferences.setThreadMuted(conversation.id, muted: !muted)
        })
        entries.append(ConversationMenuEntry(id: "div-actions", divider: true))
        entries.append(ConversationMenuEntry(
            id: "unread",
            title: "Mark as Unread",
            disabled: conversation.unread,
            hotkey: .markUnread
        ) {
            appState.markConversationUnread(conversation.id)
        })
        entries.append(ConversationMenuEntry(id: "rename", title: "Rename") {
            appState.beginRenaming(conversation.id)
        })
        if !appState.gmailLabels.isEmpty {
            let labels = appState.gmailLabels.map { label in
                ConversationMenuEntry(
                    id: "label-\(label.id)",
                    title: label.name,
                    label: label,
                    checked: conversation.userLabelIDs.contains(label.id)
                ) {
                    appState.toggleUserLabel(label.id, on: conversation.id)
                }
            }
            entries.append(ConversationMenuEntry(id: "label", title: "Label", children: labels))
        }
        if conversation.localTitle?.isEmpty == false {
            entries.append(ConversationMenuEntry(id: "reset-title", title: "Reset to Subject") {
                appState.renameConversation(conversation.id, title: nil)
            })
        }
        entries.append(ConversationMenuEntry(id: "div-mailbox", divider: true))
        if conversation.mailbox == .inbox || conversation.mailbox == .sent {
            entries.append(ConversationMenuEntry(id: "archive", title: "Archive") {
                appState.archiveConversation(conversation.id)
            })
        }
        if conversation.mailbox == .spam {
            entries.append(ConversationMenuEntry(id: "not-spam", title: "Not Spam") {
                appState.setSpam(conversation.id, spam: false)
            })
        } else if conversation.mailbox != .trash {
            entries.append(ConversationMenuEntry(id: "spam", title: "Move to Spam") {
                appState.setSpam(conversation.id, spam: true)
            })
        }
        entries.append(ConversationMenuEntry(id: "div-delete", divider: true))
        entries.append(ConversationMenuEntry(
            id: "delete",
            title: conversation.mailbox == .trash ? "Delete Forever" : "Delete",
            destructive: true
        ) {
            appState.deleteConversation(conversation.id)
        })
        return entries
    }
}

struct ConversationActionsMenu: View {
    @Environment(AppState.self) private var appState
    @Environment(AppPreferences.self) private var preferences
    let conversation: Conversation

    var body: some View {
        ConversationMenuEntryRows(
            entries: ConversationActions.entries(
                for: conversation,
                appState: appState,
                preferences: preferences
            )
        )
    }
}

private struct ConversationMenuEntryRows: View {
    var entries: [ConversationMenuEntry]

    var body: some View {
        ForEach(entries) { entry in
            ConversationMenuEntryRow(entry: entry)
        }
    }
}

private struct ConversationMenuEntryRow: View {
    @Environment(AppPreferences.self) private var preferences
    var entry: ConversationMenuEntry

    var body: some View {
        if entry.divider {
            Divider()
        } else if !entry.children.isEmpty {
            Menu(entry.title) {
                ConversationMenuEntryRows(entries: entry.children)
            }
        } else if let hotkey = entry.hotkey {
            actionButton.mailHotkey(hotkey, bindings: preferences.hotkeys)
        } else {
            actionButton
        }
    }

    private var actionButton: some View {
        Button(role: entry.destructive ? .destructive : nil) {
            entry.perform()
        } label: {
            if let label = entry.label {
                HStack {
                    LabelTagIcon(label: label)
                    Text(entry.title)
                    if entry.checked {
                        Image(systemName: "checkmark")
                    }
                }
            } else {
                Text(entry.title)
            }
        }
        .disabled(entry.disabled)
    }
}

@MainActor
enum ConversationMenuPresenter {
    static let actionsIdentifier = "conversation-actions"

    static func present(
        _ request: ConversationMenuRequest,
        appState: AppState,
        preferences: AppPreferences
    ) {
        guard let conversation = appState.store.conversation(id: request.conversationID) else { return }
        let entries = ConversationActions.entries(
            for: conversation,
            appState: appState,
            preferences: preferences
        )
        switch request.place {
        case .header:
            if let anchor = ConversationMenuAnchors.view(id: request.conversationID, place: .header),
               openSwiftUIMenu(near: anchor) {
                return
            }
            if let anchor = ConversationMenuAnchors.view(id: request.conversationID, place: .header) {
                pop(entries, from: anchor)
            }
        case .list:
            if let anchor = ConversationMenuAnchors.view(id: request.conversationID, place: .list) {
                // Stay inside this row. A wider walk can hit another row’s More button.
                if openSwiftUIMenu(near: anchor, maxHops: 4) { return }
                pop(entries, from: anchor)
                return
            }
            if let anchor = ConversationMenuAnchors.view(id: request.conversationID, place: .header),
               openSwiftUIMenu(near: anchor) {
                return
            }
            if let anchor = ConversationMenuAnchors.view(id: request.conversationID, place: .header) {
                pop(entries, from: anchor)
            }
        }
    }

    @discardableResult
    static func openSwiftUIMenu(near anchor: NSView, maxHops: Int = 12) -> Bool {
        guard let button = findActionsButton(near: anchor, maxHops: maxHops), button.menu != nil else { return false }
        button.performClick(nil)
        return true
    }

    static func pop(_ entries: [ConversationMenuEntry], from anchor: NSView) {
        let view = sizedAnchor(anchor)
        let menu = NSMenu()
        menu.autoenablesItems = false
        let box = ConversationMenuBox()
        append(entries, to: menu, box: box)
        let point = NSPoint(
            x: max(0, view.bounds.width - 8),
            y: view.isFlipped ? 4 : max(0, view.bounds.height - 4)
        )
        menu.popUp(positioning: nil, at: point, in: view)
        restoreFocus(to: view)
    }

    private static func restoreFocus(to view: NSView) {
        if let button = findActionsButton(near: view, maxHops: 4), button.window?.makeFirstResponder(button) == true {
            return
        }
        var current: NSView? = view
        var hops = 0
        while let candidate = current, hops < 12 {
            if candidate.acceptsFirstResponder, candidate.window?.makeFirstResponder(candidate) == true {
                return
            }
            current = candidate.superview
            hops += 1
        }
    }

    private static func findActionsButton(near anchor: NSView, maxHops: Int = 12) -> NSButton? {
        var current: NSView? = anchor
        var hops = 0
        while let view = current, hops < maxHops {
            if let button = actionsButton(in: view, depth: 10) { return button }
            current = view.superview
            hops += 1
        }
        return nil
    }

    private static func actionsButton(in view: NSView, depth: Int) -> NSButton? {
        if let button = view as? NSButton, isActionsButton(button) { return button }
        if view.accessibilityIdentifier() == actionsIdentifier {
            if let button = nearestButton(around: view) { return button }
        }
        if depth <= 0 { return nil }
        for subview in view.subviews {
            if let button = actionsButton(in: subview, depth: depth - 1) { return button }
        }
        return nil
    }

    private static func nearestButton(around view: NSView) -> NSButton? {
        if let button = view as? NSButton, isActionsButton(button) || button.menu != nil {
            return button
        }
        return firstButton(in: view, depth: 6)
    }

    private static func firstButton(in view: NSView, depth: Int) -> NSButton? {
        if let button = view as? NSButton { return button }
        if depth <= 0 { return nil }
        for subview in view.subviews {
            if let button = firstButton(in: subview, depth: depth - 1) { return button }
        }
        return nil
    }

    private static func isActionsButton(_ button: NSButton) -> Bool {
        if button.accessibilityIdentifier() == actionsIdentifier { return true }
        let label = button.accessibilityLabel() ?? ""
        if label == "Conversation actions" { return true }
        if button.toolTip?.hasPrefix("Conversation actions") == true { return true }
        return false
    }

    private static func sizedAnchor(_ view: NSView) -> NSView {
        if view.bounds.width > 8, view.bounds.height > 8 { return view }
        var current = view.superview
        var hops = 0
        while let candidate = current, hops < 6 {
            if candidate.bounds.width > 8, candidate.bounds.height > 8 { return candidate }
            current = candidate.superview
            hops += 1
        }
        return view
    }

    private static func append(_ entries: [ConversationMenuEntry], to menu: NSMenu, box: ConversationMenuBox) {
        for entry in entries {
            if entry.divider {
                menu.addItem(.separator())
                continue
            }
            if !entry.children.isEmpty {
                let item = NSMenuItem(title: entry.title, action: nil, keyEquivalent: "")
                let submenu = NSMenu()
                submenu.autoenablesItems = false
                append(entry.children, to: submenu, box: box)
                item.submenu = submenu
                menu.addItem(item)
                continue
            }
            let item = NSMenuItem(title: entry.title, action: nil, keyEquivalent: "")
            item.isEnabled = !entry.disabled
            if entry.checked { item.state = .on }
            if entry.destructive {
                item.attributedTitle = NSAttributedString(
                    string: entry.title,
                    attributes: [.foregroundColor: NSColor.systemRed]
                )
            }
            let action = ConversationMenuAction(entry.perform)
            box.actions.append(action)
            item.target = action
            item.action = #selector(ConversationMenuAction.fire(_:))
            menu.addItem(item)
        }
    }
}

private final class ConversationMenuBox {
    var actions: [ConversationMenuAction] = []
}

@MainActor
private final class ConversationMenuAction: NSObject {
    let run: @MainActor () -> Void

    init(_ run: @escaping @MainActor () -> Void) {
        self.run = run
    }

    @objc func fire(_ sender: Any?) {
        run()
    }
}
