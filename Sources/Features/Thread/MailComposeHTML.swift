import AppKit

enum MailTextBlock: String, Sendable {
    case body
    case h1
    case h2
    case h3
    case quote
    case pre
}

extension NSAttributedString.Key {
    static let mailBlock = NSAttributedString.Key("z8l.mailBlock")
}

enum MailComposeStyle {
    static var bodySize: CGFloat { NSFont.systemFontSize }

    static var bodyAttributes: [NSAttributedString.Key: Any] {
        attributes(for: .body)
    }

    static func attributes(for block: MailTextBlock) -> [NSAttributedString.Key: Any] {
        let paragraph = NSMutableParagraphStyle()
        paragraph.lineSpacing = 1.2
        switch block {
        case .quote:
            paragraph.firstLineHeadIndent = 16
            paragraph.headIndent = 16
        default:
            paragraph.firstLineHeadIndent = 0
            paragraph.headIndent = 0
        }
        return [
            .font: font(for: block, italic: false, bold: block == .h1 || block == .h2 || block == .h3),
            .foregroundColor: NSColor.labelColor,
            .paragraphStyle: paragraph,
            .underlineStyle: 0,
            .mailBlock: block.rawValue,
        ]
    }

    static func font(for block: MailTextBlock, italic: Bool, bold: Bool) -> NSFont {
        if block == .pre {
            let base = NSFont.monospacedSystemFont(ofSize: 12, weight: .regular)
            var mask: NSFontTraitMask = []
            if italic { mask.insert(.italicFontMask) }
            if bold { mask.insert(.boldFontMask) }
            if mask.isEmpty { return base }
            return NSFontManager.shared.convert(base, toHaveTrait: mask)
        }
        let size: CGFloat
        var wantBold = bold
        switch block {
        case .h1:
            size = 22
            wantBold = true
        case .h2:
            size = 18
            wantBold = true
        case .h3:
            size = 16
            wantBold = true
        case .body, .quote, .pre:
            size = bodySize
        }
        let base = NSFont.systemFont(ofSize: size)
        var mask: NSFontTraitMask = []
        if wantBold { mask.insert(.boldFontMask) }
        if italic { mask.insert(.italicFontMask) }
        if mask.isEmpty { return base }
        return NSFontManager.shared.convert(base, toHaveTrait: mask)
    }

    static func block(from attrs: [NSAttributedString.Key: Any]) -> MailTextBlock {
        if let raw = attrs[.mailBlock] as? String, let block = MailTextBlock(rawValue: raw) {
            return block
        }
        if let font = attrs[.font] as? NSFont, isMono(font) {
            return .pre
        }
        if let font = attrs[.font] as? NSFont {
            if font.pointSize >= 21 { return .h1 }
            if font.pointSize >= 17 { return .h2 }
            if font.pointSize >= 15.5, NSFontManager.shared.traits(of: font).contains(.boldFontMask) {
                return .h3
            }
        }
        if let paragraph = attrs[.paragraphStyle] as? NSParagraphStyle, paragraph.headIndent >= 12 {
            return .quote
        }
        return .body
    }

    static func isMono(_ font: NSFont) -> Bool {
        font.fontDescriptor.symbolicTraits.contains(.monoSpace)
            || font.fontName.lowercased().contains("mono")
            || font.fontName.lowercased().contains("menlo")
            || font.fontName.lowercased().contains("courier")
    }
}

enum ComposeColorPreset: String, CaseIterable, Identifiable {
    case `default`
    case highlight
    case callout
    case warn
    case mute
    case code

    var id: String { rawValue }

    var title: String {
        switch self {
        case .default: "Default"
        case .highlight: "Highlight"
        case .callout: "Callout"
        case .warn: "Warn"
        case .mute: "Mute"
        case .code: "Code"
        }
    }

    var foreground: NSColor? {
        switch self {
        case .default, .highlight, .code: nil
        case .callout: NSColor(srgbRed: 1, green: 1, blue: 1, alpha: 1)
        case .warn: NSColor(srgbRed: 0.24, green: 0.15, blue: 0.14, alpha: 1)
        case .mute: NSColor(srgbRed: 0.37, green: 0.39, blue: 0.41, alpha: 1)
        }
    }

    var background: NSColor? {
        switch self {
        case .default, .mute, .code: nil
        case .highlight: NSColor(srgbRed: 1, green: 0.96, blue: 0.62, alpha: 1)
        case .callout: NSColor(srgbRed: 26 / 255, green: 115 / 255, blue: 232 / 255, alpha: 1)
        case .warn: NSColor(srgbRed: 1, green: 0.80, blue: 0.50, alpha: 1)
        }
    }
}

enum MailComposeHTML {
    static let textSwatches: [NSColor?] = [
        nil,
        NSColor(srgbRed: 0.82, green: 0.18, blue: 0.18, alpha: 1),
        NSColor(srgbRed: 0.90, green: 0.45, blue: 0.08, alpha: 1),
        NSColor(srgbRed: 0.72, green: 0.53, blue: 0.04, alpha: 1),
        NSColor(srgbRed: 0.18, green: 0.52, blue: 0.24, alpha: 1),
        NSColor(srgbRed: 0.08, green: 0.48, blue: 0.52, alpha: 1),
        NSColor(srgbRed: 0.18, green: 0.38, blue: 0.82, alpha: 1),
        NSColor(srgbRed: 0.48, green: 0.22, blue: 0.68, alpha: 1),
    ]

    static let fillSwatches: [NSColor?] = [
        nil,
        NSColor(srgbRed: 1, green: 0.96, blue: 0.62, alpha: 1),
        NSColor(srgbRed: 1, green: 0.80, blue: 0.50, alpha: 1),
        NSColor(srgbRed: 0.78, green: 0.94, blue: 0.78, alpha: 1),
        NSColor(srgbRed: 0.72, green: 0.93, blue: 0.94, alpha: 1),
        NSColor(srgbRed: 0.98, green: 0.78, blue: 0.88, alpha: 1),
        NSColor(srgbRed: 0.85, green: 0.78, blue: 0.96, alpha: 1),
        NSColor(srgbRed: 0.82, green: 0.88, blue: 0.98, alpha: 1),
    ]

    static func isBlank(_ value: String) -> Bool {
        let text = MailHTML.looksLikeHTML(value) ? QuoteClipper.htmlToText(value) : value
        return text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    static func wrapPlain(_ text: String) -> String {
        wrapReply(text)
    }

    /// Blank lines become `<br><br>` so NSTextView keeps paragraph spacing.
    static func wrapReply(_ text: String) -> String {
        let normalized = text
            .replacingOccurrences(of: "\r\n", with: "\n")
            .replacingOccurrences(of: "\r", with: "\n")
        let paragraphs = normalized
            .components(separatedBy: "\n\n")
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
        let chunks = paragraphs.isEmpty
            ? [normalized.trimmingCharacters(in: .whitespacesAndNewlines)]
            : paragraphs
        let inner = chunks.map { paragraph in
            paragraph
                .split(omittingEmptySubsequences: false, whereSeparator: \.isNewline)
                .map { escape(String($0).trimmingCharacters(in: .whitespaces)) }
                .joined(separator: "<br>")
        }.joined(separator: "<br><br>")
        return "<div dir=\"ltr\">\(inner)</div>"
    }

    static func html(from attributed: NSAttributedString) -> String {
        let ns = attributed.string as NSString
        guard ns.length > 0 else { return "" }
        var blocks: [String] = []
        var bodyLines: [String] = []
        var location = 0

        func flushBody() {
            guard !bodyLines.isEmpty else { return }
            let inner = bodyLines.joined(separator: "<br>")
            blocks.append("<div>\(inner.isEmpty ? "<br>" : inner)</div>")
            bodyLines.removeAll(keepingCapacity: true)
        }

        while location < ns.length {
            let para = ns.paragraphRange(for: NSRange(location: location, length: 0))
            let inner = stripTrailingNewline(para, in: ns)
            let sample = attributed.attributes(at: para.location, effectiveRange: nil)
            let block = MailComposeStyle.block(from: sample)
            let body: String
            if inner.length == 0 {
                body = ""
            } else {
                body = encodeRuns(attributed, range: inner, block: block)
            }
            if block == .body {
                bodyLines.append(body)
            } else {
                flushBody()
                blocks.append(wrapBlock(body.isEmpty ? "<br>" : body, block: block))
            }
            location = NSMaxRange(para)
        }
        flushBody()
        return "<div dir=\"ltr\">\(blocks.joined())</div>"
    }

    static func attributedString(fromHTML html: String) -> NSAttributedString {
        let trimmed = html.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else {
            return NSAttributedString(string: "", attributes: MailComposeStyle.bodyAttributes)
        }
        if !MailHTML.looksLikeHTML(trimmed) {
            return NSAttributedString(string: html, attributes: MailComposeStyle.bodyAttributes)
        }
        let dark = NSApp.effectiveAppearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
        let rendered = NSMutableAttributedString(MailRichText.attributed(html: trimmed, dark: dark))
        if rendered.length == 0 {
            return NSAttributedString(string: "", attributes: MailComposeStyle.bodyAttributes)
        }
        let full = NSRange(location: 0, length: rendered.length)
        rendered.enumerateAttributes(in: full) { attrs, range, _ in
            var next = attrs
            if next[.mailBlock] == nil {
                next[.mailBlock] = MailComposeStyle.block(from: attrs).rawValue
            }
            if let url = attrs[.link] as? URL, url.scheme?.lowercased() == "mailto" {
                let email = String(url.absoluteString.dropFirst("mailto:".count))
                    .removingPercentEncoding ?? url.absoluteString
                next[.mailMentionEmail] = email.lowercased()
            }
            rendered.setAttributes(next, range: range)
        }
        return rendered
    }

    static func appendQuote(_ quote: String, toHTML html: String) -> String {
        let result = NSMutableAttributedString(attributedString: attributedString(fromHTML: html))
        appendQuotedContent(quote, onto: result)
        return Self.html(from: result)
    }

    static func quotedAttributedString(from source: String) -> NSAttributedString {
        let result = NSMutableAttributedString()
        appendQuotedContent(source, onto: result)
        return result
    }

    static func removingQuoteBlocks(fromHTML html: String) -> String {
        let source = NSMutableAttributedString(attributedString: attributedString(fromHTML: html))
        guard source.length > 0 else { return "" }
        var ranges: [NSRange] = []
        source.enumerateAttributes(in: NSRange(location: 0, length: source.length)) { attrs, range, _ in
            if MailComposeStyle.block(from: attrs) == .quote {
                ranges.append(range)
            }
        }
        for range in ranges.reversed() {
            source.deleteCharacters(in: range)
        }
        return Self.html(from: source)
    }

    private static func appendQuotedContent(_ quote: String, onto result: NSMutableAttributedString) {
        if result.length > 0, result.string.last != "\n" {
            result.append(NSAttributedString(string: "\n", attributes: MailComposeStyle.bodyAttributes))
        }
        if result.length > 0 {
            result.append(NSAttributedString(string: "\n", attributes: MailComposeStyle.bodyAttributes))
        }
        if MailHTML.looksLikeHTML(quote) {
            let fragment = NSMutableAttributedString(attributedString: attributedString(fromHTML: quote))
            applyQuoteStyle(to: fragment)
            result.append(fragment)
            if fragment.length == 0 || fragment.string.last != "\n" {
                result.append(NSAttributedString(string: "\n", attributes: MailComposeStyle.attributes(for: .quote)))
            }
        } else {
            let lines = quote.split(omittingEmptySubsequences: false, whereSeparator: \.isNewline)
            for line in lines {
                var text = String(line)
                if text.hasPrefix("> ") {
                    text = String(text.dropFirst(2))
                } else if text == ">" {
                    text = ""
                }
                result.append(NSAttributedString(string: text + "\n", attributes: MailComposeStyle.attributes(for: .quote)))
            }
        }
        result.append(NSAttributedString(string: "\n", attributes: MailComposeStyle.bodyAttributes))
    }

    private static func applyQuoteStyle(to attributed: NSMutableAttributedString) {
        guard attributed.length > 0 else { return }
        attributed.enumerateAttributes(in: NSRange(location: 0, length: attributed.length)) { attrs, range, _ in
            var next = attrs
            next[.mailBlock] = MailTextBlock.quote.rawValue
            let paragraph = (attrs[.paragraphStyle] as? NSParagraphStyle)?.mutableCopy() as? NSMutableParagraphStyle
                ?? NSMutableParagraphStyle()
            paragraph.firstLineHeadIndent = max(paragraph.firstLineHeadIndent, 16)
            paragraph.headIndent = max(paragraph.headIndent, 16)
            next[.paragraphStyle] = paragraph
            attributed.setAttributes(next, range: range)
        }
    }

    private static func wrapBlock(_ inner: String, block: MailTextBlock) -> String {
        switch block {
        case .h1:
            return "<h1 style=\"margin:0 0 8px;font-size:22px\">\(inner)</h1>"
        case .h2:
            return "<h2 style=\"margin:0 0 8px;font-size:18px\">\(inner)</h2>"
        case .h3:
            return "<h3 style=\"margin:0 0 8px;font-size:16px\">\(inner)</h3>"
        case .quote:
            return "<blockquote style=\"margin:0 0 8px 0;border-left:2px solid #ccc;padding-left:12px\">\(inner)</blockquote>"
        case .pre:
            return "<pre style=\"font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:13px;background:#f1f3f4;padding:8px;white-space:pre-wrap;margin:0 0 8px\">\(inner)</pre>"
        case .body:
            return "<div>\(inner.isEmpty ? "<br>" : inner)</div>"
        }
    }

    private static func encodeRuns(
        _ attributed: NSAttributedString,
        range: NSRange,
        block: MailTextBlock
    ) -> String {
        var html = ""
        attributed.enumerateAttributes(in: range) { attrs, run, _ in
            let raw = (attributed.string as NSString).substring(with: run)
            html += encodeRun(raw, attrs: attrs, block: block)
        }
        return html
    }

    private static func encodeRun(_ raw: String, attrs: [NSAttributedString.Key: Any], block: MailTextBlock) -> String {
        let pieces = raw.split(omittingEmptySubsequences: false, whereSeparator: \.isNewline)
        return pieces.enumerated().map { index, piece in
            var inner = escape(String(piece))
            if inner.isEmpty {
                return index < pieces.count - 1 ? "<br>" : ""
            }
            if let email = attrs[.mailMentionEmail] as? String {
                inner = "<a href=\"mailto:\(escapeAttribute(email))\">\(inner)</a>"
            }
            let font = attrs[.font] as? NSFont
            let traits = font.map { NSFontManager.shared.traits(of: $0) } ?? []
            let mono = font.map { MailComposeStyle.isMono($0) } ?? false
            if mono, block != .pre {
                inner = "<code style=\"font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:0.9em\">\(inner)</code>"
            }
            let heading = block == .h1 || block == .h2 || block == .h3
            if traits.contains(.boldFontMask), !heading {
                inner = "<b>\(inner)</b>"
            }
            if traits.contains(.italicFontMask) {
                inner = "<i>\(inner)</i>"
            }
            if let underline = attrs[.underlineStyle] as? Int, underline != 0 {
                inner = "<u>\(inner)</u>"
            }
            var css: [String] = []
            if let color = attrs[.foregroundColor] as? NSColor,
               !isDefaultForeground(color),
               let hex = color.mailHex
            {
                css.append("color:\(hex)")
            }
            if let background = attrs[.backgroundColor] as? NSColor, let hex = background.mailHex {
                css.append("background-color:\(hex)")
            }
            if !css.isEmpty {
                inner = "<span style=\"\(css.joined(separator: ";"))\">\(inner)</span>"
            }
            if index < pieces.count - 1 {
                inner += "<br>"
            }
            return inner
        }.joined()
    }

    private static func stripTrailingNewline(_ range: NSRange, in ns: NSString) -> NSRange {
        guard range.length > 0 else { return range }
        let last = ns.substring(with: NSRange(location: NSMaxRange(range) - 1, length: 1))
        if last == "\n" {
            return NSRange(location: range.location, length: range.length - 1)
        }
        return range
    }

    private static func isDefaultForeground(_ color: NSColor) -> Bool {
        let hex = color.mailHex
        return hex == NSColor.labelColor.mailHex || hex == NSColor.textColor.mailHex
    }

    static func escape(_ value: String) -> String {
        value
            .replacingOccurrences(of: "&", with: "&amp;")
            .replacingOccurrences(of: "<", with: "&lt;")
            .replacingOccurrences(of: ">", with: "&gt;")
    }

    static func escapeAttribute(_ value: String) -> String {
        escape(value).replacingOccurrences(of: "\"", with: "&quot;")
    }
}

extension NSColor {
    var mailHex: String? {
        guard let rgb = usingColorSpace(.sRGB) else { return nil }
        let red = Int((rgb.redComponent * 255).rounded())
        let green = Int((rgb.greenComponent * 255).rounded())
        let blue = Int((rgb.blueComponent * 255).rounded())
        return String(
            format: "#%02X%02X%02X",
            min(255, max(0, red)),
            min(255, max(0, green)),
            min(255, max(0, blue))
        )
    }

    static func fromMailHex(_ hex: String) -> NSColor? {
        var value = hex.trimmingCharacters(in: .whitespacesAndNewlines)
        if value.hasPrefix("#") { value.removeFirst() }
        guard value.count == 6, let int = UInt32(value, radix: 16) else { return nil }
        return NSColor(
            srgbRed: CGFloat((int >> 16) & 0xFF) / 255,
            green: CGFloat((int >> 8) & 0xFF) / 255,
            blue: CGFloat(int & 0xFF) / 255,
            alpha: 1
        )
    }
}
