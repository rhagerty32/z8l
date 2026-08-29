import AppKit
import SwiftUI

enum MailHTML {
    static func sanitize(_ html: String) -> String {
        var value = html
        let blocked = [
            #"(?is)<script\b.*?</script>"#,
            #"(?is)<style\b.*?</style>"#,
            #"(?is)<iframe\b.*?</iframe>"#,
            #"(?is)<object\b.*?</object>"#,
            #"(?is)<embed\b.*?</embed>"#,
            #"(?is)<form\b.*?</form>"#,
            #"(?is)<base\b[^>]*>"#,
            #"(?is)<meta\b[^>]*>"#,
            #"(?is)<link\b[^>]*>"#,
            #"(?is)<head\b.*?</head>"#,
        ]
        for pattern in blocked {
            value = value.replacingOccurrences(of: pattern, with: "", options: .regularExpression)
        }
        value = value.replacingOccurrences(
            of: #"(?i)\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)"#,
            with: "",
            options: .regularExpression
        )
        value = value.replacingOccurrences(of: #"(?i)javascript\s*:"#, with: "", options: .regularExpression)
        return value
    }

    static func looksLikeHTML(_ value: String) -> Bool {
        value.range(of: #"</?[a-zA-Z][^>]*>"#, options: .regularExpression) != nil
    }

    /// Keeps CSS/layout so WKWebView can render the original message.
    static func sanitizeForPreview(_ html: String) -> String {
        var value = html
        let blocked = [
            #"(?is)<script\b.*?</script>"#,
            #"(?is)<iframe\b.*?</iframe>"#,
            #"(?is)<object\b.*?</object>"#,
            #"(?is)<embed\b.*?</embed>"#,
            #"(?is)<form\b.*?</form>"#,
            #"(?is)<base\b[^>]*>"#,
        ]
        for pattern in blocked {
            value = value.replacingOccurrences(of: pattern, with: "", options: .regularExpression)
        }
        value = value.replacingOccurrences(
            of: #"(?i)\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)"#,
            with: "",
            options: .regularExpression
        )
        value = value.replacingOccurrences(of: #"(?i)javascript\s*:"#, with: "", options: .regularExpression)
        return value
    }
}

enum MailRichText {
    static func attributed(html: String, dark: Bool) -> AttributedString {
        var renderer = Renderer(html: MailHTML.sanitize(html), dark: dark)
        let rendered = renderer.run()
        if rendered.length == 0 {
            return AttributedString()
        }
        return AttributedString(rendered)
    }
}

private struct MailRichStyle {
    var bold = false
    var italic = false
    var underline = false
    var strike = false
    var size: CGFloat = 13
    var color: NSColor?
    var background: NSColor?
    var link: URL?
    var indent: CGFloat = 0
    var mono = false
}

private struct MailRichList {
    var ordered: Bool
    var index: Int
}

private struct Renderer {
    let html: String
    let dark: Bool
    var index: String.Index
    var result = NSMutableAttributedString()
    var styles: [MailRichStyle]
    var lists: [MailRichList] = []

    init(html: String, dark: Bool) {
        self.html = html
        self.dark = dark
        self.index = html.startIndex
        self.styles = [MailRichStyle()]
    }

    mutating func run() -> NSAttributedString {
        while index < html.endIndex {
            if html[index] == "<" {
                parseTag()
            } else {
                parseText()
            }
        }
        trimTrailingWhitespace()
        return result
    }

    private var style: MailRichStyle {
        styles.last ?? MailRichStyle()
    }

    mutating func parseText() {
        guard let gt = html[index...].firstIndex(of: "<") else {
            emit(decode(String(html[index...])))
            index = html.endIndex
            return
        }
        emit(decode(String(html[index..<gt])))
        index = gt
    }

    mutating func parseTag() {
        if html[index...].hasPrefix("<!--") {
            index = html.range(of: "-->", range: index..<html.endIndex)?.upperBound ?? html.endIndex
            return
        }
        guard let end = html[index...].firstIndex(of: ">") else {
            index = html.endIndex
            return
        }
        let inner = html[html.index(after: index)..<end]
        index = html.index(after: end)
        let raw = inner.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !raw.isEmpty else { return }
        if raw.hasPrefix("!") { return }

        let isClose = raw.hasPrefix("/")
        let body = isClose ? String(raw.dropFirst()) : raw
        let nameEnd = body.firstIndex { $0.isWhitespace || $0 == "/" } ?? body.endIndex
        let name = String(body[..<nameEnd]).lowercased()
        let attrSource = String(body[nameEnd...])
        let selfClosing = !isClose && (raw.hasSuffix("/") || Self.void.contains(name))
        let attrs = Self.attributes(from: attrSource)

        if isClose {
            close(name)
            return
        }
        open(name, attrs: attrs)
        if selfClosing {
            close(name)
        }
    }

    mutating func open(_ name: String, attrs: [String: String]) {
        switch name {
        case "br":
            lineBreak()
            return
        case "hr":
            blockBreak()
            lineBreak()
            return
        case "img":
            return
        case "ul":
            blockBreak()
            lists.append(MailRichList(ordered: false, index: 0))
        case "ol":
            blockBreak()
            lists.append(MailRichList(ordered: true, index: 0))
        case "li":
            blockBreak()
            if !lists.isEmpty {
                lists[lists.count - 1].index += 1
            }
            let depth = max(lists.count, 1)
            var next = style
            next.indent = CGFloat(depth) * 16
            apply(attrs, to: &next)
            styles.append(next)
            if let list = lists.last, list.ordered {
                emit("\(list.index). ")
            } else {
                emit("• ")
            }
            return
        case "p":
            paragraphBreak()
        case "div", "tr", "table", "section", "article", "header", "footer":
            blockBreak()
        case "td", "th":
            if let last = result.string.last, last != "\n", last != " " {
                emit("  ")
            }
        case "h1", "h2", "h3", "h4", "h5", "h6":
            paragraphBreak()
        case "blockquote", "pre":
            blockBreak()
        default:
            break
        }

        var next = style
        switch name {
        case "b", "strong":
            next.bold = true
        case "i", "em":
            next.italic = true
        case "u":
            next.underline = true
        case "s", "strike", "del":
            next.strike = true
        case "h1":
            next.bold = true
            next.size = 22
        case "h2":
            next.bold = true
            next.size = 18
        case "h3":
            next.bold = true
            next.size = 16
        case "h4":
            next.bold = true
            next.size = 14
        case "h5", "h6":
            next.bold = true
        case "blockquote":
            next.indent += 16
            next.italic = true
        case "pre":
            next.mono = true
            next.size = 12
        case "code":
            next.mono = true
        case "mark":
            next.background = NSColor.systemYellow.withAlphaComponent(0.55)
        default:
            break
        }
        if name == "a", let href = attrs["href"], let url = URL(string: href) {
            next.link = url
            next.color = NSColor.linkColor
            next.underline = true
        }
        apply(attrs, to: &next)
        styles.append(next)
    }

    mutating func close(_ name: String) {
        switch name {
        case "br", "hr", "img":
            return
        case "ul", "ol":
            if !lists.isEmpty { lists.removeLast() }
            blockBreak()
        case "p", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "pre":
            blockBreak()
        case "tr", "table":
            blockBreak()
        default:
            break
        }
        if styles.count > 1 {
            styles.removeLast()
        }
    }

    mutating func apply(_ attrs: [String: String], to style: inout MailRichStyle) {
        if let size = attrs["size"], let parsed = Self.htmlFontSize(size) {
            style.size = parsed
        }
        if let color = attrs["color"], let parsed = MailRichColor.color(from: color, dark: dark) {
            style.color = parsed
        }
        if let bgcolor = attrs["bgcolor"], let parsed = MailRichColor.background(from: bgcolor, dark: dark) {
            style.background = parsed
        }
        guard let css = attrs["style"] else { return }
        for part in css.split(separator: ";") {
            let piece = part.split(separator: ":", maxSplits: 1).map {
                $0.trimmingCharacters(in: .whitespacesAndNewlines)
            }
            guard piece.count == 2 else { continue }
            let property = piece[0].lowercased()
            let value = piece[1]
            switch property {
            case "font-weight":
                let folded = value.lowercased()
                if folded == "bold" || folded == "bolder" || (Int(folded).map { $0 >= 600 } ?? false) {
                    style.bold = true
                } else if folded == "normal" || folded == "lighter" {
                    style.bold = false
                }
            case "font-style":
                style.italic = value.lowercased().contains("italic") || value.lowercased().contains("oblique")
            case "font-size":
                if let parsed = Self.cssSize(value, base: style.size) {
                    style.size = parsed
                }
            case "text-decoration":
                let folded = value.lowercased()
                if folded.contains("underline") { style.underline = true }
                if folded.contains("line-through") { style.strike = true }
                if folded.contains("none") {
                    style.underline = false
                    style.strike = false
                }
            case "color":
                if let parsed = MailRichColor.color(from: value, dark: dark) {
                    style.color = parsed
                }
            case "background", "background-color":
                if let parsed = MailRichColor.background(from: value, dark: dark) {
                    style.background = parsed
                }
            default:
                break
            }
        }
    }

    mutating func emit(_ raw: String) {
        let collapsed = Self.collapse(raw)
        guard !collapsed.isEmpty else { return }
        if collapsed == " " {
            if result.length == 0 { return }
            if let last = result.string.last, last == " " || last == "\n" { return }
        }
        result.append(NSAttributedString(string: collapsed, attributes: attributes()))
    }

    mutating func blockBreak() {
        if result.length == 0 { return }
        if result.string.last == "\n" { return }
        result.append(NSAttributedString(string: "\n", attributes: attributes()))
    }

    mutating func lineBreak() {
        result.append(NSAttributedString(string: "\n", attributes: attributes()))
    }

    mutating func paragraphBreak() {
        if result.length == 0 { return }
        if result.string.hasSuffix("\n\n") { return }
        if result.string.last == "\n" {
            result.append(NSAttributedString(string: "\n", attributes: attributes()))
            return
        }
        result.append(NSAttributedString(string: "\n\n", attributes: attributes()))
    }

    mutating func trimTrailingWhitespace() {
        while let last = result.string.last, last == "\n" || last == " " {
            result.deleteCharacters(in: NSRange(location: result.length - 1, length: 1))
        }
    }

    private func attributes() -> [NSAttributedString.Key: Any] {
        let current = style
        var traits: NSFontDescriptor.SymbolicTraits = []
        if current.bold { traits.insert(.bold) }
        if current.italic { traits.insert(.italic) }
        if current.mono { traits.insert(.monoSpace) }
        let base: NSFont
        if current.mono {
            base = NSFont.monospacedSystemFont(ofSize: current.size, weight: current.bold ? .bold : .regular)
        } else if current.bold && !current.italic {
            base = NSFont.boldSystemFont(ofSize: current.size)
        } else {
            base = NSFont.systemFont(ofSize: current.size)
        }
        let font: NSFont
        if current.mono {
            if current.italic {
                let descriptor = base.fontDescriptor.withSymbolicTraits(traits)
                font = NSFont(descriptor: descriptor, size: current.size) ?? base
            } else {
                font = base
            }
        } else if traits.isEmpty || (current.bold && !current.italic) {
            font = base
        } else {
            let descriptor = base.fontDescriptor.withSymbolicTraits(traits)
            font = NSFont(descriptor: descriptor, size: current.size) ?? base
        }
        let paragraph = NSMutableParagraphStyle()
        paragraph.lineSpacing = 1.2
        paragraph.paragraphSpacing = 0
        if current.indent > 0 {
            paragraph.firstLineHeadIndent = current.indent
            paragraph.headIndent = current.indent
        }
        var attrs: [NSAttributedString.Key: Any] = [
            .font: font,
            .foregroundColor: current.color ?? NSColor.labelColor,
            .paragraphStyle: paragraph,
        ]
        if current.underline {
            attrs[.underlineStyle] = NSUnderlineStyle.single.rawValue
        }
        if current.strike {
            attrs[.strikethroughStyle] = NSUnderlineStyle.single.rawValue
        }
        if let background = current.background {
            attrs[.backgroundColor] = background
        }
        if let link = current.link {
            attrs[.link] = link
            attrs[.foregroundColor] = current.color ?? NSColor.linkColor
        }
        return attrs
    }

    private func decode(_ value: String) -> String {
        var output = ""
        var remaining = value[...]
        while let amp = remaining.firstIndex(of: "&") {
            output += remaining[..<amp]
            remaining = remaining[amp...]
            guard let semi = remaining.firstIndex(of: ";") else {
                output += remaining
                remaining = remaining[remaining.endIndex...]
                break
            }
            let entity = remaining[remaining.index(after: remaining.startIndex)..<semi]
            remaining = remaining[remaining.index(after: semi)...]
            output += Self.entity(String(entity))
        }
        output += remaining
        return output
    }

    private static let void: Set<String> = [
        "br", "hr", "img", "input", "meta", "link", "area", "base", "col", "embed", "source", "wbr",
    ]

    private static func collapse(_ value: String) -> String {
        var collapsed = ""
        var previousSpace = false
        for character in value {
            if character == "\u{00a0}" {
                collapsed.append(" ")
                previousSpace = true
                continue
            }
            if character.isWhitespace && character != "\u{00a0}" {
                if !previousSpace {
                    collapsed.append(" ")
                    previousSpace = true
                }
                continue
            }
            collapsed.append(character)
            previousSpace = false
        }
        return collapsed
    }

    private static func entity(_ value: String) -> String {
        let named: [String: String] = [
            "nbsp": "\u{00a0}", "amp": "&", "lt": "<", "gt": ">", "quot": "\"",
            "apos": "'", "bull": "•", "mdash": "—", "ndash": "–",
            "rsquo": "\u{2019}", "lsquo": "\u{2018}",
            "rdquo": "\u{201D}", "ldquo": "\u{201C}",
            "hellip": "…",
        ]
        if let mapped = named[value.lowercased()] { return mapped }
        if value.hasPrefix("#x") || value.hasPrefix("#X"),
           let scalar = UInt32(value.dropFirst(2), radix: 16),
           let unicode = UnicodeScalar(scalar)
        {
            return String(Character(unicode))
        }
        if value.hasPrefix("#"),
           let scalar = UInt32(value.dropFirst(), radix: 10),
           let unicode = UnicodeScalar(scalar)
        {
            return String(Character(unicode))
        }
        return "&\(value);"
    }

    private static func attributes(from raw: String) -> [String: String] {
        guard let regex = try? NSRegularExpression(
            pattern: #"([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))"#
        ) else { return [:] }
        let ns = raw as NSString
        var result: [String: String] = [:]
        for match in regex.matches(in: raw, range: NSRange(location: 0, length: ns.length)) {
            guard match.numberOfRanges >= 3 else { continue }
            let key = ns.substring(with: match.range(at: 1)).lowercased()
            let value: String
            if match.range(at: 3).location != NSNotFound {
                value = ns.substring(with: match.range(at: 3))
            } else if match.range(at: 4).location != NSNotFound {
                value = ns.substring(with: match.range(at: 4))
            } else if match.range(at: 5).location != NSNotFound {
                value = ns.substring(with: match.range(at: 5))
            } else {
                continue
            }
            result[key] = value
        }
        return result
    }

    private static func htmlFontSize(_ raw: String) -> CGFloat? {
        guard let n = Int(raw.trimmingCharacters(in: .whitespaces)) else { return nil }
        switch n {
        case ...1: return 10
        case 2: return 12
        case 3: return 13
        case 4: return 14
        case 5: return 18
        case 6: return 24
        default: return 32
        }
    }

    private static func cssSize(_ raw: String, base: CGFloat) -> CGFloat? {
        let value = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let named: [String: CGFloat] = [
            "xx-small": 9, "x-small": 10, "small": 11, "medium": 13,
            "large": 16, "x-large": 20, "xx-large": 26,
        ]
        if let size = named[value] { return size }
        func number(dropping suffix: String) -> Double? {
            Double(value.replacingOccurrences(of: suffix, with: "").trimmingCharacters(in: .whitespaces))
        }
        if value.hasSuffix("pt"), let n = number(dropping: "pt") { return CGFloat(n) }
        if value.hasSuffix("px"), let n = number(dropping: "px") { return CGFloat(n) * 0.75 }
        if value.hasSuffix("em"), let n = number(dropping: "em") { return base * CGFloat(n) }
        if value.hasSuffix("rem"), let n = number(dropping: "rem") { return 13 * CGFloat(n) }
        if value.hasSuffix("%"), let n = number(dropping: "%") { return base * CGFloat(n / 100) }
        return Double(value).map { CGFloat($0) }
    }
}

private enum MailRichColor {
    static func color(from raw: String, dark: Bool) -> NSColor? {
        guard let rgb = parse(raw) else { return nil }
        if isNearBlack(rgb) { return nil }
        if dark, isNearWhite(rgb) { return nil }
        return NSColor(srgbRed: rgb.r / 255, green: rgb.g / 255, blue: rgb.b / 255, alpha: 1)
    }

    static func background(from raw: String, dark: Bool) -> NSColor? {
        let first = raw.split(separator: " ").first.map(String.init) ?? raw
        guard let rgb = parse(first) else { return nil }
        if isNearWhite(rgb) { return nil }
        let alpha: CGFloat = isNearBlack(rgb) && dark ? 0.25 : 0.55
        return NSColor(srgbRed: rgb.r / 255, green: rgb.g / 255, blue: rgb.b / 255, alpha: alpha)
    }

    private static func isNearWhite(_ rgb: (r: Double, g: Double, b: Double)) -> Bool {
        luminance(rgb) > 0.82
    }

    private static func isNearBlack(_ rgb: (r: Double, g: Double, b: Double)) -> Bool {
        luminance(rgb) < 0.22
    }

    private static func luminance(_ rgb: (r: Double, g: Double, b: Double)) -> Double {
        func linear(_ channel: Double) -> Double {
            let x = max(0, min(channel, 255)) / 255
            return x <= 0.04045 ? x / 12.92 : pow((x + 0.055) / 1.055, 2.4)
        }
        return 0.2126 * linear(rgb.r) + 0.7152 * linear(rgb.g) + 0.0722 * linear(rgb.b)
    }

    private static func parse(_ raw: String) -> (r: Double, g: Double, b: Double)? {
        var value = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if let important = value.range(of: "!important") {
            value = value[..<important.lowerBound].trimmingCharacters(in: .whitespaces)
        }
        let named: [String: (Double, Double, Double)] = [
            "black": (0, 0, 0), "white": (255, 255, 255), "red": (255, 0, 0),
            "blue": (0, 0, 255), "navy": (0, 0, 128), "yellow": (255, 255, 0),
            "lime": (0, 255, 0), "green": (0, 128, 0), "orange": (255, 165, 0),
            "purple": (128, 0, 128), "gray": (128, 128, 128), "grey": (128, 128, 128),
            "silver": (192, 192, 192), "maroon": (128, 0, 0), "teal": (0, 128, 128),
            "aqua": (0, 255, 255), "fuchsia": (255, 0, 255),
            "whitesmoke": (245, 245, 245), "gainsboro": (220, 220, 220),
        ]
        if let rgb = named[value] { return rgb }
        if value.hasPrefix("#") {
            let hex = String(value.dropFirst()).filter(\.isHexDigit)
            switch hex.count {
            case 3, 4:
                let chars = Array(hex)
                func nibble(_ i: Int) -> Double {
                    Double(Int(String(repeating: chars[i], count: 2), radix: 16) ?? 0)
                }
                return (nibble(0), nibble(1), nibble(2))
            case 6, 8:
                func pair(_ offset: Int) -> Double {
                    let start = hex.index(hex.startIndex, offsetBy: offset)
                    let end = hex.index(start, offsetBy: 2)
                    return Double(Int(hex[start..<end], radix: 16) ?? 0)
                }
                return (pair(0), pair(2), pair(4))
            default:
                return nil
            }
        }
        if value.hasPrefix("rgb") {
            let numbers = value.split(whereSeparator: { !$0.isNumber && $0 != "." }).compactMap { Double($0) }
            guard numbers.count >= 3 else { return nil }
            return (numbers[0], numbers[1], numbers[2])
        }
        return nil
    }
}

struct MailHTMLBody: View {
    let html: String
    var maxHeight: CGFloat? = nil
    var isClipped: Binding<Bool>? = nil
    var highlightQuery: String = ""
    var activeRange: NSRange? = nil
    var onSelectionChange: (SelectionReport?) -> Void = { _ in }
    @Environment(\.colorScheme) private var colorScheme
    @State private var naturalHeight: CGFloat = 0

    var body: some View {
        SelectableMailText(
            content: .html(html, dark: colorScheme == .dark),
            maxHeight: maxHeight,
            highlightQuery: highlightQuery,
            activeRange: activeRange,
            onHeightChange: { height in
                if abs(naturalHeight - height) >= 1 {
                    naturalHeight = height
                    reportClipping()
                }
            },
            onSelectionChange: onSelectionChange
        )
        .frame(maxHeight: maxHeight, alignment: .top)
        .clipped()
        .onChange(of: maxHeight) { reportClipping() }
        .onChange(of: html) { reportClipping() }
        .onAppear(perform: reportClipping)
    }

    private func reportClipping() {
        guard let isClipped else { return }
        let clipped: Bool
        if let maxHeight {
            clipped = naturalHeight > maxHeight + 2
        } else {
            clipped = false
        }
        if isClipped.wrappedValue != clipped {
            isClipped.wrappedValue = clipped
        }
    }
}
