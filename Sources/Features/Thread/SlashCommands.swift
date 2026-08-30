import AppKit
import SwiftUI

struct SlashSnippet: Identifiable, Codable, Hashable, Sendable {
    var id: UUID
    var trigger: String
    var html: String

    init(id: UUID = UUID(), trigger: String, html: String) {
        self.id = id
        self.trigger = SlashSnippet.normalizedTrigger(trigger)
        self.html = html
    }

    var slash: String { "/\(trigger)" }

    static func normalizedTrigger(_ raw: String) -> String {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let dropped = trimmed.hasPrefix("/") ? String(trimmed.dropFirst()) : trimmed
        return dropped.filter { $0.isLetter || $0.isNumber || $0 == "-" }
    }
}

struct SnippetMergeContext: Equatable {
    var recipient: Person? = nil
    var sender: Person? = nil
    var subject: String = ""

    static let empty = SnippetMergeContext()
}

enum SnippetMerge {
    static let insertTokens: [(label: String, token: String)] = [
        ("First name", "First Name"),
        ("Last name", "Last Name"),
        ("Name", "Name"),
        ("Email", "Email"),
        ("Title", "Title"),
        ("Company", "Company"),
        ("Phone", "Phone"),
        ("Me first", "Me First Name"),
        ("Me last", "Me Last Name"),
        ("Subject", "Subject"),
    ]

    static func expand(_ html: String, context: SnippetMergeContext) -> String {
        let attributed = NSMutableAttributedString(attributedString: MailComposeHTML.attributedString(fromHTML: html))
        guard attributed.length > 0 else { return html }
        let regex = try? NSRegularExpression(pattern: #"\{\{\s*([^}]+?)\s*\}\}"#)
        let matches = regex?.matches(
            in: attributed.string,
            range: NSRange(location: 0, length: attributed.length)
        ) ?? []
        for match in matches.reversed() {
            guard match.numberOfRanges >= 2 else { continue }
            let full = match.range
            let key = (attributed.string as NSString).substring(with: match.range(at: 1))
            var attrs = attributed.attributes(at: full.location, effectiveRange: nil)
            if let value = context.value(for: key) {
                attrs.removeValue(forKey: .backgroundColor)
                attributed.replaceCharacters(
                    in: full,
                    with: NSAttributedString(string: value, attributes: attrs)
                )
            } else {
                if let color = ComposeColorPreset.warn.foreground {
                    attrs[.foregroundColor] = color
                }
                if let fill = ComposeColorPreset.warn.background {
                    attrs[.backgroundColor] = fill
                }
                let token = (attributed.string as NSString).substring(with: full)
                attributed.replaceCharacters(
                    in: full,
                    with: NSAttributedString(string: token, attributes: attrs)
                )
            }
        }
        return MailComposeHTML.html(from: attributed)
    }
}

private extension SnippetMergeContext {
    func value(for rawKey: String) -> String? {
        let key = Self.normalize(rawKey)
        if key.hasPrefix("me.") {
            return field(Self.stripPrefix(key, "me."), of: sender)
        }
        if key.hasPrefix("me_") {
            return field(Self.stripPrefix(key, "me_"), of: sender)
        }
        if key == "subject" {
            let trimmed = subject.trimmingCharacters(in: .whitespacesAndNewlines)
            return trimmed.isEmpty ? nil : trimmed
        }
        return field(key, of: recipient)
    }

    func field(_ key: String, of person: Person?) -> String? {
        guard let person else { return nil }
        let names = Person.mergedNameParts(person)
        switch key {
        case "first_name", "firstname", "first", "fname":
            return names.first
        case "last_name", "lastname", "last", "lname":
            return names.last
        case "name", "full_name", "fullname":
            if let first = names.first, let last = names.last {
                return "\(first) \(last)"
            }
            return names.first
        case "email":
            let email = person.email.trimmingCharacters(in: .whitespacesAndNewlines)
            return email.contains("@") ? email : nil
        case "title", "job", "job_title":
            return Self.nonEmpty(person.title)
        case "company", "org", "organization":
            return Self.nonEmpty(person.company)
        case "phone", "tel":
            return Self.nonEmpty(person.phone)
        case "website", "url", "web":
            return Self.nonEmpty(person.website)
        case "address":
            return Self.nonEmpty(person.address)
        case "initials":
            return Self.nonEmpty(person.initials)
        default:
            return nil
        }
    }

    static func normalize(_ raw: String) -> String {
        raw.trimmingCharacters(in: .whitespacesAndNewlines)
            .lowercased()
            .replacingOccurrences(of: " ", with: "_")
            .replacingOccurrences(of: "-", with: "_")
    }

    static func stripPrefix(_ key: String, _ prefix: String) -> String {
        String(key.dropFirst(prefix.count))
    }

    static func nonEmpty(_ value: String) -> String? {
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }
}

extension Person {
    static func mergedNameParts(_ person: Person) -> (first: String?, last: String?) {
        let trimmed = person.name.trimmingCharacters(in: .whitespacesAndNewlines)
        let local = person.email.split(separator: "@").first.map(String.init) ?? ""
        guard !trimmed.isEmpty, !trimmed.contains("@") else { return (nil, nil) }
        if trimmed.caseInsensitiveCompare(local) == .orderedSame { return (nil, nil) }
        let compactLocal = local.replacingOccurrences(of: ".", with: "")
            .replacingOccurrences(of: "_", with: "")
            .replacingOccurrences(of: "-", with: "")
        let compactName = trimmed.replacingOccurrences(of: ".", with: "")
            .replacingOccurrences(of: "_", with: "")
            .replacingOccurrences(of: "-", with: "")
            .replacingOccurrences(of: " ", with: "")
        if compactName.caseInsensitiveCompare(compactLocal) == .orderedSame {
            return (nil, nil)
        }
        if trimmed.contains("."), !trimmed.contains(" ") {
            return (nil, nil)
        }
        let parts = trimmed.split { $0.isWhitespace }.map(String.init).filter { !$0.isEmpty }
        guard let first = parts.first else { return (nil, nil) }
        if parts.count == 1 {
            return (pretty(first), nil)
        }
        return (pretty(first), pretty(parts.dropFirst().joined(separator: " ")))
    }

    private static func pretty(_ value: String) -> String {
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return trimmed }
        let letters = trimmed.filter(\.isLetter)
        let allLower = letters.allSatisfy(\.isLowercase)
        let allUpper = letters.allSatisfy(\.isUppercase)
        if allLower || allUpper {
            return trimmed.prefix(1).uppercased() + trimmed.dropFirst().lowercased()
        }
        return trimmed
    }
}

enum SlashPayload: Equatable {
    case quoteLast
    case quote(email: String)
    case unquote
    case solo(Person)
    case all
    case label(GmailLabel)
    case snippet(String)
    case draftReply
}

struct SlashMenuItem: Identifiable, Equatable {
    var id: String
    var title: String
    var subtitle: String
    var symbol: String
    var payload: SlashPayload
}

enum SlashCatalog {
    static let reserved = Set(["quote", "unquote", "solo", "all", "label", "draft"])

    static func query(in text: String, utf16Location: Int) -> (query: String, range: NSRange)? {
        let ns = text as NSString
        guard utf16Location >= 0, utf16Location <= ns.length else { return nil }
        let before = ns.substring(to: utf16Location)
        guard let start = slashStart(in: before) else { return nil }
        let after = before[before.index(after: start)...]
        if after.contains(where: { $0 == "\n" }) { return nil }
        let slashUTF16 = (String(before[..<start]) as NSString).length
        return (String(after), NSRange(location: slashUTF16, length: utf16Location - slashUTF16))
    }

    static func items(
        query: String,
        people: [Person],
        labels: [GmailLabel],
        snippets: [SlashSnippet],
        quoteAvailable: Bool,
        draftReplyAvailable: Bool = false
    ) -> [SlashMenuItem] {
        let parsed = parse(query)
        var items: [SlashMenuItem] = []
        let builtins = builtinTokens(quoteAvailable: quoteAvailable, draftReplyAvailable: draftReplyAvailable)
        let matching = builtins.filter { token in
            parsed.token.isEmpty || token.hasPrefix(parsed.token) || parsed.token.hasPrefix(token)
        }

        let focused = matching.count == 1 ? matching[0] : matching.first { $0 == parsed.token }

        if let focused, matching.count == 1 || parsed.token == focused {
            switch focused {
            case "quote" where quoteAvailable:
                items.append(contentsOf: quoteItems(query: parsed.rest, people: people))
            case "solo":
                items.append(contentsOf: soloItems(query: parsed.rest, people: people))
            case "label":
                items.append(contentsOf: labelItems(query: parsed.rest, labels: labels))
            case "unquote":
                items.append(unquoteItem)
            case "all":
                items.append(allItem)
            case "draft" where draftReplyAvailable:
                items.append(draftItem)
            default:
                break
            }
            if !items.isEmpty {
                items.append(contentsOf: snippetItems(token: parsed.token, rest: parsed.rest, snippets: snippets))
                return Array(dedupe(items).prefix(8))
            }
        }

        for token in matching where parsed.rest.isEmpty {
            switch token {
            case "quote" where quoteAvailable:
                items.append(
                    SlashMenuItem(
                        id: "quote",
                        title: "/quote",
                        subtitle: "Quote someone’s last message",
                        symbol: "text.quote",
                        payload: .quoteLast
                    )
                )
            case "unquote":
                items.append(unquoteItem)
            case "solo":
                items.append(
                    SlashMenuItem(
                        id: "solo",
                        title: "/solo",
                        subtitle: "Type a name — reply only to that person",
                        symbol: "person",
                        payload: .solo(Person.unknown(""))
                    )
                )
            case "all":
                items.append(allItem)
            case "draft" where draftReplyAvailable:
                items.append(draftItem)
            case "label":
                items.append(
                    SlashMenuItem(
                        id: "label",
                        title: "/label",
                        subtitle: "Type a label to apply on send",
                        symbol: "tag",
                        payload: .label(GmailLabel(id: "", name: "", type: "user"))
                    )
                )
            default:
                break
            }
        }
        items.append(contentsOf: snippetItems(token: parsed.token, rest: parsed.rest, snippets: snippets))
        return Array(dedupe(items).prefix(8))
    }

    static func canCommit(_ item: SlashMenuItem) -> Bool {
        switch item.payload {
        case .solo(let person):
            return person.email.contains("@")
        case .label(let label):
            return !label.name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        case .quoteLast, .quote:
            return true
        default:
            return true
        }
    }

    private static var unquoteItem: SlashMenuItem {
        SlashMenuItem(
            id: "unquote",
            title: "/unquote",
            subtitle: "Strip quoted blocks from this draft",
            symbol: "text.badge.minus",
            payload: .unquote
        )
    }

    private static var allItem: SlashMenuItem {
        SlashMenuItem(
            id: "all",
            title: "/all",
            subtitle: "Reply to everyone — undo /solo",
            symbol: "person.2",
            payload: .all
        )
    }

    private static var draftItem: SlashMenuItem {
        SlashMenuItem(
            id: "draft",
            title: "/draft",
            subtitle: "Write a reply with Apple Intelligence",
            symbol: "apple.intelligence",
            payload: .draftReply
        )
    }

    private static func builtinTokens(quoteAvailable: Bool, draftReplyAvailable: Bool) -> [String] {
        var tokens = ["unquote", "solo", "all", "label"]
        if quoteAvailable { tokens.insert("quote", at: 0) }
        if draftReplyAvailable { tokens.append("draft") }
        return tokens
    }

    private static func parse(_ query: String) -> (token: String, rest: String) {
        let trimmed = query.trimmingCharacters(in: .whitespaces)
        guard let space = trimmed.firstIndex(where: \.isWhitespace) else {
            return (trimmed.lowercased(), "")
        }
        let token = String(trimmed[..<space]).lowercased()
        let rest = String(trimmed[trimmed.index(after: space)...]).trimmingCharacters(in: .whitespaces)
        return (token, rest)
    }

    private static func quoteItems(query: String, people: [Person]) -> [SlashMenuItem] {
        var items: [SlashMenuItem] = []
        if query.isEmpty {
            items.append(
                SlashMenuItem(
                    id: "quote-last",
                    title: "/quote",
                    subtitle: "Last inbound message",
                    symbol: "text.quote",
                    payload: .quoteLast
                )
            )
        }
        let matches = PersonSearch.mentionMatches(query: stripAt(query), people: people)
        for person in matches {
            items.append(
                SlashMenuItem(
                    id: "quote-\(person.email)",
                    title: "/quote \(PersonSearch.mentionLabel(for: person))",
                    subtitle: person.email,
                    symbol: "text.quote",
                    payload: .quote(email: person.email)
                )
            )
        }
        return items
    }

    private static func soloItems(query: String, people: [Person]) -> [SlashMenuItem] {
        PersonSearch.mentionMatches(query: stripAt(query), people: people).map { person in
            SlashMenuItem(
                id: "solo-\(person.email)",
                title: "/solo \(PersonSearch.mentionLabel(for: person))",
                subtitle: "To \(person.email) only",
                symbol: "person",
                payload: .solo(person)
            )
        }
    }

    private static func labelItems(query: String, labels: [GmailLabel]) -> [SlashMenuItem] {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines)
        let key = q.lowercased()
        let matches = labels.filter { label in
            key.isEmpty || label.name.lowercased().contains(key)
        }
        var items = matches.prefix(7).map { label in
            SlashMenuItem(
                id: "label-\(label.id)",
                title: "/label \(label.name)",
                subtitle: "Apply on send",
                symbol: "tag",
                payload: .label(label)
            )
        }
        if !q.isEmpty, !matches.contains(where: { $0.name.lowercased() == key }) {
            items.insert(
                SlashMenuItem(
                    id: "label-new-\(key)",
                    title: "/label \(q)",
                    subtitle: "Create this Gmail label and apply on send",
                    symbol: "plus",
                    payload: .label(GmailLabel(id: "", name: q, type: "user"))
                ),
                at: 0
            )
        }
        return Array(items)
    }

    private static func snippetItems(token: String, rest: String, snippets: [SlashSnippet]) -> [SlashMenuItem] {
        guard rest.isEmpty else { return [] }
        return snippets.compactMap { snippet in
            guard !reserved.contains(snippet.trigger) else { return nil }
            if !token.isEmpty, !snippet.trigger.hasPrefix(token) { return nil }
            return SlashMenuItem(
                id: "snippet-\(snippet.id.uuidString)",
                title: snippet.slash,
                subtitle: snippetPreview(snippet.html),
                symbol: "text.alignleft",
                payload: .snippet(snippet.html)
            )
        }
    }

    private static func snippetPreview(_ html: String) -> String {
        let text = QuoteClipper.htmlToText(html)
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: "\n", with: " ")
        if text.isEmpty { return "Empty snippet" }
        if text.count <= 48 { return text }
        return String(text.prefix(45)) + "…"
    }

    private static func stripAt(_ query: String) -> String {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.hasPrefix("@") ? String(trimmed.dropFirst()) : trimmed
    }

    private static func slashStart(in before: String) -> String.Index? {
        var index = before.endIndex
        while index > before.startIndex {
            index = before.index(before: index)
            if before[index] == "\n" { return nil }
            if before[index] == "/" {
                if index == before.startIndex { return index }
                let previous = before[before.index(before: index)]
                if previous.isWhitespace || previous == "\n" { return index }
                return nil
            }
        }
        return nil
    }

    private static func dedupe(_ items: [SlashMenuItem]) -> [SlashMenuItem] {
        var seen = Set<String>()
        return items.filter { seen.insert($0.id).inserted }
    }
}

struct SlashPickerContent: View {
    var items: [SlashMenuItem]
    var highlight: Int
    var onPick: (SlashMenuItem) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(items.enumerated()), id: \.element.id) { index, item in
                Button {
                    onPick(item)
                } label: {
                    HStack(spacing: 8) {
                        Image(systemName: item.symbol)
                            .font(.system(size: 12, weight: .medium))
                            .foregroundStyle(.secondary)
                            .frame(width: 18)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(item.title)
                                .font(.callout)
                            Text(item.subtitle)
                                .font(.caption)
                                .foregroundStyle(.tertiary)
                                .lineLimit(1)
                        }
                        Spacer(minLength: 0)
                    }
                    .padding(.horizontal, 10)
                    .padding(.vertical, 6)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(index == highlight ? Color.accentColor.opacity(0.12) : Color.clear)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .focusable(false)
            }
        }
        .background(.background)
        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
        .overlay {
            RoundedRectangle(cornerRadius: 8, style: .continuous)
                .strokeBorder(Color.primary.opacity(0.08))
        }
        .shadow(color: Color.black.opacity(0.22), radius: 14, y: 6)
    }
}

struct ComposerPopupAnchor<Content: View>: NSViewRepresentable {
    var isOpen: Bool
    var contentID: String
    var minWidth: CGFloat = 280
    var content: Content

    func makeCoordinator() -> Coordinator {
        Coordinator(minWidth: minWidth)
    }

    func makeNSView(context: Context) -> NSView {
        NSView(frame: NSRect(x: 0, y: 0, width: 1, height: 1))
    }

    func updateNSView(_ nsView: NSView, context: Context) {
        context.coordinator.minWidth = minWidth
        context.coordinator.update(
            anchor: nsView,
            isOpen: isOpen,
            contentID: contentID,
            content: content
        )
    }

    static func dismantleNSView(_ nsView: NSView, coordinator: Coordinator) {
        coordinator.close()
    }

    @MainActor
    final class Coordinator {
        var minWidth: CGFloat
        private var panel: NSPanel?
        private var hosting: NSHostingView<Content>?
        private var frameObserver: NSObjectProtocol?
        private var moveObserver: NSObjectProtocol?
        private var resizeObserver: NSObjectProtocol?
        private var lastContentID = ""
        private var isShowing = false

        init(minWidth: CGFloat) {
            self.minWidth = minWidth
        }

        func update(anchor: NSView, isOpen: Bool, contentID: String, content: Content) {
            if !isOpen {
                if isShowing { close() }
                return
            }
            let changed = contentID != lastContentID
            lastContentID = contentID
            show(anchor: anchor, content: content, updateContent: changed || !isShowing)
        }

        func close() {
            isShowing = false
            lastContentID = ""
            if let observer = frameObserver {
                NotificationCenter.default.removeObserver(observer)
                frameObserver = nil
            }
            if let observer = moveObserver {
                NotificationCenter.default.removeObserver(observer)
                moveObserver = nil
            }
            if let observer = resizeObserver {
                NotificationCenter.default.removeObserver(observer)
                resizeObserver = nil
            }
            if let panel {
                panel.orderOut(nil)
                panel.parent?.removeChildWindow(panel)
            }
        }

        private func show(anchor: NSView, content: Content, updateContent: Bool) {
            if let hosting {
                if updateContent {
                    hosting.rootView = content
                }
            } else {
                let hosting = NSHostingView(rootView: content)
                hosting.safeAreaRegions = []
                self.hosting = hosting
                let panel = NSPanel(
                    contentRect: NSRect(x: 0, y: 0, width: minWidth, height: 120),
                    styleMask: [.borderless, .nonactivatingPanel],
                    backing: .buffered,
                    defer: false
                )
                panel.isFloatingPanel = true
                panel.becomesKeyOnlyIfNeeded = true
                panel.hidesOnDeactivate = false
                panel.isOpaque = false
                panel.backgroundColor = .clear
                panel.hasShadow = true
                panel.level = .popUpMenu
                panel.isReleasedWhenClosed = false
                panel.contentView = hosting
                self.panel = panel
            }
            guard let panel, let window = anchor.window else { return }
            if panel.parent !== window {
                window.addChildWindow(panel, ordered: .above)
            }
            if !isShowing {
                panel.orderFront(nil)
                isShowing = true
                observe(anchor: anchor, window: window)
            }
            layout(anchor: anchor, measure: updateContent)
        }

        private func observe(anchor: NSView, window: NSWindow) {
            if frameObserver == nil {
                frameObserver = NotificationCenter.default.addObserver(
                    forName: NSView.frameDidChangeNotification,
                    object: anchor,
                    queue: .main
                ) { [weak self, weak anchor] _ in
                    guard let self, let anchor else { return }
                    Task { @MainActor in
                        self.layout(anchor: anchor, measure: false)
                    }
                }
            }
            if moveObserver == nil {
                moveObserver = NotificationCenter.default.addObserver(
                    forName: NSWindow.didMoveNotification,
                    object: window,
                    queue: .main
                ) { [weak self, weak anchor] _ in
                    guard let self, let anchor else { return }
                    Task { @MainActor in
                        self.layout(anchor: anchor, measure: false)
                    }
                }
            }
            if resizeObserver == nil {
                resizeObserver = NotificationCenter.default.addObserver(
                    forName: NSWindow.didResizeNotification,
                    object: window,
                    queue: .main
                ) { [weak self, weak anchor] _ in
                    guard let self, let anchor else { return }
                    Task { @MainActor in
                        self.layout(anchor: anchor, measure: false)
                    }
                }
            }
        }

        private func layout(anchor: NSView, measure: Bool) {
            guard let panel, let hosting, let window = anchor.window else { return }
            var size = panel.frame.size
            if measure {
                hosting.invalidateIntrinsicContentSize()
                hosting.layoutSubtreeIfNeeded()
                size = hosting.fittingSize
                size.width = max(size.width, minWidth)
                size.height = max(size.height, 44)
            }
            let local = anchor.convert(anchor.bounds, to: nil)
            let screen = window.convertToScreen(local)
            let origin = NSPoint(x: screen.minX, y: screen.maxY + 8)
            let frame = NSRect(origin: origin, size: size)
            if !panel.frame.equalTo(frame) {
                panel.setFrame(frame, display: false)
            }
        }
    }
}
