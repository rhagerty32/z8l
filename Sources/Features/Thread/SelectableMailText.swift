import AppKit
import SwiftUI

enum ComposerPasteRequest {
    case formatted
    case matchStyle
}

enum MailTextContent: Equatable {
    case plain(String)
    case html(String, dark: Bool)
}

struct SelectionReport: Equatable {
    var text: String
    var anchor: CGPoint
}

struct SelectableMailText: NSViewRepresentable {
    var content: MailTextContent
    var maxHeight: CGFloat? = nil
    var highlightQuery: String = ""
    var activeRange: NSRange? = nil
    var onHeightChange: (CGFloat) -> Void = { _ in }
    var onSelectionChange: (SelectionReport?) -> Void = { _ in }

    func makeCoordinator() -> Coordinator {
        Coordinator(onHeightChange: onHeightChange, onSelectionChange: onSelectionChange)
    }

    func makeNSView(context: Context) -> MailNSTextView {
        let view = MailNSTextView.make(editable: false)
        view.delegate = context.coordinator
        view.onSelectionChange = { context.coordinator.emitIfKeyboard(from: view) }
        view.onBeginSelection = { context.coordinator.onSelectionChange(nil) }
        view.onCommitSelection = { event in
            context.coordinator.emitCommitted(from: view, event: event)
        }
        apply(content, to: view)
        applyHighlights(to: view)
        return view
    }

    func updateNSView(_ nsView: MailNSTextView, context: Context) {
        context.coordinator.onHeightChange = onHeightChange
        context.coordinator.onSelectionChange = onSelectionChange
        nsView.onSelectionChange = { context.coordinator.emitIfKeyboard(from: nsView) }
        nsView.onBeginSelection = { context.coordinator.onSelectionChange(nil) }
        nsView.onCommitSelection = { event in
            context.coordinator.emitCommitted(from: nsView, event: event)
        }
        var needsLayout = false
        if context.coordinator.applied != content {
            apply(content, to: nsView)
            context.coordinator.applied = content
            applyHighlights(to: nsView)
            needsLayout = true
        }
        if context.coordinator.highlightQuery != highlightQuery
            || !Self.rangesEqual(context.coordinator.activeRange, activeRange)
        {
            context.coordinator.highlightQuery = highlightQuery
            context.coordinator.activeRange = activeRange
            applyHighlights(to: nsView)
        }
        if needsLayout {
            nsView.invalidateIntrinsicContentSize()
        }
        guard nsView.bounds.width > 1 else { return }
        let used = nsView.layoutManager?.usedRect(for: nsView.textContainer!) ?? .zero
        let natural = ceil(used.height + nsView.textContainerInset.height * 2 + 2)
        if abs(natural - context.coordinator.lastReportedHeight) >= 1 {
            context.coordinator.lastReportedHeight = natural
            DispatchQueue.main.async {
                context.coordinator.onHeightChange(natural)
            }
        }
    }

    func sizeThatFits(_ proposal: ProposedViewSize, nsView: MailNSTextView, context: Context) -> CGSize? {
        // Width must match the proposal exactly. Returning a hug/ideal width
        // updates NavigationSplitView min/max and loops until the window crashes.
        guard let proposed = proposal.width, proposed.isFinite, proposed > 1 else {
            return nil
        }
        let layoutWidth = min(proposed, 720)
        let live = nsView.window?.inLiveResize == true
        if live,
           abs(layoutWidth - context.coordinator.lastFitWidth) < 0.5,
           context.coordinator.lastFitHeight > 0
        {
            var height = context.coordinator.lastFitHeight
            if let maxHeight {
                height = min(height, maxHeight)
            }
            return CGSize(width: proposed, height: max(height, 16))
        }
        nsView.textContainer?.widthTracksTextView = true
        nsView.textContainer?.containerSize = NSSize(width: layoutWidth, height: CGFloat.greatestFiniteMagnitude)
        nsView.frame.size.width = layoutWidth
        nsView.layoutManager?.ensureLayout(for: nsView.textContainer!)
        context.coordinator.lastFitWidth = layoutWidth
        let used = nsView.layoutManager?.usedRect(for: nsView.textContainer!) ?? .zero
        var height = ceil(used.height + nsView.textContainerInset.height * 2 + 2)
        context.coordinator.lastFitHeight = height
        if let maxHeight {
            height = min(height, maxHeight)
        }
        return CGSize(width: proposed, height: max(height, 16))
    }

    private static func rangesEqual(_ lhs: NSRange?, _ rhs: NSRange?) -> Bool {
        switch (lhs, rhs) {
        case (nil, nil): true
        case (let left?, let right?): NSEqualRanges(left, right)
        default: false
        }
    }

    private func apply(_ content: MailTextContent, to view: MailNSTextView) {
        switch content {
        case .html(let html, let dark):
            view.isRichText = true
            let attributed = NSAttributedString(MailRichText.attributed(html: html, dark: dark))
            view.textStorage?.setAttributedString(attributed)
        case .plain(let text):
            view.isRichText = false
            view.string = text
            view.font = NSFont.systemFont(ofSize: NSFont.systemFontSize)
            view.textColor = .labelColor
        }
    }

    private func applyHighlights(to view: MailNSTextView) {
        let text = view.string as NSString
        let whole = NSRange(location: 0, length: text.length)
        view.layoutManager?.removeTemporaryAttribute(.backgroundColor, forCharacterRange: whole)
        let query = highlightQuery.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !query.isEmpty else { return }
        for range in ThreadFind.ranges(of: query, in: view.string) {
            let isActive = activeRange.map { NSEqualRanges($0, range) } ?? false
            let color: NSColor = isActive
                ? .systemOrange.withAlphaComponent(0.55)
                : .systemYellow.withAlphaComponent(0.38)
            view.layoutManager?.addTemporaryAttribute(.backgroundColor, value: color, forCharacterRange: range)
        }
        if let activeRange, activeRange.location != NSNotFound, NSMaxRange(activeRange) <= text.length {
            view.scrollRangeToVisible(activeRange)
        }
    }

    @MainActor
    final class Coordinator: NSObject, NSTextViewDelegate {
        var onHeightChange: (CGFloat) -> Void
        var onSelectionChange: (SelectionReport?) -> Void
        var applied: MailTextContent?
        var highlightQuery = ""
        var activeRange: NSRange?
        var lastReportedHeight: CGFloat = 0
        var lastFitWidth: CGFloat = -1
        var lastFitHeight: CGFloat = 0

        init(onHeightChange: @escaping (CGFloat) -> Void, onSelectionChange: @escaping (SelectionReport?) -> Void) {
            self.onHeightChange = onHeightChange
            self.onSelectionChange = onSelectionChange
        }

        func textViewDidChangeSelection(_ notification: Notification) {
            guard let view = notification.object as? MailNSTextView else { return }
            emitIfKeyboard(from: view)
        }

        func emitIfKeyboard(from view: MailNSTextView) {
            if view.isMouseSelecting, NSEvent.pressedMouseButtons & (1 << 0) != 0 {
                return
            }
            let range = view.selectedRange()
            guard range.length > 0 else { return }
            emitCommitted(from: view, event: nil)
        }

        func emitCommitted(from view: MailNSTextView, event: NSEvent?) {
            let range = view.selectedRange()
            guard range.length > 0 else {
                onSelectionChange(nil)
                return
            }
            let text = view.string as NSString
            let selected = text.substring(with: range)
                .trimmingCharacters(in: .whitespacesAndNewlines)
            guard !selected.isEmpty else {
                onSelectionChange(nil)
                return
            }
            onSelectionChange(SelectionReport(text: selected, anchor: swiftAnchor(in: view, range: range, event: event)))
        }

        private func swiftAnchor(in view: MailNSTextView, range: NSRange, event: NSEvent?) -> CGPoint {
            let length = (view.string as NSString).length
            if length > 0, range.location < length {
                let probe = NSRange(location: range.location, length: min(1, length - range.location))
                let screen = view.firstRect(forCharacterRange: probe, actualRange: nil)
                if screen.width + screen.height > 0, let window = view.window {
                    let local = view.convert(window.convertFromScreen(screen), from: nil)
                    return CGPoint(x: local.midX, y: local.minY)
                }
            }
            if let event {
                let local = view.convert(event.locationInWindow, from: nil)
                return CGPoint(x: local.x, y: local.y)
            }
            return .zero
        }
    }
}

struct GrowingComposerText: NSViewRepresentable {
    @Binding var text: String
    var focused: FocusState<Bool>.Binding
    var maxHeight: CGFloat
    var hotkeys: HotkeyBindings
    var fileDropEnabled: Bool = false
    var onFileDropTargeted: (Bool) -> Void = { _ in }
    var onFilesDropped: ([URL]) -> Bool = { _ in false }
    var mentionOpen: Bool
    var pendingMention: Person?
    var mentionGeneration: Int
    var slashOpen: Bool
    var pendingSlash: SlashPayload?
    var pendingSlashInsert: String?
    var slashGeneration: Int
    var pendingPlainInsert: String?
    var plainInsertGeneration: Int
    var pendingFormat: ComposerFormatCommand?
    var formatGeneration: Int
    var onHeightChange: (CGFloat) -> Void
    var onSend: () -> Void
    var onMentionQuery: (String?) -> Void
    var onMentionCommit: () -> Void
    var onMentionMove: (Int) -> Void
    var onMentionInserted: (Person, String, Bool) -> Void
    var onSlashQuery: (String?) -> Void
    var onSlashCommit: () -> Void
    var onSlashMove: (Int) -> Void
    var onSlashApplied: (SlashPayload, String) -> Void
    var onFormatState: (ComposerFormatState) -> Void
    var markdownPasteOpen: Bool = false
    var markdownParseGeneration: Int = 0
    var markdownPlainGeneration: Int = 0
    var onMarkdownPastePrompt: (Bool) -> Void
    var onMarkdownPasteParse: () -> Void
    var onMarkdownPastePlain: () -> Void

    func makeCoordinator() -> Coordinator {
        Coordinator(parent: self)
    }

    func makeNSView(context: Context) -> NSScrollView {
        let scroll = NSScrollView()
        scroll.drawsBackground = false
        scroll.borderType = .noBorder
        scroll.hasVerticalScroller = false
        scroll.hasHorizontalScroller = false
        scroll.autohidesScrollers = true
        scroll.clipsToBounds = true
        scroll.contentView.clipsToBounds = true
        let view = MailNSTextView.make(editable: true)
        view.isRichText = true
        view.importsGraphics = false
        view.allowsImageEditing = false
        view.usesFontPanel = false
        view.typingAttributes = MailComposeStyle.bodyAttributes
        view.delegate = context.coordinator
        view.isAutomaticQuoteSubstitutionEnabled = false
        view.isAutomaticDashSubstitutionEnabled = false
        view.autoresizingMask = [.width]
        view.onComposerKey = { event in
            context.coordinator.handleKey(event, view: view)
        }
        view.onComposerPaste = { kind in
            context.coordinator.handlePaste(kind, view: view)
        }
        view.onComposerFilesDropped = { urls in
            guard context.coordinator.parent.fileDropEnabled else { return false }
            return context.coordinator.parent.onFilesDropped(urls)
        }
        view.onComposerFileDropTargeted = { hovering in
            context.coordinator.parent.onFileDropTargeted(hovering && context.coordinator.parent.fileDropEnabled)
        }
        view.interceptsFileDrops = fileDropEnabled
        scroll.documentView = view
        context.coordinator.applyContent(text, to: view)
        context.coordinator.seenSwiftUIText = text
        context.coordinator.scroll = scroll
        return scroll
    }

    func updateNSView(_ scroll: NSScrollView, context: Context) {
        context.coordinator.parent = self
        guard let view = scroll.documentView as? MailNSTextView else { return }
        view.onComposerFilesDropped = { urls in
            guard context.coordinator.parent.fileDropEnabled else { return false }
            return context.coordinator.parent.onFilesDropped(urls)
        }
        view.onComposerFileDropTargeted = { hovering in
            context.coordinator.parent.onFileDropTargeted(hovering && context.coordinator.parent.fileDropEnabled)
        }
        view.interceptsFileDrops = fileDropEnabled
        var replacedContent = false
        if let person = pendingMention, mentionGeneration != context.coordinator.appliedMentionGeneration {
            context.coordinator.appliedMentionGeneration = mentionGeneration
            context.coordinator.insertMention(person, in: view)
        } else if let payload = pendingSlash, slashGeneration != context.coordinator.appliedSlashGeneration {
            context.coordinator.appliedSlashGeneration = slashGeneration
            context.coordinator.applySlash(payload, insert: pendingSlashInsert, in: view)
        } else if plainInsertGeneration != context.coordinator.appliedPlainInsertGeneration {
            context.coordinator.appliedPlainInsertGeneration = plainInsertGeneration
            if let pendingPlainInsert, !pendingPlainInsert.isEmpty {
                context.coordinator.insertPlain(pendingPlainInsert, in: view)
            }
        } else if markdownParseGeneration != context.coordinator.appliedMarkdownParseGeneration {
            context.coordinator.appliedMarkdownParseGeneration = markdownParseGeneration
            context.coordinator.commitMarkdown(parse: true, in: view)
        } else if markdownPlainGeneration != context.coordinator.appliedMarkdownPlainGeneration {
            context.coordinator.appliedMarkdownPlainGeneration = markdownPlainGeneration
            context.coordinator.commitMarkdown(parse: false, in: view)
        } else if formatGeneration != context.coordinator.appliedFormatGeneration {
            context.coordinator.appliedFormatGeneration = formatGeneration
            if let pendingFormat {
                ComposerMarkdown.apply(pendingFormat, to: view)
                context.coordinator.parent.onFormatState(ComposerMarkdown.formatState(of: view))
                context.coordinator.publish(from: view)
            }
        } else if pendingMention == nil, text != context.coordinator.publishedHTML,
                  text != context.coordinator.seenSwiftUIText
        {
            let cursor = view.selectedRange()
            context.coordinator.applyContent(text, to: view)
            let length = view.textStorage?.length ?? 0
            view.setSelectedRange(NSRange(location: min(cursor.location, length), length: 0))
            replacedContent = true
        }
        context.coordinator.seenSwiftUIText = text
        if focused.wrappedValue {
            if !context.coordinator.didApplyFocus, view.window?.firstResponder !== view {
                view.window?.makeFirstResponder(view)
            }
            context.coordinator.didApplyFocus = true
        } else {
            context.coordinator.didApplyFocus = false
        }
        if replacedContent {
            context.coordinator.relayout(view, scroll: scroll, force: true)
            DispatchQueue.main.async {
                guard let scroll = context.coordinator.scroll,
                      let view = scroll.documentView as? MailNSTextView
                else { return }
                context.coordinator.relayout(view, scroll: scroll, force: true)
            }
        } else {
            context.coordinator.relayout(view, scroll: scroll, force: false)
        }
    }

    @MainActor
    final class Coordinator: NSObject, NSTextViewDelegate {
        var parent: GrowingComposerText
        weak var scroll: NSScrollView?
        var appliedMentionGeneration = 0
        var appliedSlashGeneration = 0
        var appliedFormatGeneration = 0
        var appliedPlainInsertGeneration = 0
        var appliedMarkdownParseGeneration = 0
        var appliedMarkdownPlainGeneration = 0
        var lastMentionRange: NSRange?
        var lastSlashRange: NSRange?
        var pendingMarkdown: String?
        var publishedHTML = ""
        var seenSwiftUIText = ""
        var didApplyFocus = false
        private var expandingMention = false
        private var lastLayoutWidth: CGFloat = 0
        private var lastReportedHeight: CGFloat = 0

        init(parent: GrowingComposerText) {
            self.parent = parent
        }

        func applyContent(_ value: String, to view: MailNSTextView) {
            if value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                view.string = ""
                view.typingAttributes = MailComposeStyle.bodyAttributes
                publishedHTML = ""
                return
            }
            let attributed = MailComposeHTML.attributedString(fromHTML: value)
            view.textStorage?.setAttributedString(attributed)
            publishedHTML = value
            view.invalidateIntrinsicContentSize()
            view.layoutManager?.invalidateLayout(
                forCharacterRange: NSRange(location: 0, length: attributed.length),
                actualCharacterRange: nil
            )
        }

        func publish(from view: MailNSTextView) {
            let html = MailComposeHTML.html(from: view.attributedString())
            publishedHTML = html
            parent.text = html
            parent.onFormatState(ComposerMarkdown.formatState(of: view))
        }

        func textDidChange(_ notification: Notification) {
            guard let view = notification.object as? MailNSTextView else { return }
            publish(from: view)
            reportMention(view)
            reportSlash(view)
            if let scroll {
                relayout(view, scroll: scroll, force: true)
            }
        }

        func textDidBeginEditing(_ notification: Notification) {
            parent.focused.wrappedValue = true
        }

        func textViewDidChangeSelection(_ notification: Notification) {
            guard let view = notification.object as? NSTextView else { return }
            parent.onFormatState(ComposerMarkdown.formatState(of: view))
        }

        func textView(_ textView: NSTextView, shouldChangeTextIn affectedCharRange: NSRange, replacementString: String?) -> Bool {
            guard !expandingMention, let storage = textView.textStorage else { return true }
            let full = NSRange(location: 0, length: storage.length)
            var mention: NSRange?
            storage.enumerateAttribute(.mailMentionEmail, in: full) { value, range, stop in
                guard value != nil else { return }
                if NSIntersectionRange(range, affectedCharRange).length > 0 {
                    mention = range
                    stop.pointee = true
                }
            }
            if let mention, affectedCharRange != mention {
                expandingMention = true
                textView.insertText(replacementString ?? "", replacementRange: mention)
                expandingMention = false
                return false
            }
            if let replacement = replacementString,
               ComposerMarkdown.handleReplacement(replacement, range: affectedCharRange, in: textView)
            {
                return false
            }
            return true
        }

        func handleKey(_ event: NSEvent, view: MailNSTextView) -> Bool {
            guard let chord = HotkeyChord(event: event) else { return false }
            var adjusted = chord
            if chord.key == "return", event.modifierFlags.contains(.shift) {
                adjusted.modifiers.insert(.shift)
            }
            if parent.markdownPasteOpen {
                if chord.key == "return" || chord.key == "tab" {
                    parent.onMarkdownPasteParse()
                    return true
                }
                if chord.key == "escape" {
                    parent.onMarkdownPastePlain()
                    return true
                }
            }
            if parent.mentionOpen {
                if chord.key == "upArrow", !chord.modifiers.contains(.option) {
                    parent.onMentionMove(-1)
                    return true
                }
                if chord.key == "downArrow", !chord.modifiers.contains(.option) {
                    parent.onMentionMove(1)
                    return true
                }
                if chord.key == "return" || chord.key == "tab" {
                    parent.onMentionCommit()
                    return true
                }
                if chord.key == "escape" {
                    parent.onMentionQuery(nil)
                    return true
                }
            }
            if parent.slashOpen {
                if chord.key == "upArrow", !chord.modifiers.contains(.option) {
                    parent.onSlashMove(-1)
                    return true
                }
                if chord.key == "downArrow", !chord.modifiers.contains(.option) {
                    parent.onSlashMove(1)
                    return true
                }
                if chord.key == "return" || chord.key == "tab" {
                    parent.onSlashCommit()
                    return true
                }
                if chord.key == "escape" {
                    parent.onSlashQuery(nil)
                    return true
                }
            }
            if chord.key == "escape" {
                ComposerMarkdown.clearFormatting(in: view)
                parent.onFormatState(ComposerMarkdown.formatState(of: view))
                return true
            }
            let commandFlags = event.modifierFlags.intersection([.command, .shift, .option, .control])
            if chord.key == "v", commandFlags == [.command, .shift] {
                _ = handlePaste(.matchStyle, view: view)
                return true
            }
            if parent.hotkeys.matches(.insertNewline, adjusted) {
                view.insertText("\n", replacementRange: view.selectedRange())
                return true
            }
            if (chord.key == "upArrow" || chord.key == "downArrow"),
               chord.modifiers.contains(.option),
               !chord.modifiers.contains(.command),
               !chord.modifiers.contains(.control)
            {
                _ = ComposerMarkdown.moveLines(in: view, offset: chord.key == "upArrow" ? -1 : 1)
                parent.onFormatState(ComposerMarkdown.formatState(of: view))
                return true
            }
            if event.isARepeat { return false }
            if parent.hotkeys.matches(.send, adjusted) || parent.hotkeys.matches(.sendAlternate, adjusted) {
                let menuChord = parent.hotkeys.chord(for: parent.hotkeys.menuSendAction)
                if adjusted.isMenuEligible, adjusted == menuChord {
                    return false
                }
                parent.onSend()
                return true
            }
            let commandOnly = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
                .subtracting([.capsLock, .numericPad, .function])
            if commandOnly == .command {
                switch chord.key {
                case "b":
                    ComposerMarkdown.toggleTrait(.boldFontMask, in: view)
                    parent.onFormatState(ComposerMarkdown.formatState(of: view))
                    return true
                case "i":
                    ComposerMarkdown.toggleTrait(.italicFontMask, in: view)
                    parent.onFormatState(ComposerMarkdown.formatState(of: view))
                    return true
                case "u":
                    ComposerMarkdown.toggleUnderline(in: view)
                    parent.onFormatState(ComposerMarkdown.formatState(of: view))
                    return true
                default:
                    break
                }
            }
            return false
        }

        func insertMention(_ person: Person, in view: MailNSTextView) {
            let location = view.selectedRange().location
            let range = PersonSearch.mentionQuery(in: view.string, utf16Location: location)?.range
                ?? lastMentionRange
            guard let range, let storage = view.textStorage, NSMaxRange(range) <= storage.length else {
                finishInsert(person, html: publishedHTML, applied: false)
                return
            }
            let insertion = MailMentionStyle.insertion(for: person)
            if view.shouldChangeText(in: range, replacementString: insertion.string) {
                storage.replaceCharacters(in: range, with: insertion)
                view.didChangeText()
            }
            let cursor = range.location + insertion.length
            view.setSelectedRange(NSRange(location: min(cursor, storage.length), length: 0))
            lastMentionRange = nil
            publish(from: view)
            finishInsert(person, html: publishedHTML, applied: true)
        }

        func insertPlain(_ text: String, in view: MailNSTextView) {
            insertMatchingStyle(ComposerPasteMarkdown.normalize(text), in: view)
        }

        func handlePaste(_ kind: ComposerPasteRequest, view: MailNSTextView) -> Bool {
            let board = NSPasteboard.general
            let plain = ComposerPasteMarkdown.normalize(board.string(forType: .string) ?? "")
            if kind == .matchStyle {
                insertMatchingStyle(plain, in: view)
                closeMarkdownPrompt()
                return true
            }
            if Self.clipboardHasRichText(board) {
                return false
            }
            guard !plain.isEmpty else { return true }
            if ComposerPasteMarkdown.looksLike(plain) {
                pendingMarkdown = plain
                DispatchQueue.main.async {
                    self.parent.onMarkdownPastePrompt(true)
                }
                return true
            }
            return false
        }

        func commitMarkdown(parse: Bool, in view: MailNSTextView) {
            guard let pending = pendingMarkdown else { return }
            pendingMarkdown = nil
            if parse {
                insertAttributed(ComposerPasteMarkdown.attributedString(from: pending), in: view)
            } else {
                insertMatchingStyle(pending, in: view)
            }
        }

        private func closeMarkdownPrompt() {
            guard pendingMarkdown != nil || parent.markdownPasteOpen else { return }
            pendingMarkdown = nil
            DispatchQueue.main.async {
                self.parent.onMarkdownPastePrompt(false)
            }
        }

        private func insertMatchingStyle(_ text: String, in view: MailNSTextView) {
            guard !text.isEmpty else { return }
            let attrs = view.typingAttributes.isEmpty ? MailComposeStyle.bodyAttributes : view.typingAttributes
            insertAttributed(NSAttributedString(string: text, attributes: attrs), in: view)
        }

        private func insertAttributed(_ attributed: NSAttributedString, in view: MailNSTextView) {
            guard attributed.length > 0 else { return }
            let range = view.selectedRange()
            if view.shouldChangeText(in: range, replacementString: attributed.string) {
                view.textStorage?.replaceCharacters(in: range, with: attributed)
                view.didChangeText()
            }
            let cursor = range.location + attributed.length
            let length = view.textStorage?.length ?? 0
            view.setSelectedRange(NSRange(location: min(cursor, length), length: 0))
            publish(from: view)
        }

        private static func clipboardHasRichText(_ board: NSPasteboard) -> Bool {
            let types = board.types ?? []
            return types.contains(.rtf)
                || types.contains(.rtfd)
                || types.contains(.html)
        }

        func applySlash(_ payload: SlashPayload, insert: String?, in view: MailNSTextView) {
            let location = view.selectedRange().location
            let range = SlashCatalog.query(in: view.string, utf16Location: location)?.range
                ?? lastSlashRange
            guard let range, let storage = view.textStorage, NSMaxRange(range) <= storage.length else {
                finishSlash(payload, html: publishedHTML)
                return
            }
            let insertion: NSAttributedString
            switch payload {
            case .quoteLast:
                let source = insert ?? ""
                insertion = MailComposeHTML.isBlank(source)
                    ? NSAttributedString(string: "", attributes: MailComposeStyle.bodyAttributes)
                    : MailComposeHTML.quotedAttributedString(from: source)
            case .snippet:
                insertion = MailComposeHTML.attributedString(fromHTML: insert ?? "")
            default:
                insertion = NSAttributedString(string: "", attributes: MailComposeStyle.bodyAttributes)
            }
            if view.shouldChangeText(in: range, replacementString: insertion.string) {
                storage.replaceCharacters(in: range, with: insertion)
                if case .unquote = payload {
                    let html = MailComposeHTML.removingQuoteBlocks(
                        fromHTML: MailComposeHTML.html(from: storage)
                    )
                    applyContent(html, to: view)
                    let length = view.textStorage?.length ?? 0
                    view.setSelectedRange(NSRange(location: length, length: 0))
                } else {
                    view.didChangeText()
                    let cursor = range.location + insertion.length
                    view.setSelectedRange(NSRange(location: min(cursor, storage.length), length: 0))
                }
            }
            lastSlashRange = nil
            publish(from: view)
            finishSlash(payload, html: publishedHTML)
        }

        private func finishSlash(_ payload: SlashPayload, html: String) {
            DispatchQueue.main.async {
                self.parent.onSlashApplied(payload, html)
            }
        }

        func reportSlash(_ view: MailNSTextView) {
            if PersonSearch.mentionQuery(in: view.string, utf16Location: view.selectedRange().location) != nil {
                lastSlashRange = nil
                parent.onSlashQuery(nil)
                return
            }
            let location = view.selectedRange().location
            if let slash = SlashCatalog.query(in: view.string, utf16Location: location) {
                lastSlashRange = slash.range
                parent.onSlashQuery(slash.query)
            } else {
                parent.onSlashQuery(nil)
            }
        }

        private func finishInsert(_ person: Person, html: String, applied: Bool) {
            DispatchQueue.main.async {
                self.parent.onMentionInserted(person, html, applied)
            }
        }

        func reportMention(_ view: MailNSTextView) {
            let location = view.selectedRange().location
            if let mention = PersonSearch.mentionQuery(in: view.string, utf16Location: location) {
                lastMentionRange = mention.range
                parent.onMentionQuery(mention.query)
            } else {
                parent.onMentionQuery(nil)
            }
        }

        func relayout(_ view: MailNSTextView, scroll: NSScrollView, force: Bool) {
            let width = max(scroll.bounds.width, 40)
            if force || abs(width - lastLayoutWidth) > 0.5 {
                lastLayoutWidth = width
                view.textContainer?.containerSize = NSSize(width: width, height: CGFloat.greatestFiniteMagnitude)
                view.frame.size.width = width
                view.layoutManager?.ensureLayout(for: view.textContainer!)
            }
            let used = view.layoutManager?.usedRect(for: view.textContainer!) ?? .zero
            let line = ceil(view.font?.boundingRectForFont.height ?? 18)
            var height = max(line, ceil(used.height + view.textContainerInset.height * 2))
            let capped = min(height, parent.maxHeight)
            scroll.hasVerticalScroller = height > parent.maxHeight + 1
            view.frame.size.height = max(capped, height)
            guard abs(capped - lastReportedHeight) >= 1 else { return }
            lastReportedHeight = capped
            DispatchQueue.main.async {
                self.parent.onHeightChange(capped)
            }
        }
    }
}

final class MailNSTextView: NSTextView {
    var onSelectionChange: (() -> Void)?
    var onBeginSelection: (() -> Void)?
    var onCommitSelection: ((NSEvent) -> Void)?
    var onComposerKey: ((NSEvent) -> Bool)?
    var onComposerPaste: ((ComposerPasteRequest) -> Bool)?
    var onComposerFilesDropped: (([URL]) -> Bool)?
    var onComposerFileDropTargeted: ((Bool) -> Void)?
    var interceptsFileDrops = false
    var isMouseSelecting = false

    static func make(editable: Bool) -> MailNSTextView {
        let view = MailNSTextView(frame: .zero)
        view.minSize = NSSize(width: 0, height: 0)
        view.maxSize = NSSize(width: CGFloat.greatestFiniteMagnitude, height: CGFloat.greatestFiniteMagnitude)
        view.isVerticallyResizable = true
        view.isHorizontallyResizable = false
        view.textContainer?.widthTracksTextView = true
        view.textContainer?.containerSize = NSSize(width: 0, height: CGFloat.greatestFiniteMagnitude)
        view.drawsBackground = false
        view.backgroundColor = .clear
        view.clipsToBounds = true
        view.isEditable = editable
        view.isSelectable = true
        view.isRichText = false
        view.allowsUndo = editable
        view.font = NSFont.systemFont(ofSize: NSFont.systemFontSize)
        view.textColor = .labelColor
        view.textContainerInset = NSSize(width: 0, height: 2)
        view.isAutomaticSpellingCorrectionEnabled = editable
        view.focusRingType = .none
        return view
    }

    override var intrinsicContentSize: NSSize {
        layoutManager?.ensureLayout(for: textContainer!)
        let used = layoutManager?.usedRect(for: textContainer!) ?? .zero
        return NSSize(
            width: NSView.noIntrinsicMetric,
            height: ceil(used.height + textContainerInset.height * 2 + 2)
        )
    }

    override func didChangeText() {
        super.didChangeText()
        invalidateIntrinsicContentSize()
    }

    override func setSelectedRange(_ charRange: NSRange) {
        super.setSelectedRange(charRange)
        onSelectionChange?()
    }

    override func mouseDown(with event: NSEvent) {
        isMouseSelecting = true
        onBeginSelection?()
        super.mouseDown(with: event)
    }

    override func mouseUp(with event: NSEvent) {
        super.mouseUp(with: event)
        isMouseSelecting = false
        onCommitSelection?(event)
    }

    override func resignFirstResponder() -> Bool {
        isMouseSelecting = false
        return super.resignFirstResponder()
    }

    override func keyDown(with event: NSEvent) {
        if let onComposerKey, onComposerKey(event) {
            return
        }
        super.keyDown(with: event)
    }

    override func paste(_ sender: Any?) {
        if isEditable, let onComposerPaste, onComposerPaste(.formatted) {
            return
        }
        super.paste(sender)
    }

    override func pasteAsPlainText(_ sender: Any?) {
        if isEditable, let onComposerPaste, onComposerPaste(.matchStyle) {
            return
        }
        super.pasteAsPlainText(sender)
    }

    override func performFindPanelAction(_ sender: Any?) {}

    override func draggingEntered(_ sender: NSDraggingInfo) -> NSDragOperation {
        guard interceptsFileDrops, isEditable, Self.looksLikeFileDrop(sender) else {
            return super.draggingEntered(sender)
        }
        onComposerFileDropTargeted?(true)
        return .copy
    }

    override func draggingUpdated(_ sender: NSDraggingInfo) -> NSDragOperation {
        guard interceptsFileDrops, isEditable, Self.looksLikeFileDrop(sender) else {
            return super.draggingUpdated(sender)
        }
        return .copy
    }

    override func draggingExited(_ sender: NSDraggingInfo?) {
        onComposerFileDropTargeted?(false)
        super.draggingExited(sender)
    }

    override func draggingEnded(_ sender: NSDraggingInfo) {
        onComposerFileDropTargeted?(false)
        super.draggingEnded(sender)
    }

    override func prepareForDragOperation(_ sender: NSDraggingInfo) -> Bool {
        if interceptsFileDrops, isEditable, Self.looksLikeFileDrop(sender) {
            return true
        }
        return super.prepareForDragOperation(sender)
    }

    override func performDragOperation(_ sender: NSDraggingInfo) -> Bool {
        onComposerFileDropTargeted?(false)
        let urls = Self.fileURLs(from: sender)
        if interceptsFileDrops, isEditable, !urls.isEmpty, let onComposerFilesDropped {
            return onComposerFilesDropped(urls)
        }
        return super.performDragOperation(sender)
    }

    private static func looksLikeFileDrop(_ sender: NSDraggingInfo) -> Bool {
        sender.draggingPasteboard.availableType(from: [.fileURL]) != nil
    }

    private static func fileURLs(from sender: NSDraggingInfo) -> [URL] {
        let urls = sender.draggingPasteboard.readObjects(
            forClasses: [NSURL.self],
            options: [.urlReadingFileURLsOnly: true]
        ) as? [URL] ?? []
        return urls.filter { url in
            guard url.isFileURL else { return false }
            var isDirectory: ObjCBool = false
            return FileManager.default.fileExists(atPath: url.path, isDirectory: &isDirectory)
                && !isDirectory.boolValue
        }
    }

    override func rightMouseDown(with event: NSEvent) {
        nextResponder?.rightMouseDown(with: event)
    }

    override func menu(for event: NSEvent) -> NSMenu? {
        nil
    }
}
