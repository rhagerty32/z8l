import AppKit

enum ComposerFormatCommand {
    case toggleBold
    case toggleItalic
    case toggleUnderline
    case quote
    case codeBlock
    case inlineCode
    case applyBlock(MailTextBlock)
    case clearFormatting
    case foregroundHex(String?)
    case backgroundHex(String?)
    case preset(ComposeColorPreset)
}

struct ComposerFormatState: Equatable {
    var bold = false
    var italic = false
    var underline = false
    var block: MailTextBlock = .body
}

enum ComposerMarkdown {
    static func apply(_ command: ComposerFormatCommand, to view: NSTextView) {
        switch command {
        case .toggleBold:
            toggleTrait(.boldFontMask, in: view)
        case .toggleItalic:
            toggleTrait(.italicFontMask, in: view)
        case .toggleUnderline:
            toggleUnderline(in: view)
        case .applyBlock(let block):
            applyBlock(block, to: view)
        case .quote:
            applyBlock(currentBlock(in: view) == .quote ? .body : .quote, to: view)
        case .codeBlock:
            applyBlock(currentBlock(in: view) == .pre ? .body : .pre, to: view)
        case .inlineCode:
            applyInlineCode(to: view)
        case .foregroundHex(let hex):
            applyColor(.foregroundColor, color: hex.flatMap(NSColor.fromMailHex), to: view, clearUses: NSColor.labelColor)
        case .backgroundHex(let hex):
            applyColor(.backgroundColor, color: hex.flatMap(NSColor.fromMailHex), to: view, clearUses: nil)
        case .preset(let preset):
            applyPreset(preset, to: view)
        case .clearFormatting:
            clearFormatting(in: view)
        }
    }

    static func formatState(of view: NSTextView) -> ComposerFormatState {
        let attrs = typingOrSelection(in: view)
        let font = attrs[.font] as? NSFont
        let traits = font.map { NSFontManager.shared.traits(of: $0) } ?? []
        let underline = (attrs[.underlineStyle] as? Int) ?? 0
        return ComposerFormatState(
            bold: traits.contains(.boldFontMask),
            italic: traits.contains(.italicFontMask),
            underline: underline != 0,
            block: MailComposeStyle.block(from: attrs)
        )
    }

    static func moveLines(in view: NSTextView, offset: Int) -> Bool {
        guard offset == 1 || offset == -1 else { return false }
        guard let storage = view.textStorage else { return false }
        let ns = storage.string as NSString
        guard ns.length > 0 else { return true }
        let raw = view.selectedRange()
        let location = min(max(0, raw.location), ns.length)
        let length = min(max(0, raw.length), ns.length - location)
        let selection = NSRange(location: location, length: length)
        let lines = lineRange(covering: selection, in: ns)
        if offset < 0 {
            guard lines.location > 0 else { return true }
            let neighbor = ns.paragraphRange(for: NSRange(location: lines.location - 1, length: 0))
            return swapAdjacentParagraphs(
                first: neighbor,
                second: lines,
                movingSecond: true,
                selection: selection,
                in: view
            )
        }
        let end = NSMaxRange(lines)
        guard end < ns.length else { return true }
        let neighbor = ns.paragraphRange(for: NSRange(location: end, length: 0))
        return swapAdjacentParagraphs(
            first: lines,
            second: neighbor,
            movingSecond: false,
            selection: selection,
            in: view
        )
    }

    static func handleReplacement(
        _ replacement: String,
        range: NSRange,
        in view: NSTextView
    ) -> Bool {
        if replacement == " " || replacement == "\n" {
            return convertLinePrefix(inserting: replacement, range: range, in: view)
        }
        if replacement == "`" {
            return closeMarker("`", range: range, in: view, style: .code)
        }
        if replacement == "*" {
            return closeEmphasis(range: range, in: view)
        }
        return false
    }

    static func toggleTrait(_ trait: NSFontTraitMask, in view: NSTextView) {
        let range = view.selectedRange()
        if range.length == 0 {
            var attrs = view.typingAttributes
            let font = (attrs[.font] as? NSFont) ?? NSFont.systemFont(ofSize: MailComposeStyle.bodySize)
            attrs[.font] = flipped(font, trait: trait)
            view.typingAttributes = attrs
            return
        }
        view.textStorage?.enumerateAttribute(.font, in: range) { value, run, _ in
            let font = (value as? NSFont) ?? NSFont.systemFont(ofSize: MailComposeStyle.bodySize)
            view.textStorage?.addAttribute(.font, value: flipped(font, trait: trait), range: run)
        }
        view.didChangeText()
    }

    static func toggleUnderline(in view: NSTextView) {
        let range = view.selectedRange()
        if range.length == 0 {
            var attrs = view.typingAttributes
            let current = (attrs[.underlineStyle] as? Int) ?? 0
            attrs[.underlineStyle] = current == 0 ? NSUnderlineStyle.single.rawValue : 0
            view.typingAttributes = attrs
            return
        }
        let current = (view.textStorage?.attribute(.underlineStyle, at: range.location, effectiveRange: nil) as? Int) ?? 0
        let next = current == 0 ? NSUnderlineStyle.single.rawValue : 0
        view.textStorage?.addAttribute(.underlineStyle, value: next, range: range)
        view.didChangeText()
    }

    private static func flipped(_ font: NSFont, trait: NSFontTraitMask) -> NSFont {
        let traits = NSFontManager.shared.traits(of: font)
        if traits.contains(trait) {
            return NSFontManager.shared.convert(font, toNotHaveTrait: trait)
        }
        return NSFontManager.shared.convert(font, toHaveTrait: trait)
    }

    static func applyBlock(_ block: MailTextBlock, to view: NSTextView) {
        guard let storage = view.textStorage else { return }
        let ns = storage.string as NSString
        let selection = view.selectedRange()
        let para = ns.paragraphRange(for: NSRange(location: min(selection.location, ns.length), length: 0))
        let inner = para.length > 0 && ns.substring(with: NSRange(location: NSMaxRange(para) - 1, length: 1)) == "\n"
            ? NSRange(location: para.location, length: para.length - 1)
            : para
        guard inner.length >= 0 else { return }
        storage.beginEditing()
        if inner.length == 0 {
            var attrs = view.typingAttributes
            mergeBlock(block, into: &attrs, existingFont: attrs[.font] as? NSFont)
            view.typingAttributes = attrs
        } else {
            storage.enumerateAttributes(in: inner) { existing, run, _ in
                var attrs = existing
                mergeBlock(block, into: &attrs, existingFont: existing[.font] as? NSFont)
                storage.setAttributes(attrs, range: run)
            }
        }
        storage.endEditing()
        var typing = view.typingAttributes
        mergeBlock(block, into: &typing, existingFont: typing[.font] as? NSFont)
        view.typingAttributes = typing
        view.didChangeText()
    }

    static func clearFormatting(in view: NSTextView) {
        view.typingAttributes = MailComposeStyle.bodyAttributes
    }

    private static func mergeBlock(
        _ block: MailTextBlock,
        into attrs: inout [NSAttributedString.Key: Any],
        existingFont: NSFont?
    ) {
        let traits = existingFont.map { NSFontManager.shared.traits(of: $0) } ?? []
        let italic = traits.contains(.italicFontMask)
        let bold = traits.contains(.boldFontMask)
        attrs[.font] = MailComposeStyle.font(for: block, italic: italic, bold: bold)
        attrs[.mailBlock] = block.rawValue
        let paragraph = NSMutableParagraphStyle()
        paragraph.lineSpacing = 1.2
        if block == .quote {
            paragraph.firstLineHeadIndent = 16
            paragraph.headIndent = 16
        }
        attrs[.paragraphStyle] = paragraph
    }

    private static func applyInlineCode(to view: NSTextView) {
        let range = view.selectedRange()
        let font = MailComposeStyle.font(for: .pre, italic: false, bold: false)
        if range.length == 0 {
            var attrs = view.typingAttributes
            attrs[.font] = font
            view.typingAttributes = attrs
            return
        }
        view.textStorage?.addAttribute(.font, value: font, range: range)
        view.didChangeText()
    }

    private static func applyColor(
        _ key: NSAttributedString.Key,
        color: NSColor?,
        to view: NSTextView,
        clearUses: NSColor?
    ) {
        let range = view.selectedRange()
        if range.length == 0 {
            var attrs = view.typingAttributes
            if let color {
                attrs[key] = color
            } else if let clearUses {
                attrs[key] = clearUses
            } else {
                attrs.removeValue(forKey: key)
            }
            view.typingAttributes = attrs
            return
        }
        guard let storage = view.textStorage else { return }
        storage.beginEditing()
        if let color {
            storage.addAttribute(key, value: color, range: range)
        } else if let clearUses {
            storage.addAttribute(key, value: clearUses, range: range)
        } else {
            storage.removeAttribute(key, range: range)
        }
        storage.endEditing()
        view.didChangeText()
    }

    private static func applyPreset(_ preset: ComposeColorPreset, to view: NSTextView) {
        if preset == .code {
            applyInlineCode(to: view)
        } else if currentBlock(in: view) == .pre, preset != .code {
            applyBlock(.body, to: view)
        }
        applyColor(.foregroundColor, color: preset.foreground, to: view, clearUses: NSColor.labelColor)
        applyColor(.backgroundColor, color: preset.background, to: view, clearUses: nil)
    }

    private static func currentBlock(in view: NSTextView) -> MailTextBlock {
        MailComposeStyle.block(from: typingOrSelection(in: view))
    }

    private static func typingOrSelection(in view: NSTextView) -> [NSAttributedString.Key: Any] {
        let range = view.selectedRange()
        if range.length > 0, let storage = view.textStorage, NSMaxRange(range) <= storage.length {
            return storage.attributes(at: range.location, effectiveRange: nil)
        }
        return view.typingAttributes
    }

    private static func lineRange(covering selection: NSRange, in ns: NSString) -> NSRange {
        var probe = selection
        if probe.length > 0 {
            let lastIndex = NSMaxRange(probe) - 1
            if lastIndex >= 0, lastIndex < ns.length, isNewline(ns.character(at: lastIndex)) {
                probe.length -= 1
                if probe.length > 0,
                   ns.character(at: lastIndex) == 0x0A,
                   ns.character(at: lastIndex - 1) == 0x0D
                {
                    probe.length -= 1
                }
            }
        }
        let location = min(probe.location, ns.length)
        let length = min(max(0, probe.length), ns.length - location)
        return ns.paragraphRange(for: NSRange(location: location, length: length))
    }

    private static func swapAdjacentParagraphs(
        first: NSRange,
        second: NSRange,
        movingSecond: Bool,
        selection: NSRange,
        in view: NSTextView
    ) -> Bool {
        guard let storage = view.textStorage else { return false }
        let union = NSUnionRange(first, second)
        let firstText = storage.attributedSubstring(from: first)
        let secondText = storage.attributedSubstring(from: second)
        let joined = joinMovingNewlineIfNeeded(firstText, secondText)
        guard view.shouldChangeText(in: union, replacementString: joined.text.string) else {
            return true
        }
        storage.replaceCharacters(in: union, with: joined.text)
        let origin = movingSecond ? second : first
        let moved = movingSecond
            ? NSRange(location: first.location, length: joined.secondLength)
            : NSRange(location: first.location + joined.secondLength, length: joined.firstLength)
        view.setSelectedRange(selectionMapped(selection, from: origin, to: moved))
        view.didChangeText()
        return true
    }

    private static func joinMovingNewlineIfNeeded(
        _ first: NSAttributedString,
        _ second: NSAttributedString
    ) -> (text: NSAttributedString, firstLength: Int, secondLength: Int) {
        let firstBreak = newlineSuffixLength(first.string as NSString)
        let secondBreak = newlineSuffixLength(second.string as NSString)
        let result = NSMutableAttributedString()
        if firstBreak > 0, secondBreak == 0 {
            let body = NSRange(location: 0, length: first.length - firstBreak)
            let br = NSRange(location: first.length - firstBreak, length: firstBreak)
            result.append(second)
            result.append(first.attributedSubstring(from: br))
            result.append(first.attributedSubstring(from: body))
            return (result, first.length - firstBreak, second.length + firstBreak)
        }
        result.append(second)
        result.append(first)
        return (result, first.length, second.length)
    }

    private static func selectionMapped(_ selection: NSRange, from origin: NSRange, to moved: NSRange) -> NSRange {
        let start = selection.location - origin.location
        let end = NSMaxRange(selection) - origin.location
        let clampedStart = min(max(0, start), moved.length)
        let clampedEnd = min(max(clampedStart, end), moved.length)
        return NSRange(location: moved.location + clampedStart, length: clampedEnd - clampedStart)
    }

    private static func newlineSuffixLength(_ ns: NSString) -> Int {
        guard ns.length > 0 else { return 0 }
        let last = ns.character(at: ns.length - 1)
        if last == 0x0A {
            if ns.length > 1, ns.character(at: ns.length - 2) == 0x0D { return 2 }
            return 1
        }
        if isNewline(last) { return 1 }
        return 0
    }

    private static func isNewline(_ character: unichar) -> Bool {
        character == 0x0A || character == 0x0D || character == 0x2029
    }

    private static func convertLinePrefix(inserting: String, range: NSRange, in view: NSTextView) -> Bool {
        guard let storage = view.textStorage else { return false }
        let ns = storage.string as NSString
        let para = ns.paragraphRange(for: NSRange(location: range.location, length: 0))
        guard range.location >= para.location else { return false }
        let prefixRange = NSRange(location: para.location, length: range.location - para.location)
        let prefix = ns.substring(with: prefixRange)
        let block: MailTextBlock?
        if inserting == " " {
            switch prefix {
            case "#": block = .h1
            case "##": block = .h2
            case "###": block = .h3
            case ">": block = .quote
            default: block = nil
            }
        } else if inserting == "\n", prefix == "```" || prefix.hasPrefix("```") {
            block = .pre
        } else {
            block = nil
        }
        guard let block else { return false }
        guard view.shouldChangeText(in: prefixRange, replacementString: "") else { return false }
        storage.replaceCharacters(in: prefixRange, with: "")
        view.setSelectedRange(NSRange(location: para.location, length: 0))
        applyBlock(block, to: view)
        if inserting == "\n" {
            view.insertText("\n", replacementRange: view.selectedRange())
        }
        return true
    }

    private enum WrapStyle {
        case bold
        case italic
        case code
    }

    private static func closeEmphasis(range: NSRange, in view: NSTextView) -> Bool {
        guard let storage = view.textStorage else { return false }
        let ns = storage.string as NSString
        if range.location > 0,
           ns.substring(with: NSRange(location: range.location - 1, length: 1)) == "*"
        {
            if closeMarker("**", range: NSRange(location: range.location - 1, length: 0), in: view, style: .bold, consumePrior: 1) {
                return true
            }
        }
        return closeMarker("*", range: range, in: view, style: .italic)
    }

    private static func closeMarker(
        _ marker: String,
        range: NSRange,
        in view: NSTextView,
        style: WrapStyle,
        consumePrior: Int = 0
    ) -> Bool {
        guard let storage = view.textStorage else { return false }
        let ns = storage.string as NSString
        let para = ns.paragraphRange(for: NSRange(location: range.location, length: 0))
        let searchEnd = range.location
        guard searchEnd > para.location else { return false }
        let search = NSRange(location: para.location, length: searchEnd - para.location)
        guard let open = lastRange(of: marker, in: ns, search: search) else { return false }
        if style == .italic, open.location > para.location {
            let before = ns.substring(with: NSRange(location: open.location - 1, length: 1))
            if before == "*" { return false }
        }
        let inner = NSRange(location: NSMaxRange(open), length: searchEnd - NSMaxRange(open))
        guard inner.length > 0 else { return false }
        let deleteTrailing = consumePrior
        let replace = NSRange(
            location: open.location,
            length: inner.length + marker.count + deleteTrailing
        )
        guard view.shouldChangeText(in: replace, replacementString: ns.substring(with: inner)) else {
            return false
        }
        let content = ns.substring(with: inner)
        storage.replaceCharacters(
            in: NSRange(location: open.location, length: inner.length + marker.count + deleteTrailing),
            with: content
        )
        let styled = NSRange(location: open.location, length: (content as NSString).length)
        applyWrap(style, range: styled, in: view)
        view.setSelectedRange(NSRange(location: NSMaxRange(styled), length: 0))
        view.didChangeText()
        return true
    }

    private static func applyWrap(_ style: WrapStyle, range: NSRange, in view: NSTextView) {
        guard let storage = view.textStorage, range.length > 0 else { return }
        switch style {
        case .bold:
            storage.enumerateAttribute(.font, in: range) { value, run, _ in
                let font = (value as? NSFont) ?? NSFont.systemFont(ofSize: MailComposeStyle.bodySize)
                storage.addAttribute(.font, value: NSFontManager.shared.convert(font, toHaveTrait: .boldFontMask), range: run)
            }
        case .italic:
            storage.enumerateAttribute(.font, in: range) { value, run, _ in
                let font = (value as? NSFont) ?? NSFont.systemFont(ofSize: MailComposeStyle.bodySize)
                storage.addAttribute(.font, value: NSFontManager.shared.convert(font, toHaveTrait: .italicFontMask), range: run)
            }
        case .code:
            storage.addAttribute(.font, value: MailComposeStyle.font(for: .pre, italic: false, bold: false), range: range)
        }
    }

    private static func lastRange(of needle: String, in ns: NSString, search: NSRange) -> NSRange? {
        var found: NSRange?
        var probe = search
        while probe.length >= (needle as NSString).length {
            let hit = ns.range(of: needle, options: [], range: probe)
            if hit.location == NSNotFound { break }
            found = hit
            let next = NSMaxRange(hit)
            if next >= NSMaxRange(search) { break }
            probe = NSRange(location: next, length: NSMaxRange(search) - next)
        }
        return found
    }
}
