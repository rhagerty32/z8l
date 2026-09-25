import AppKit
import Carbon
import SwiftUI

enum MailHotkeyCommand: Equatable, Sendable {
    case sendDraft
    case attachFile
    case reply
    case replyAll
    case findInThread
    case findNext
    case findPrevious
}

enum HotkeyRecording {
    @MainActor static var isActive = false
}

enum HotkeySection: String, CaseIterable, Identifiable, Sendable {
    case composer
    case message
    case conversation
    case go
    case view

    var id: String { rawValue }

    var title: String {
        switch self {
        case .composer: "Composer"
        case .message: "Message"
        case .conversation: "Conversation"
        case .go: "Go"
        case .view: "View"
        }
    }

    var actions: [HotkeyAction] {
        HotkeyAction.allCases.filter { $0.section == self }
    }
}

enum HotkeyAction: String, CaseIterable, Identifiable, Sendable {
    case send
    case sendAlternate
    case insertNewline
    case attachFile
    case newMessage
    case cancelCompose
    case reply
    case replyAll
    case nextConversation
    case previousConversation
    case markUnread
    case openConversationMenu
    case searchMail
    case findInThread
    case findNext
    case findPrevious
    case goInbox
    case goSent
    case goDrafts
    case goTrash
    case toggleSidebar
    case toggleConversationList
    case toggleInspector
    case refresh

    var id: String { rawValue }

    var title: String {
        switch self {
        case .send: "Send"
        case .sendAlternate: "Send (alternate)"
        case .insertNewline: "Insert newline"
        case .attachFile: "Attach file"
        case .newMessage: "New message"
        case .cancelCompose: "Cancel compose"
        case .reply: "Reply"
        case .replyAll: "Reply all"
        case .nextConversation: "Next conversation"
        case .previousConversation: "Previous conversation"
        case .markUnread: "Mark as unread"
        case .openConversationMenu: "Conversation actions"
        case .searchMail: "Search mail"
        case .findInThread: "Find in thread"
        case .findNext: "Find next"
        case .findPrevious: "Find previous"
        case .goInbox: "Inbox"
        case .goSent: "Sent"
        case .goDrafts: "Drafts"
        case .goTrash: "Trash"
        case .toggleSidebar: "Toggle sidebar"
        case .toggleConversationList: "Toggle conversation list"
        case .toggleInspector: "Toggle inspector"
        case .refresh: "Refresh"
        }
    }

    var detail: String {
        switch self {
        case .send: "Send the draft from the composer."
        case .sendAlternate: "A second send shortcut, typically ⌘Return."
        case .insertNewline: "Insert a line break without sending."
        case .attachFile: "Attach files to the current draft."
        case .newMessage: "Start a new message."
        case .cancelCompose: "Close the new-message composer."
        case .reply: "Reply to the last sender."
        case .replyAll: "Reply to everyone on the thread."
        case .nextConversation: "Open the next thread in the list."
        case .previousConversation: "Open the previous thread in the list."
        case .markUnread: "Keep the current thread unread."
        case .openConversationMenu: "Open the actions menu for the selected or focused thread, from the list or the thread header."
        case .searchMail: "Focus the conversation list search."
        case .findInThread: "Search within the selected thread."
        case .findNext: "Jump to the next match in the thread."
        case .findPrevious: "Jump to the previous match in the thread."
        case .goInbox: "Show Inbox."
        case .goSent: "Show Sent."
        case .goDrafts: "Show Drafts."
        case .goTrash: "Show Trash."
        case .toggleSidebar: "Show or hide the mailbox sidebar."
        case .toggleConversationList: "Show or hide the conversation list."
        case .toggleInspector: "Show or hide the inspector."
        case .refresh: "Resync the current account."
        }
    }

    var section: HotkeySection {
        switch self {
        case .send, .sendAlternate, .insertNewline, .attachFile, .newMessage, .cancelCompose:
            .composer
        case .reply, .replyAll:
            .message
        case .nextConversation, .previousConversation, .markUnread, .openConversationMenu, .searchMail, .findInThread, .findNext, .findPrevious:
            .conversation
        case .goInbox, .goSent, .goDrafts, .goTrash:
            .go
        case .toggleSidebar, .toggleConversationList, .toggleInspector, .refresh:
            .view
        }
    }

    var isComposerScoped: Bool {
        switch self {
        case .send, .sendAlternate, .insertNewline: true
        default: false
        }
    }

    var defaultChord: HotkeyChord {
        switch self {
        case .send: .special("return")
        case .sendAlternate: .special("return", .command)
        case .insertNewline: .special("return", .shift)
        case .attachFile: .character("a", [.command, .shift])
        case .newMessage: .character("n", .command)
        case .cancelCompose: .special("escape")
        case .reply: .character("r", .command)
        case .replyAll: .character("r", [.command, .shift])
        case .nextConversation: .special("downArrow", .command)
        case .previousConversation: .special("upArrow", .command)
        case .markUnread: .character("u", [.command, .shift])
        case .openConversationMenu: .character(".", [])
        case .searchMail: .character("k", .command)
        case .findInThread: .character("f", .command)
        case .findNext: .character("g", .command)
        case .findPrevious: .character("g", [.command, .shift])
        case .goInbox: .character("1", .command)
        case .goSent: .character("2", .command)
        case .goDrafts: .character("3", .command)
        case .goTrash: .character("4", .command)
        case .toggleSidebar: .character("s", [.command, .control])
        case .toggleConversationList: .character("l", [.command, .control])
        case .toggleInspector: .character("i", [.command, .shift])
        case .refresh: .character("r", [.command, .option])
        }
    }
}

struct HotkeyModifiers: OptionSet, Hashable, Sendable {
    let rawValue: Int

    static let command = Self(rawValue: 1 << 0)
    static let shift = Self(rawValue: 1 << 1)
    static let option = Self(rawValue: 1 << 2)
    static let control = Self(rawValue: 1 << 3)

    var eventModifiers: SwiftUI.EventModifiers {
        var result: SwiftUI.EventModifiers = []
        if contains(.command) { result.insert(.command) }
        if contains(.shift) { result.insert(.shift) }
        if contains(.option) { result.insert(.option) }
        if contains(.control) { result.insert(.control) }
        return result
    }

    var symbols: String {
        var parts: [String] = []
        if contains(.control) { parts.append("⌃") }
        if contains(.option) { parts.append("⌥") }
        if contains(.shift) { parts.append("⇧") }
        if contains(.command) { parts.append("⌘") }
        return parts.joined()
    }

    init(rawValue: Int) {
        self.rawValue = rawValue
    }

    init(_ modifiers: SwiftUI.EventModifiers) {
        var raw = 0
        if modifiers.contains(.command) { raw |= Self.command.rawValue }
        if modifiers.contains(.shift) { raw |= Self.shift.rawValue }
        if modifiers.contains(.option) { raw |= Self.option.rawValue }
        if modifiers.contains(.control) { raw |= Self.control.rawValue }
        self.rawValue = raw
    }

    init(_ flags: NSEvent.ModifierFlags) {
        var raw = 0
        if flags.contains(.command) { raw |= Self.command.rawValue }
        if flags.contains(.shift) { raw |= Self.shift.rawValue }
        if flags.contains(.option) { raw |= Self.option.rawValue }
        if flags.contains(.control) { raw |= Self.control.rawValue }
        self.rawValue = raw
    }
}

struct HotkeyChord: Hashable, Codable, Sendable {
    var key: String
    var modifiers: HotkeyModifiers

    static let unbound = HotkeyChord(key: "", modifiers: [])

    var isUnbound: Bool { key.isEmpty }

    var isMenuEligible: Bool {
        !isUnbound && (modifiers.contains(.command) || modifiers.contains(.control))
    }

    var display: String {
        if isUnbound { return "None" }
        return modifiers.symbols + Self.symbol(for: key)
    }

    var keyEquivalent: KeyEquivalent? {
        switch key {
        case "": return nil
        case "return": return .return
        case "escape": return .escape
        case "delete": return .delete
        case "deleteForward": return .deleteForward
        case "tab": return .tab
        case "space": return .space
        case "upArrow": return .upArrow
        case "downArrow": return .downArrow
        case "leftArrow": return .leftArrow
        case "rightArrow": return .rightArrow
        case "home": return .home
        case "end": return .end
        case "pageUp": return .pageUp
        case "pageDown": return .pageDown
        default:
            guard let character = key.first, key.count == 1 else { return nil }
            return KeyEquivalent(character)
        }
    }

    var eventModifiers: SwiftUI.EventModifiers { modifiers.eventModifiers }

    init(key: String, modifiers: HotkeyModifiers) {
        self.key = key
        self.modifiers = modifiers
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        key = try container.decode(String.self, forKey: .key)
        modifiers = HotkeyModifiers(rawValue: try container.decode(Int.self, forKey: .modifiers))
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(key, forKey: .key)
        try container.encode(modifiers.rawValue, forKey: .modifiers)
    }

    static func special(_ key: String, _ modifiers: HotkeyModifiers = []) -> HotkeyChord {
        HotkeyChord(key: key, modifiers: modifiers)
    }

    static func character(_ key: String, _ modifiers: HotkeyModifiers) -> HotkeyChord {
        HotkeyChord(key: key, modifiers: modifiers)
    }

    init?(event: NSEvent) {
        let code = Int(event.keyCode)
        if Self.modifierKeyCodes.contains(code) { return nil }
        guard let key = Self.key(fromEvent: event) else { return nil }
        self.key = key
        self.modifiers = HotkeyModifiers(event.modifierFlags)
    }

    init?(press: KeyPress) {
        let key: String
        if press.key == .return || press.characters == "\r" || press.characters == "\n" {
            key = "return"
        } else if press.key == .escape || press.characters == "\u{1b}" {
            key = "escape"
        } else if press.key == .tab || press.characters == "\t" {
            key = "tab"
        } else if press.key == .space || press.characters == " " {
            key = "space"
        } else if press.key == .delete {
            key = "delete"
        } else if press.key == .deleteForward {
            key = "deleteForward"
        } else if press.key == .upArrow {
            key = "upArrow"
        } else if press.key == .downArrow {
            key = "downArrow"
        } else if press.key == .leftArrow {
            key = "leftArrow"
        } else if press.key == .rightArrow {
            key = "rightArrow"
        } else {
            let trimmed = press.characters.lowercased()
            guard let first = trimmed.first, !trimmed.isEmpty else { return nil }
            key = String(first)
        }
        self.key = key
        var mods = HotkeyModifiers(press.modifiers)
        mods.formUnion(HotkeyModifiers(NSEvent.modifierFlags))
        self.modifiers = mods
    }

    private enum CodingKeys: String, CodingKey {
        case key
        case modifiers
    }

    private static let modifierKeyCodes: Set<Int> = [
        kVK_Command, kVK_RightCommand,
        kVK_Shift, kVK_RightShift,
        kVK_Option, kVK_RightOption,
        kVK_Control, kVK_RightControl,
        kVK_Function,
        kVK_CapsLock,
    ]

    private static let namedKeys: [Int: String] = [
        kVK_Return: "return",
        kVK_ANSI_KeypadEnter: "return",
        kVK_Escape: "escape",
        kVK_Delete: "delete",
        kVK_ForwardDelete: "deleteForward",
        kVK_Tab: "tab",
        kVK_Space: "space",
        kVK_UpArrow: "upArrow",
        kVK_DownArrow: "downArrow",
        kVK_LeftArrow: "leftArrow",
        kVK_RightArrow: "rightArrow",
        kVK_Home: "home",
        kVK_End: "end",
        kVK_PageUp: "pageUp",
        kVK_PageDown: "pageDown",
        kVK_ANSI_KeypadDecimal: ".",
        kVK_ANSI_KeypadMultiply: "*",
        kVK_ANSI_KeypadPlus: "+",
        kVK_ANSI_KeypadMinus: "-",
        kVK_ANSI_KeypadDivide: "/",
        kVK_ANSI_Keypad0: "0",
        kVK_ANSI_Keypad1: "1",
        kVK_ANSI_Keypad2: "2",
        kVK_ANSI_Keypad3: "3",
        kVK_ANSI_Keypad4: "4",
        kVK_ANSI_Keypad5: "5",
        kVK_ANSI_Keypad6: "6",
        kVK_ANSI_Keypad7: "7",
        kVK_ANSI_Keypad8: "8",
        kVK_ANSI_Keypad9: "9",
        kVK_ANSI_A: "a",
        kVK_ANSI_B: "b",
        kVK_ANSI_C: "c",
        kVK_ANSI_D: "d",
        kVK_ANSI_E: "e",
        kVK_ANSI_F: "f",
        kVK_ANSI_G: "g",
        kVK_ANSI_H: "h",
        kVK_ANSI_I: "i",
        kVK_ANSI_J: "j",
        kVK_ANSI_K: "k",
        kVK_ANSI_L: "l",
        kVK_ANSI_M: "m",
        kVK_ANSI_N: "n",
        kVK_ANSI_O: "o",
        kVK_ANSI_P: "p",
        kVK_ANSI_Q: "q",
        kVK_ANSI_R: "r",
        kVK_ANSI_S: "s",
        kVK_ANSI_T: "t",
        kVK_ANSI_U: "u",
        kVK_ANSI_V: "v",
        kVK_ANSI_W: "w",
        kVK_ANSI_X: "x",
        kVK_ANSI_Y: "y",
        kVK_ANSI_Z: "z",
        kVK_ANSI_0: "0",
        kVK_ANSI_1: "1",
        kVK_ANSI_2: "2",
        kVK_ANSI_3: "3",
        kVK_ANSI_4: "4",
        kVK_ANSI_5: "5",
        kVK_ANSI_6: "6",
        kVK_ANSI_7: "7",
        kVK_ANSI_8: "8",
        kVK_ANSI_9: "9",
        kVK_ANSI_Minus: "-",
        kVK_ANSI_Equal: "=",
        kVK_ANSI_LeftBracket: "[",
        kVK_ANSI_RightBracket: "]",
        kVK_ANSI_Backslash: "\\",
        kVK_ANSI_Semicolon: ";",
        kVK_ANSI_Quote: "'",
        kVK_ANSI_Comma: ",",
        kVK_ANSI_Period: ".",
        kVK_ANSI_Slash: "/",
        kVK_ANSI_Grave: "`",
    ]

    private static func key(fromEvent event: NSEvent) -> String? {
        let code = Int(event.keyCode)
        if let named = namedKeys[code] {
            return named
        }
        let chars = event.charactersIgnoringModifiers?.lowercased() ?? ""
        guard let first = chars.first, first.isASCII, !first.isWhitespace else { return nil }
        if first == "\u{7f}" { return "delete" }
        return String(first)
    }

    private static func symbol(for key: String) -> String {
        switch key {
        case "return": "↩"
        case "escape": "⎋"
        case "delete": "⌫"
        case "deleteForward": "⌦"
        case "tab": "⇥"
        case "space": "Space"
        case "upArrow": "↑"
        case "downArrow": "↓"
        case "leftArrow": "←"
        case "rightArrow": "→"
        case "home": "↖"
        case "end": "↘"
        case "pageUp": "⇞"
        case "pageDown": "⇟"
        default: key.uppercased()
        }
    }
}

struct HotkeyBindings: Codable, Equatable, Sendable {
    var overrides: [String: HotkeyChord] = [:]

    func chord(for action: HotkeyAction) -> HotkeyChord? {
        if let stored = overrides[action.rawValue] {
            return stored.isUnbound ? nil : stored
        }
        return action.defaultChord
    }

    func display(for action: HotkeyAction) -> String {
        chord(for: action)?.display ?? "None"
    }

    func isCustomized(_ action: HotkeyAction) -> Bool {
        overrides[action.rawValue] != nil
    }

    func conflict(for action: HotkeyAction) -> HotkeyAction? {
        guard let chord = chord(for: action) else { return nil }
        return HotkeyAction.allCases.first { other in
            other != action && self.chord(for: other) == chord
        }
    }

    func matches(_ action: HotkeyAction, _ chord: HotkeyChord) -> Bool {
        self.chord(for: action) == chord
    }

    func action(matching chord: HotkeyChord) -> HotkeyAction? {
        HotkeyAction.allCases.first { matches($0, chord) }
    }

    var menuSendAction: HotkeyAction {
        if let chord = chord(for: .send), chord.isMenuEligible {
            return .send
        }
        return .sendAlternate
    }

    mutating func assign(_ chord: HotkeyChord, to action: HotkeyAction) -> HotkeyAction? {
        var displaced: HotkeyAction?
        for other in HotkeyAction.allCases where other != action {
            if self.chord(for: other) == chord {
                overrides[other.rawValue] = .unbound
                displaced = other
            }
        }
        if chord == action.defaultChord {
            overrides[action.rawValue] = nil
        } else {
            overrides[action.rawValue] = chord
        }
        return displaced
    }

    mutating func reset(_ action: HotkeyAction) {
        overrides[action.rawValue] = nil
    }

    mutating func resetAll() {
        overrides.removeAll()
    }
}

@MainActor
enum HotkeyRouter {
    static func perform(_ action: HotkeyAction, appState: AppState, preferences: AppPreferences) {
        switch action {
        case .send, .sendAlternate, .insertNewline:
            break
        case .attachFile:
            appState.issue(.attachFile)
        case .newMessage:
            if appState.hasAccounts {
                appState.beginCompose()
            }
        case .cancelCompose:
            appState.cancelCompose()
        case .reply:
            if appState.selectedConversation != nil, !appState.isComposing {
                appState.issue(.reply)
            }
        case .replyAll:
            if appState.selectedConversation != nil, !appState.isComposing {
                appState.issue(.replyAll)
            }
        case .nextConversation:
            appState.selectAdjacentConversation(offset: 1)
        case .previousConversation:
            appState.selectAdjacentConversation(offset: -1)
        case .markUnread:
            appState.markSelectedUnread()
        case .openConversationMenu:
            Self.openConversationMenu(appState: appState, preferences: preferences, requireMailWindow: false)
        case .searchMail:
            preferences.conversationListOpen = true
            appState.focusSearch()
        case .findInThread:
            if appState.selectedConversation != nil, !appState.isComposing {
                appState.issue(.findInThread)
            }
        case .findNext:
            if appState.selectedConversation != nil, !appState.isComposing {
                appState.issue(.findNext)
            }
        case .findPrevious:
            if appState.selectedConversation != nil, !appState.isComposing {
                appState.issue(.findPrevious)
            }
        case .goInbox:
            appState.selectInboxTab(.primary)
        case .goSent:
            if preferences.legacySentMailbox {
                appState.selectMailbox(.sent)
            }
        case .goDrafts:
            appState.selectMailbox(.drafts)
        case .goTrash:
            appState.selectMailbox(.trash)
        case .toggleSidebar:
            preferences.sidebarOpen.toggle()
        case .toggleConversationList:
            preferences.conversationListOpen.toggle()
        case .toggleInspector:
            preferences.inspectorOpen.toggle()
        case .refresh:
            appState.refreshCurrentAccount()
        }
    }

    /// Period opens the same actions as ConversationActionsMenu.
    /// A focused list uses that row’s overflow More control; the thread, or a hidden list, uses the header More control.
    @discardableResult
    static func openConversationMenu(
        appState: AppState,
        preferences: AppPreferences,
        requireMailWindow: Bool
    ) -> Bool {
        if requireMailWindow {
            guard NSApp.keyWindow?.isMainWindow == true else { return false }
        }
        let selected = appState.selectedConversation
        let listOpen = preferences.conversationListOpen
        let selectedInList = selected.map { conversation in
            appState.navigableConversations.contains { $0.id == conversation.id }
        } ?? false
        let region = MailFocusProbe.region(containing: NSApp.keyWindow?.firstResponder)
        let choice = chooseConversationActionsAnchor(ConversationActionsAnchorInput(
            focusedRow: region == .conversationList && listOpen && selected != nil,
            focusInThread: region == .thread,
            typing: false,
            listRowVisible: listOpen && selectedInList,
            headerAvailable: selected != nil && !appState.isComposing,
            hasSelection: selected != nil
        ))
        guard let id = selected?.id else { return false }
        switch choice {
        case .focusedRow, .selectedRow:
            appState.requestConversationMenu(id: id, place: .list)
            return true
        case .header:
            appState.requestConversationMenu(id: id, place: .header)
            return true
        case .none:
            return false
        }
    }
}

struct HotkeyEventSnapshot: Sendable {
    var isRepeat: Bool
    var keyCode: Int
    var modifiersEmpty: Bool
    var chord: HotkeyChord?

    init(_ event: NSEvent) {
        isRepeat = event.isARepeat
        keyCode = Int(event.keyCode)
        modifiersEmpty = event.modifierFlags.intersection([.command, .shift, .option, .control]).isEmpty
        chord = HotkeyChord(event: event)
    }
}

final class HotkeyMonitor: @unchecked Sendable {
    static let shared = HotkeyMonitor()

    private var monitor: Any?
    private var appState: AppState?
    private var preferences: AppPreferences?

    @MainActor
    func attach(appState: AppState, preferences: AppPreferences) {
        self.appState = appState
        self.preferences = preferences
        guard monitor == nil else { return }
        monitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { event in
            HotkeyMonitor.shared.consume(HotkeyEventSnapshot(event)) ? nil : event
        }
    }

    @MainActor
    func detach() {
        if let monitor {
            NSEvent.removeMonitor(monitor)
        }
        monitor = nil
    }

    private func consume(_ snapshot: HotkeyEventSnapshot) -> Bool {
        MainActor.assumeIsolated {
            handle(snapshot)
        }
    }

    @MainActor
    private func handle(_ snapshot: HotkeyEventSnapshot) -> Bool {
        if HotkeyRecording.isActive { return false }
        if snapshot.isRepeat { return false }
        guard let chord = snapshot.chord else { return false }
        guard let appState, let preferences else { return false }
        if let action = preferences.hotkeys.action(matching: chord) {
            if action.isComposerScoped { return false }
            switch action {
            case .searchMail, .findInThread, .findNext, .findPrevious:
                HotkeyRouter.perform(action, appState: appState, preferences: preferences)
                return true
            default:
                break
            }
            if chord.isMenuEligible { return false }
            if action == .cancelCompose {
                guard appState.isComposing else { return false }
                HotkeyRouter.perform(action, appState: appState, preferences: preferences)
                return true
            }
            if action == .openConversationMenu, isReadingThreadText {
                return HotkeyRouter.openConversationMenu(
                    appState: appState,
                    preferences: preferences,
                    requireMailWindow: true
                )
            }
            if isEditingText { return false }
            if action == .openConversationMenu {
                return HotkeyRouter.openConversationMenu(
                    appState: appState,
                    preferences: preferences,
                    requireMailWindow: true
                )
            }
            HotkeyRouter.perform(action, appState: appState, preferences: preferences)
            return true
        }
        if let labelID = preferences.labelID(matching: chord) {
            if chord.isMenuEligible { return false }
            if isEditingText { return false }
            appState.toggleUserLabel(labelID, on: appState.selectedConversationID)
            return true
        }
        return false
    }

    @MainActor
    private var isEditingText: Bool {
        guard let responder = NSApp.keyWindow?.firstResponder else { return false }
        return responder is NSTextView || responder is NSTextField || responder is NSText
    }

    /// Message bodies are non-editable text views. Period still opens conversation actions there.
    @MainActor
    private var isReadingThreadText: Bool {
        guard let text = NSApp.keyWindow?.firstResponder as? NSTextView else { return false }
        return !text.isEditable
    }
}

struct HotkeyMonitorInstaller: View {
    @Environment(AppState.self) private var appState
    @Environment(AppPreferences.self) private var preferences

    var body: some View {
        Color.clear
            .frame(width: 0, height: 0)
            .accessibilityHidden(true)
            .onAppear {
                HotkeyMonitor.shared.attach(appState: appState, preferences: preferences)
            }
    }
}

extension View {
    @ViewBuilder
    func mailHotkey(_ action: HotkeyAction, bindings: HotkeyBindings) -> some View {
        if let chord = bindings.chord(for: action),
           chord.isMenuEligible,
           let equivalent = chord.keyEquivalent {
            keyboardShortcut(equivalent, modifiers: chord.eventModifiers)
        } else {
            self
        }
    }

    @ViewBuilder
    func mailLabelHotkey(_ label: GmailLabel, preferences: AppPreferences) -> some View {
        if let chord = preferences.labelHotkey(for: label.id),
           chord.isMenuEligible,
           let equivalent = chord.keyEquivalent {
            keyboardShortcut(equivalent, modifiers: chord.eventModifiers)
        } else {
            self
        }
    }
}

final class HotkeyCaptureSession: @unchecked Sendable {
    var onChord: (@MainActor (HotkeyChord) -> Void)?
    var onCancel: (@MainActor () -> Void)?
    var onReset: (@MainActor () -> Void)?
    private var monitor: Any?

    func start() {
        monitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
            self?.interpret(HotkeyEventSnapshot(event))
            return nil
        }
    }

    func stop() {
        if let monitor {
            NSEvent.removeMonitor(monitor)
        }
        monitor = nil
    }

    private func interpret(_ snapshot: HotkeyEventSnapshot) {
        MainActor.assumeIsolated {
            if snapshot.isRepeat { return }
            if snapshot.keyCode == kVK_Escape, snapshot.modifiersEmpty {
                onCancel?()
                return
            }
            if snapshot.keyCode == kVK_Delete || snapshot.keyCode == kVK_ForwardDelete, snapshot.modifiersEmpty {
                onReset?()
                return
            }
            if let chord = snapshot.chord {
                onChord?(chord)
            }
        }
    }
}

struct HotkeyCaptureMonitor: View {
    var onChord: @MainActor (HotkeyChord) -> Void
    var onCancel: @MainActor () -> Void
    var onReset: @MainActor () -> Void
    @State private var session = HotkeyCaptureSession()

    var body: some View {
        Color.clear
            .frame(width: 0, height: 0)
            .accessibilityHidden(true)
            .onAppear {
                session.onChord = onChord
                session.onCancel = onCancel
                session.onReset = onReset
                session.start()
            }
            .onDisappear {
                session.stop()
            }
    }
}
