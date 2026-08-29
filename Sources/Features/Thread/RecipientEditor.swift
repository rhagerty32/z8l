import AppKit
import SwiftUI
import UniformTypeIdentifiers

enum PersonSearch {
    static func ranked(query: String, people: [Person], excluding: Set<String>) -> [Person] {
        let skipped = Set(excluding.map { $0.lowercased() })
        let candidates = people.filter { !skipped.contains($0.email.lowercased()) }
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if q.isEmpty {
            return Array(candidates.sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }.prefix(8))
        }
        let tokens = q.split { $0.isWhitespace }.map(String.init).filter { !$0.isEmpty }
        return candidates.compactMap { person in rank(person, tokens: tokens).map { ($0, person) } }
            .sorted { lhs, rhs in
                if lhs.0 != rhs.0 { return lhs.0 < rhs.0 }
                return lhs.1.name.localizedCaseInsensitiveCompare(rhs.1.name) == .orderedAscending
            }
            .prefix(8)
            .map(\.1)
    }

    private static func rank(_ person: Person, tokens: [String]) -> Int? {
        var worst = 0
        for token in tokens {
            guard let score = tokenRank(token, name: person.name.lowercased(), email: person.email.lowercased()) else {
                return nil
            }
            worst = max(worst, score)
        }
        return worst
    }

    private static func tokenRank(_ token: String, name: String, email: String) -> Int? {
        if email == token { return 0 }
        if name == token { return 1 }
        if email.hasPrefix(token) { return 2 }
        if name.hasPrefix(token) { return 3 }
        if name.split(separator: " ").contains(where: { $0.hasPrefix(token) }) { return 4 }
        if email.contains(token) { return 5 }
        if name.contains(token) { return 6 }
        return nil
    }

    static func mentionLabel(for person: Person) -> String {
        let name = person.name.trimmingCharacters(in: .whitespacesAndNewlines)
        if name.isEmpty || name.contains("@") { return person.email }
        return name
    }

    static func mentionMatches(query: String, people: [Person], excluding: Set<String> = []) -> [Person] {
        var ranked = ranked(query: query, people: people, excluding: excluding)
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines)
        let key = q.lowercased()
        if looksLikeEmail(q), !ranked.contains(where: { $0.email.lowercased() == key }) {
            ranked.insert(Person.unknown(key), at: 0)
        }
        return ranked
    }

    private static func looksLikeEmail(_ query: String) -> Bool {
        let parts = query.split(separator: "@", maxSplits: 1, omittingEmptySubsequences: false)
        guard parts.count == 2 else { return false }
        return !parts[0].isEmpty && parts[1].contains(".")
    }

    static func mentionQuery(in text: String, utf16Location: Int) -> (query: String, range: NSRange)? {
        let ns = text as NSString
        guard utf16Location >= 0, utf16Location <= ns.length else { return nil }
        let before = ns.substring(to: utf16Location)
        guard let start = mentionStart(in: before) else { return nil }
        let afterAt = before[before.index(after: start)...]
        if afterAt.contains(where: { $0 == "\n" }) { return nil }
        let atUTF16 = (String(before[..<start]) as NSString).length
        return (String(afterAt), NSRange(location: atUTF16, length: utf16Location - atUTF16))
    }

    private static func mentionStart(in before: String) -> String.Index? {
        var index = before.endIndex
        while index > before.startIndex {
            index = before.index(before: index)
            if before[index] == "\n" { return nil }
            if before[index] == "@" {
                if index == before.startIndex { return index }
                let previous = before[before.index(before: index)]
                if previous.isWhitespace || previous == "\n" { return index }
            }
        }
        return nil
    }
}

enum RecipientLane: String, Hashable {
    case to, cc, bcc
}

enum RecipientMove {
    static func apply(
        _ email: String,
        to lane: RecipientLane,
        toEmails: inout [String],
        cc: inout [String],
        bcc: inout [String]
    ) {
        let key = email.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard key.contains("@") else { return }
        toEmails.removeAll { $0.lowercased() == key }
        cc.removeAll { $0.lowercased() == key }
        bcc.removeAll { $0.lowercased() == key }
        switch lane {
        case .to: toEmails.append(key)
        case .cc: cc.append(key)
        case .bcc: bcc.append(key)
        }
    }

    static func addCCIfAbsent(
        _ email: String,
        to toEmails: [String],
        cc: inout [String],
        bcc: [String]
    ) {
        let key = email.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard key.contains("@") else { return }
        if (toEmails + cc + bcc).contains(where: { $0.lowercased() == key }) { return }
        cc.append(key)
    }
}

extension NSAttributedString.Key {
    static let mailMentionEmail = NSAttributedString.Key("z8l.mailMentionEmail")
}

enum MailMentionStyle {
    static var typingAttributes: [NSAttributedString.Key: Any] {
        [
            .font: NSFont.systemFont(ofSize: NSFont.systemFontSize),
            .foregroundColor: NSColor.labelColor,
            .underlineStyle: 0,
        ]
    }

    static func attributedLabel(_ label: String, email: String) -> NSAttributedString {
        NSAttributedString(string: label, attributes: [
            .font: NSFont.systemFont(ofSize: NSFont.systemFontSize, weight: .medium),
            .foregroundColor: NSColor.linkColor,
            .underlineStyle: 0,
            .cursor: NSCursor.pointingHand,
            .mailMentionEmail: email.lowercased(),
        ])
    }

    static func insertion(for person: Person) -> NSAttributedString {
        let combo = NSMutableAttributedString(
            attributedString: attributedLabel(PersonSearch.mentionLabel(for: person), email: person.email)
        )
        combo.append(NSAttributedString(string: " ", attributes: MailComposeStyle.bodyAttributes))
        return combo
    }
}

struct RecipientHeader: View {
    @Environment(AppState.self) private var appState
    @Binding var to: [String]
    @Binding var cc: [String]
    @Binding var bcc: [String]
    var people: [Person]
    @Binding var draggingEmail: String?
    @Binding var expanded: Bool
    var onReceive: (String, RecipientLane) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if expanded {
                expandedFields
            } else {
                summary
            }
        }
        .frame(minWidth: 0)
        .onChange(of: draggingEmail) { _, email in
            if email != nil {
                expanded = true
            }
        }
    }

    private var summary: some View {
        Button {
            withAnimation(.easeInOut(duration: 0.15)) {
                expanded = true
            }
        } label: {
            HStack(alignment: .firstTextBaseline, spacing: 12) {
                segment(label: "To", emails: to, placeholder: "Recipients")
                if !cc.isEmpty {
                    segment(label: "Cc", emails: cc, placeholder: nil)
                }
                if !bcc.isEmpty {
                    segment(label: "Bcc", emails: bcc, placeholder: nil)
                }
                Spacer(minLength: 4)
                Image(systemName: "chevron.down")
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(.tertiary)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .help("Edit recipients")
        .accessibilityLabel(summaryAccessibility)
    }

    private var expandedFields: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                RecipientEditor(
                    label: "To",
                    emails: $to,
                    people: people,
                    excluding: Set(cc + bcc),
                    onReceive: { onReceive($0, .to) },
                    draggingEmail: $draggingEmail
                )
                Spacer(minLength: 8)
                Button("Done") {
                    withAnimation(.easeInOut(duration: 0.15)) {
                        expanded = false
                    }
                }
                .buttonStyle(.plain)
                .font(.caption)
                .foregroundStyle(.secondary)
            }
            RecipientEditor(
                label: "Cc",
                emails: $cc,
                people: people,
                excluding: Set(to + bcc),
                onReceive: { onReceive($0, .cc) },
                draggingEmail: $draggingEmail
            )
            RecipientEditor(
                label: "Bcc",
                emails: $bcc,
                placeholder: "Hidden from other recipients",
                people: people,
                excluding: Set(to + cc),
                onReceive: { onReceive($0, .bcc) },
                draggingEmail: $draggingEmail
            )
        }
    }

    private func segment(label: String, emails: [String], placeholder: String?) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 5) {
            Text(label)
                .font(.caption.weight(.semibold))
                .foregroundStyle(.tertiary)
                .fixedSize()
            Text(emails.isEmpty ? (placeholder ?? "—") : displayNames(for: emails))
                .font(.caption)
                .foregroundStyle(emails.isEmpty ? .tertiary : .primary)
                .lineLimit(1)
        }
        .layoutPriority(emails.isEmpty ? 0 : 1)
    }

    private func displayNames(for emails: [String]) -> String {
        let everyone = to + cc + bcc
        let firsts = everyone.map { firstName(appState.store.person(for: $0).name) }
        let useFirst = Set(firsts).count == firsts.count
        return emails.map { email in
            let name = appState.store.person(for: email).name
            return useFirst ? firstName(name) : name
        }.joined(separator: ", ")
    }

    private func firstName(_ name: String) -> String {
        name.split(whereSeparator: \.isWhitespace).first.map(String.init) ?? name
    }

    private var summaryAccessibility: String {
        var parts: [String] = []
        if !to.isEmpty { parts.append("To \(displayNames(for: to))") }
        if !cc.isEmpty { parts.append("Cc \(displayNames(for: cc))") }
        if !bcc.isEmpty { parts.append("Bcc \(displayNames(for: bcc))") }
        if parts.isEmpty { return "Add recipients" }
        return parts.joined(separator: ", ")
    }
}

struct RecipientEditor: View {
    @Environment(AppState.self) private var appState
    var label: String
    @Binding var emails: [String]
    var placeholder: String = "Name or email"
    var people: [Person]
    var excluding: Set<String> = []
    var onReceive: (String) -> Void
    @Binding var draggingEmail: String?

    static let labelWidth: CGFloat = 64

    @State private var query = ""
    @State private var highlight = 0
    @State private var dropTargeted = false
    @FocusState private var fieldFocused: Bool

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text(label)
                .foregroundStyle(.tertiary)
                .lineLimit(1)
                .fixedSize()
                .frame(width: Self.labelWidth, alignment: .leading)
            VStack(alignment: .leading, spacing: 6) {
                ChipFlow(spacing: 6, lineSpacing: 6) {
                    ForEach(visibleEmails, id: \.self) { email in
                        chip(email)
                    }
                    TextField(placeholder, text: $query)
                        .textFieldStyle(.plain)
                        .focused($fieldFocused)
                        .frame(minWidth: 120)
                        .onSubmit { commitHighlighted() }
                        .onKeyPress(.tab) {
                            if !query.isEmpty {
                                commitHighlighted()
                                return .handled
                            }
                            return .ignored
                        }
                        .onKeyPress(.upArrow) {
                            guard !matches.isEmpty else { return .ignored }
                            highlight = max(0, highlight - 1)
                            return .handled
                        }
                        .onKeyPress(.downArrow) {
                            guard !matches.isEmpty else { return .ignored }
                            highlight = min(matches.count - 1, highlight + 1)
                            return .handled
                        }
                        .onKeyPress(.delete) {
                            if query.isEmpty, let last = visibleEmails.last {
                                emails.removeAll { $0 == last }
                                return .handled
                            }
                            return .ignored
                        }
                        .onChange(of: query) { _, newValue in
                            if newValue.contains(",") {
                                let parts = newValue.split(separator: ",", omittingEmptySubsequences: false)
                                if let last = parts.last {
                                    query = String(last)
                                }
                                for part in parts.dropLast() {
                                    commit(String(part))
                                }
                            }
                            highlight = 0
                        }
                }
                .transaction { transaction in
                    if draggingEmail != nil {
                        transaction.animation = nil
                    }
                }
                if fieldFocused, !matches.isEmpty, shouldShowPicker {
                    PersonTypeahead(
                        people: matches,
                        highlight: highlight,
                        onPick: { commitPerson($0) }
                    )
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(4)
            .background(
                dropTargeted ? Color.accentColor.opacity(0.12) : Color.clear,
                in: RoundedRectangle(cornerRadius: 6, style: .continuous)
            )
            .overlay {
                RoundedRectangle(cornerRadius: 6, style: .continuous)
                    .strokeBorder(dropTargeted ? Color.accentColor.opacity(0.7) : Color.clear, lineWidth: 1.5)
            }
        }
        .onDrop(
            of: [.utf8PlainText, .plainText, .text],
            delegate: RecipientLaneDrop(
                draggingEmail: $draggingEmail,
                isTargeted: $dropTargeted,
                onReceive: onReceive
            )
        )
    }

    private var blocked: Set<String> {
        excluding.union(Set(emails.map { $0.lowercased() }))
    }

    private var matches: [Person] {
        PersonSearch.ranked(query: query, people: people, excluding: blocked)
    }

    private var shouldShowPicker: Bool {
        fieldFocused && !query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !matches.isEmpty
    }

    private var visibleEmails: [String] {
        guard let dragging = draggingEmail?.lowercased() else { return emails }
        return emails.filter { $0.lowercased() != dragging }
    }

    private func chip(_ email: String) -> some View {
        chipLabel(email, showsRemove: true)
            .onDrag {
                draggingEmail = email
                RecipientDragEnd.clearAfterMouseUp {
                    if draggingEmail?.lowercased() == email.lowercased() {
                        draggingEmail = nil
                    }
                }
                return NSItemProvider(object: email as NSString)
            } preview: {
                chipLabel(email, showsRemove: false)
            }
            .help("\(email)\nDrag to To, Cc, or Bcc")
    }

    private func chipLabel(_ email: String, showsRemove: Bool) -> some View {
        HStack(spacing: 4) {
            Text(appState.store.person(for: email).name)
                .font(.caption)
            if showsRemove {
                Button {
                    emails.removeAll { $0 == email }
                } label: {
                    Image(systemName: "xmark")
                        .font(.caption2)
                }
                .buttonStyle(.plain)
            }
        }
        .padding(.horizontal, 8)
        .padding(.vertical, 4)
        .background(.quaternary, in: Capsule())
    }

    private func commitHighlighted() {
        if matches.indices.contains(highlight) {
            commitPerson(matches[highlight])
            return
        }
        commit(query)
    }

    private func commitPerson(_ person: Person) {
        let email = person.email.lowercased()
        if !blocked.contains(email) {
            emails.append(email)
        }
        query = ""
        highlight = 0
    }

    private func commit(_ raw: String) {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        let q = trimmed.lowercased()
        if let person = people.first(where: { $0.email.lowercased() == q })
            ?? people.first(where: { $0.name.lowercased() == q })
            ?? matches.first
        {
            commitPerson(person)
            return
        }
        if trimmed.contains("@"), !blocked.contains(q) {
            emails.append(q)
        }
        query = ""
        highlight = 0
    }
}

struct PersonTypeahead: View {
    var people: [Person]
    var highlight: Int
    var elevated: Bool = false
    var onPick: (Person) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(people.enumerated()), id: \.element.email) { index, person in
                Button {
                    onPick(person)
                } label: {
                    HStack(spacing: 8) {
                        PersonAvatar(person: person, size: 22)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(person.name)
                                .font(.callout)
                            Text(person.email)
                                .font(.caption)
                                .foregroundStyle(.tertiary)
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
        .shadow(color: elevated ? Color.black.opacity(0.22) : .clear, radius: elevated ? 14 : 0, y: elevated ? 6 : 0)
    }
}

private struct ChipFlow: Layout {
    var spacing: CGFloat = 6
    var lineSpacing: CGFloat = 6

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        arrange(proposal: proposal, subviews: subviews).size
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let result = arrange(
            proposal: ProposedViewSize(width: bounds.width, height: bounds.height),
            subviews: subviews
        )
        for (index, subview) in subviews.enumerated() {
            let frame = result.frames[index]
            subview.place(
                at: CGPoint(x: bounds.minX + frame.minX, y: bounds.minY + frame.minY),
                proposal: ProposedViewSize(frame.size)
            )
        }
    }

    private func arrange(proposal: ProposedViewSize, subviews: Subviews) -> (size: CGSize, frames: [CGRect]) {
        let maxWidth = proposal.width ?? .infinity
        var frames: [CGRect] = []
        var x: CGFloat = 0
        var y: CGFloat = 0
        var rowHeight: CGFloat = 0
        var usedWidth: CGFloat = 0

        for subview in subviews {
            let size = subview.sizeThatFits(.unspecified)
            if maxWidth.isFinite, x > 0, x + size.width > maxWidth {
                y += rowHeight + lineSpacing
                x = 0
                rowHeight = 0
            }
            frames.append(CGRect(origin: CGPoint(x: x, y: y), size: size))
            rowHeight = max(rowHeight, size.height)
            x += size.width + spacing
            usedWidth = max(usedWidth, x - spacing)
        }

        let height = y + rowHeight
        let width = maxWidth.isFinite ? maxWidth : usedWidth
        return (CGSize(width: width, height: max(height, 0)), frames)
    }
}

private struct RecipientLaneDrop: DropDelegate {
    @Binding var draggingEmail: String?
    @Binding var isTargeted: Bool
    var onReceive: (String) -> Void

    func validateDrop(info: DropInfo) -> Bool {
        draggingEmail != nil || info.hasItemsConforming(to: [.utf8PlainText, .plainText, .text])
    }

    func dropEntered(info: DropInfo) {
        isTargeted = true
    }

    func dropExited(info: DropInfo) {
        isTargeted = false
    }

    func dropUpdated(info: DropInfo) -> DropProposal? {
        DropProposal(operation: .move)
    }

    func performDrop(info: DropInfo) -> Bool {
        isTargeted = false
        if let email = draggingEmail {
            onReceive(email)
            return true
        }
        let providers = info.itemProviders(for: [.utf8PlainText, .plainText, .text])
        guard let provider = providers.first else { return false }
        _ = provider.loadObject(ofClass: NSString.self) { object, _ in
            let raw = (object as? String) ?? (object as? NSString).map(String.init)
            guard let raw else { return }
            Task { @MainActor in
                onReceive(raw)
            }
        }
        return true
    }
}

private enum RecipientDragEnd {
    static func clearAfterMouseUp(_ clear: @escaping @MainActor () -> Void) {
        var token: Any?
        token = NSEvent.addLocalMonitorForEvents(matching: .leftMouseUp) { event in
            if let token {
                NSEvent.removeMonitor(token)
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.32) {
                Task { @MainActor in
                    clear()
                }
            }
            return event
        }
    }
}
