import AppKit

enum ComposerPasteMarkdown {
    static func looksLike(_ raw: String) -> Bool {
        let text = normalize(raw)
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.count >= 4 else { return false }
        if MailHTML.looksLikeHTML(trimmed) { return false }

        var score = 0
        if text.contains("```") { score += 3 }
        if trimmed.range(of: #"\[[^\[\]]+\]\([^)\s]+\)"#, options: .regularExpression) != nil {
            score += 2
        }
        if trimmed.range(of: #"!\[[^\]]*\]\([^)\s]+\)"#, options: .regularExpression) != nil {
            score += 2
        }
        if trimmed.range(of: #"(\*\*[^*\n]{1,400}\*\*|__[^_\n]{1,400}__)"#, options: .regularExpression) != nil {
            score += 1
        }
        if trimmed.range(of: #"(\*[^*\n]{1,400}\*|_[^_\n]{1,400}_)"#, options: .regularExpression) != nil {
            score += 1
        }
        if trimmed.range(of: #"`[^`\n]+`"#, options: .regularExpression) != nil {
            score += 1
        }
        if trimmed.range(of: #"~~[^~\n]{1,400}~~"#, options: .regularExpression) != nil {
            score += 1
        }

        var headings = 0
        var lists = 0
        var quotes = 0
        for line in text.split(omittingEmptySubsequences: false, whereSeparator: \.isNewline) {
            let trimmedLine = line.trimmingCharacters(in: .whitespaces)
            if trimmedLine.range(of: #"^#{1,6}\s+\S"#, options: .regularExpression) != nil {
                headings += 1
            }
            if trimmedLine.range(of: #"^>\s?"#, options: .regularExpression) != nil, trimmedLine != ">" {
                quotes += 1
            }
            if trimmedLine.range(of: #"^([-*+]|\d+[.)])\s+\S"#, options: .regularExpression) != nil {
                lists += 1
            }
            if trimmedLine.range(of: #"^(-{3,}|\*{3,}|_{3,})$"#, options: .regularExpression) != nil {
                score += 1
            }
        }
        if headings > 0 { score += 2 }
        if lists >= 2 { score += 2 }
        else if lists == 1 { score += 1 }
        if quotes > 0 { score += 1 }
        return score >= 2
    }

    static func attributedString(from raw: String) -> NSAttributedString {
        let lines = normalize(raw).split(omittingEmptySubsequences: false, whereSeparator: \.isNewline).map(String.init)
        let result = NSMutableAttributedString()
        var index = 0
        while index < lines.count {
            let line = lines[index]
            let trimmed = line.trimmingCharacters(in: .whitespaces)

            if trimmed.hasPrefix("```") {
                index += 1
                var body: [String] = []
                while index < lines.count {
                    if lines[index].trimmingCharacters(in: .whitespaces).hasPrefix("```") {
                        index += 1
                        break
                    }
                    body.append(lines[index])
                    index += 1
                }
                appendBlock(body.joined(separator: "\n"), block: .pre, onto: result)
                continue
            }

            if trimmed.range(of: #"^(-{3,}|\*{3,}|_{3,})$"#, options: .regularExpression) != nil {
                appendBlock("", block: .body, onto: result)
                index += 1
                continue
            }

            if let heading = heading(from: trimmed) {
                appendInlineBlock(heading.text, block: heading.block, onto: result)
                index += 1
                continue
            }

            if trimmed.hasPrefix(">") {
                var quoted: [String] = []
                while index < lines.count {
                    let next = lines[index].trimmingCharacters(in: .whitespaces)
                    guard next.hasPrefix(">") else { break }
                    var inner = String(next.dropFirst())
                    if inner.hasPrefix(" ") { inner = String(inner.dropFirst()) }
                    quoted.append(inner)
                    index += 1
                }
                let nested = NSMutableAttributedString(
                    attributedString: attributedString(from: quoted.joined(separator: "\n"))
                )
                applyQuoteStyle(to: nested)
                ensureBlockBreak(onto: result)
                result.append(nested)
                continue
            }

            if listMarker(trimmed) != nil {
                while index < lines.count {
                    let next = lines[index].trimmingCharacters(in: .whitespaces)
                    guard let marker = listMarker(next) else { break }
                    appendInlineBlock(marker.prefix + marker.body, block: .body, onto: result)
                    index += 1
                }
                continue
            }

            if trimmed.isEmpty {
                if result.length > 0 {
                    appendNewline(onto: result, attributes: MailComposeStyle.bodyAttributes)
                }
                index += 1
                continue
            }

            var paragraph = line
            index += 1
            while index < lines.count {
                let next = lines[index]
                let nextTrim = next.trimmingCharacters(in: .whitespaces)
                if nextTrim.isEmpty { break }
                if nextTrim.hasPrefix("```") { break }
                if heading(from: nextTrim) != nil { break }
                if nextTrim.hasPrefix(">") { break }
                if listMarker(nextTrim) != nil { break }
                paragraph += "\n" + next
                index += 1
            }
            appendInlineBlock(paragraph, block: .body, onto: result)
        }
        return result
    }

    static func normalize(_ raw: String) -> String {
        raw.replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n")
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

    private static func heading(from line: String) -> (block: MailTextBlock, text: String)? {
        guard let match = line.range(of: #"^(#{1,6})\s+"#, options: .regularExpression) else {
            return nil
        }
        let marks = line[match].filter { $0 == "#" }.count
        let text = String(line[match.upperBound...]).trimmingCharacters(in: .whitespaces)
        guard !text.isEmpty else { return nil }
        let block: MailTextBlock
        switch marks {
        case 1: block = .h1
        case 2: block = .h2
        default: block = .h3
        }
        return (block, text)
    }

    private static func listMarker(_ line: String) -> (prefix: String, body: String)? {
        if let range = line.range(of: #"^[-*+]\s+"#, options: .regularExpression) {
            return ("• ", String(line[range.upperBound...]))
        }
        if let range = line.range(of: #"^(\d+)[.)]\s+"#, options: .regularExpression) {
            let number = line[range].filter(\.isNumber)
            return ("\(number). ", String(line[range.upperBound...]))
        }
        return nil
    }

    private static func appendBlock(
        _ text: String,
        block: MailTextBlock,
        onto result: NSMutableAttributedString
    ) {
        ensureBlockBreak(onto: result)
        result.append(NSAttributedString(string: text, attributes: MailComposeStyle.attributes(for: block)))
    }

    private static func appendInlineBlock(
        _ text: String,
        block: MailTextBlock,
        onto result: NSMutableAttributedString
    ) {
        ensureBlockBreak(onto: result)
        appendInline(text, onto: result, base: MailComposeStyle.attributes(for: block))
    }

    private static func ensureBlockBreak(onto result: NSMutableAttributedString) {
        guard result.length > 0 else { return }
        if result.string.last != "\n" {
            let attrs = result.attributes(at: result.length - 1, effectiveRange: nil)
            appendNewline(onto: result, attributes: attrs)
        }
    }

    private static func appendNewline(
        onto result: NSMutableAttributedString,
        attributes: [NSAttributedString.Key: Any]
    ) {
        result.append(NSAttributedString(string: "\n", attributes: attributes))
    }

    private static func appendInline(
        _ text: String,
        onto result: NSMutableAttributedString,
        base: [NSAttributedString.Key: Any]
    ) {
        var index = text.startIndex
        while index < text.endIndex {
            if text[index] == "`" {
                let search = text.index(after: index)
                if let close = text[search...].firstIndex(of: "`"), close > search {
                    var attrs = base
                    attrs[.font] = MailComposeStyle.font(for: .pre, italic: false, bold: false)
                    result.append(NSAttributedString(string: String(text[search..<close]), attributes: attrs))
                    index = text.index(after: close)
                    continue
                }
            }
            if text[index...].hasPrefix("!["), let close = closingLink(in: text, from: index) {
                result.append(NSAttributedString(string: close.label, attributes: base))
                index = close.end
                continue
            }
            if text[index] == "[", let close = closingLink(in: text, from: index) {
                var attrs = base
                if let url = URL(string: close.url) {
                    attrs[.link] = url
                    attrs[.foregroundColor] = NSColor.linkColor
                    attrs[.underlineStyle] = NSUnderlineStyle.single.rawValue
                }
                appendInline(close.label, onto: result, base: attrs)
                index = close.end
                continue
            }
            if let marker = styledRun(in: text, from: index) {
                var attrs = base
                apply(marker.style, to: &attrs)
                appendInline(marker.inner, onto: result, base: attrs)
                index = marker.end
                continue
            }
            let next = nextMarkup(in: text, from: index)
            result.append(NSAttributedString(string: String(text[index..<next]), attributes: base))
            index = next
        }
    }

    private struct LinkRun {
        var label: String
        var url: String
        var end: String.Index
    }

    private static func closingLink(in text: String, from start: String.Index) -> LinkRun? {
        var index = start
        var image = false
        if text[index] == "!" {
            image = true
            index = text.index(after: index)
        }
        guard index < text.endIndex, text[index] == "[" else { return nil }
        let labelStart = text.index(after: index)
        guard let labelEnd = text[labelStart...].firstIndex(of: "]") else { return nil }
        let afterLabel = text.index(after: labelEnd)
        guard afterLabel < text.endIndex, text[afterLabel] == "(" else { return nil }
        let urlStart = text.index(after: afterLabel)
        guard let urlEnd = text[urlStart...].firstIndex(of: ")") else { return nil }
        let label = String(text[labelStart..<labelEnd])
        let url = String(text[urlStart..<urlEnd])
        guard !url.isEmpty else { return nil }
        _ = image
        return LinkRun(label: label, url: url, end: text.index(after: urlEnd))
    }

    private struct StyledRun {
        var inner: String
        var style: InlineStyle
        var end: String.Index
    }

    private enum InlineStyle {
        case bold
        case italic
        case boldItalic
        case strike
    }

    private static func styledRun(in text: String, from start: String.Index) -> StyledRun? {
        let rest = text[start...]
        let candidates: [(String, InlineStyle)] = [
            ("***", .boldItalic),
            ("___", .boldItalic),
            ("**", .bold),
            ("__", .bold),
            ("~~", .strike),
            ("*", .italic),
            ("_", .italic),
        ]
        for (marker, style) in candidates {
            guard rest.hasPrefix(marker) else { continue }
            if marker == "_", start > text.startIndex {
                let previous = text[text.index(before: start)]
                if previous.isLetter || previous.isNumber { continue }
            }
            let innerStart = text.index(start, offsetBy: marker.count)
            guard innerStart < text.endIndex else { continue }
            guard let close = firstUnescaped(marker, in: text, from: innerStart) else { continue }
            if close == innerStart { continue }
            if marker == "_", close < text.endIndex {
                let after = text.index(close, offsetBy: marker.count, limitedBy: text.endIndex) ?? text.endIndex
                if after < text.endIndex, text[after].isLetter || text[after].isNumber { continue }
            }
            let inner = String(text[innerStart..<close])
            if inner.contains("\n") { continue }
            let end = text.index(close, offsetBy: marker.count)
            return StyledRun(inner: inner, style: style, end: end)
        }
        return nil
    }

    private static func firstUnescaped(_ marker: String, in text: String, from start: String.Index) -> String.Index? {
        var index = start
        while index < text.endIndex {
            if text[index] == "`" {
                let search = text.index(after: index)
                if let close = text[search...].firstIndex(of: "`") {
                    index = text.index(after: close)
                    continue
                }
            }
            if text[index...].hasPrefix(marker) {
                return index
            }
            index = text.index(after: index)
        }
        return nil
    }

    private static func nextMarkup(in text: String, from start: String.Index) -> String.Index {
        var index = text.index(after: start)
        while index < text.endIndex {
            let character = text[index]
            if character == "`" || character == "[" || character == "*" || character == "_" || character == "~" {
                return index
            }
            if character == "!", text.index(after: index) < text.endIndex, text[text.index(after: index)] == "[" {
                return index
            }
            index = text.index(after: index)
        }
        return text.endIndex
    }

    private static func apply(_ style: InlineStyle, to attrs: inout [NSAttributedString.Key: Any]) {
        let font = (attrs[.font] as? NSFont) ?? NSFont.systemFont(ofSize: MailComposeStyle.bodySize)
        switch style {
        case .bold:
            attrs[.font] = NSFontManager.shared.convert(font, toHaveTrait: .boldFontMask)
        case .italic:
            attrs[.font] = NSFontManager.shared.convert(font, toHaveTrait: .italicFontMask)
        case .boldItalic:
            let bold = NSFontManager.shared.convert(font, toHaveTrait: .boldFontMask)
            attrs[.font] = NSFontManager.shared.convert(bold, toHaveTrait: .italicFontMask)
        case .strike:
            attrs[.strikethroughStyle] = NSUnderlineStyle.single.rawValue
        }
    }
}
