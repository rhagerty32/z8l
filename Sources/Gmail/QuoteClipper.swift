import Foundation

struct QuoteClipResult: Sendable, Equatable {
    var visible: String
    var quoted: String
    var raw: String
    var htmlBody: String = ""
    var htmlQuoted: String = ""
    var signatureText: String = ""
}

enum QuoteClipper {
    static func clip(html: String?, plain: String?) -> QuoteClipResult {
        let raw: String = {
            if let html, looksLikeHTML(html) { return html }
            return plain ?? html ?? ""
        }()
        return clip(raw: raw, plainFallback: plain)
    }

    static func clip(raw: String, plainFallback: String? = nil) -> QuoteClipResult {
        let normalized = normalize(raw)
        guard !normalized.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            return QuoteClipResult(visible: "", quoted: "", raw: raw)
        }

        if looksLikeHTML(normalized) {
            var (visibleHTML, quotedHTML) = splitHTMLWithPlainFallback(normalized)
            let htmlSignature = peelHTMLSignature(&visibleHTML)
            var visible = tidy(htmlToText(visibleHTML))
            var quoted = tidy(htmlToText(quotedHTML))
            let peeled = peelPlainSignature(visible)
            visible = stripLegalFooters(peeled.visible)
            quoted = stripLegalFooters(quoted)
            let signature = joinSignatures([htmlToText(htmlSignature), peeled.signature])
            if visible.count >= 8 {
                return QuoteClipResult(
                    visible: clamp(visible, 20_000),
                    quoted: clamp(quoted, 80_000),
                    raw: raw,
                    htmlBody: clamp(visibleHTML, 200_000),
                    htmlQuoted: clamp(quotedHTML, 200_000),
                    signatureText: clamp(tidy(signature), 8_000)
                )
            }
            if visible.isEmpty || isForwardOnlyText(visible),
               let forwardOnly = bareForwardResult(
                quoted: quoted,
                quotedHTML: quotedHTML,
                raw: raw,
                fallbackHTML: normalized,
                signature: signature
               )
            {
                return forwardOnly
            }
            return QuoteClipResult(
                visible: clamp(tidy(htmlToText(normalized)), 20_000),
                quoted: clamp(quoted, 80_000),
                raw: raw,
                htmlBody: clamp(visibleHTML, 200_000),
                htmlQuoted: clamp(quotedHTML, 200_000),
                signatureText: clamp(tidy(signature), 8_000)
            )
        }

        let plain = looksLikeHTML(normalized) ? htmlToText(normalized) : normalized
        let split = splitPlain(plainFallback.map(normalize) ?? plain)
        let peeled = peelPlainSignature(tidy(split.visible))
        var visible = stripLegalFooters(peeled.visible)
        let quoted = stripLegalFooters(tidy(split.quoted))
        if visible.count < 8 {
            if visible.isEmpty || isForwardOnlyText(visible),
               let forwardOnly = bareForwardResult(
                quoted: quoted.isEmpty ? plain : quoted,
                quotedHTML: "",
                raw: raw,
                fallbackHTML: "",
                signature: peeled.signature
               )
            {
                return forwardOnly
            }
            visible = tidy(stripLegalFooters(plain))
            return QuoteClipResult(visible: clamp(visible, 20_000), quoted: "", raw: raw)
        }
        return QuoteClipResult(
            visible: clamp(visible, 20_000),
            quoted: clamp(quoted, 80_000),
            raw: raw,
            signatureText: clamp(tidy(peeled.signature), 8_000)
        )
    }

    private static func peelHTMLSignature(_ html: inout String) -> String {
        let markers = [
            "z8l-signature",
            "gmail_signature",
            "moz-signature",
            "apple-mail-signature",
            "id=\"Signature\"",
            "id='Signature'",
            "id=Signature",
        ]
        var earliest: String.Index?
        for marker in markers {
            guard let range = html.range(of: marker, options: .caseInsensitive) else { continue }
            let start = tagStart(before: range.lowerBound, in: html)
            if earliest == nil || start < earliest! {
                earliest = start
            }
        }
        guard let start = earliest else { return "" }
        let signature = String(html[start...])
        let visible = String(html[..<start])
        let ours = signature.range(of: "z8l-signature", options: .caseInsensitive) != nil
        if !ours, visible.trimmingCharacters(in: .whitespacesAndNewlines).count < 8 {
            return ""
        }
        html = visible
        return signature
    }

    private static func peelPlainSignature(_ text: String) -> (visible: String, signature: String) {
        let lines = text.split(omittingEmptySubsequences: false, whereSeparator: \.isNewline).map(String.init)
        if let sig = lines.lastIndex(where: { $0 == "-- " || $0 == "--" }),
           sig > 0,
           sig >= (lines.count * 2) / 3
        {
            let visible = lines[..<sig].joined(separator: "\n")
            let signature = lines[(sig + 1)...].joined(separator: "\n")
            if visible.trimmingCharacters(in: .whitespacesAndNewlines).count >= 8 {
                return (visible, signature)
            }
        }
        return (text, "")
    }

    private static func joinSignatures(_ parts: [String]) -> String {
        parts
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
            .joined(separator: "\n")
    }

    private static func splitHTMLWithPlainFallback(_ html: String) -> (visible: String, quoted: String) {
        var visibleHTML = html
        var quotedHTML = ""
        if let split = splitHTML(html) {
            visibleHTML = split.visible
            quotedHTML = split.quoted
        }
        let visibleText = tidy(htmlToText(visibleHTML))
        let plainSplit = splitPlain(visibleText)
        guard !plainSplit.quoted.isEmpty,
              let needle = firstDistinctLine(plainSplit.quoted),
              let cut = indexOfPlainText(needle, in: visibleHTML)
        else {
            return (visibleHTML, quotedHTML)
        }
        quotedHTML = String(visibleHTML[cut...]) + quotedHTML
        visibleHTML = String(visibleHTML[..<cut])
        return (visibleHTML, quotedHTML)
    }

    private static func firstDistinctLine(_ text: String) -> String? {
        for line in text.split(omittingEmptySubsequences: false, whereSeparator: \.isNewline) {
            let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
            if trimmed.count >= 8 { return trimmed }
        }
        let compact = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return compact.count >= 8 ? String(compact.prefix(80)) : nil
    }

    private static func indexOfPlainText(_ needle: String, in html: String) -> String.Index? {
        let want = Array(needle.lowercased().filter { !$0.isWhitespace && $0 != "\u{00a0}" })
        guard want.count >= 6 else { return nil }
        var n = 0
        var i = html.startIndex
        var matchStart: String.Index?
        var inTag = false
        while i < html.endIndex {
            if !inTag, html[i] == "<" {
                inTag = true
                i = html.index(after: i)
                continue
            }
            if inTag {
                if html[i] == ">" { inTag = false }
                i = html.index(after: i)
                continue
            }
            let charStart = i
            let decoded = nextDecodedCharacter(in: html, from: i)
            i = decoded.next
            guard let character = decoded.character else { continue }
            if character.isWhitespace || character == "\u{00a0}" { continue }
            let lower = Character(character.lowercased())
            if lower == want[n] {
                if n == 0 { matchStart = charStart }
                n += 1
                if n == want.count { return matchStart }
            } else if lower == want[0] {
                matchStart = charStart
                n = 1
            } else {
                matchStart = nil
                n = 0
            }
        }
        return nil
    }

    private static func nextDecodedCharacter(
        in html: String,
        from index: String.Index
    ) -> (character: Character?, next: String.Index) {
        if html[index] == "&" {
            let search = html.index(after: index)
            if let semi = html[search...].firstIndex(of: ";"),
               html.distance(from: index, to: semi) <= 10
            {
                let name = String(html[search..<semi])
                let next = html.index(after: semi)
                if let mapped = decodedEntity(name).first {
                    return (mapped, next)
                }
            }
        }
        return (html[index], html.index(after: index))
    }

    private static func decodedEntity(_ value: String) -> String {
        let named: [String: String] = [
            "nbsp": "\u{00a0}", "amp": "&", "lt": "<", "gt": ">", "quot": "\"", "apos": "'",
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

    private static func splitHTML(_ html: String) -> (visible: String, quoted: String)? {
        var earliest: String.Index?
        func consider(_ index: String.Index?) {
            guard let index else { return }
            if earliest == nil || index < earliest! {
                earliest = index
            }
        }
        for pattern in [
            #"class\s*=\s*["'][^"']*gmail_quote"#,
            #"class\s*=\s*["'][^"']*gmail_attr"#,
            #"class\s*=\s*["'][^"']*gmail_quote_container"#,
            #"id\s*=\s*["']?divRplyFwdMsg"#,
            #"id\s*=\s*["']?appendonsend"#,
            #"class\s*=\s*["'][^"']*yahoo_quoted"#,
            "OutlookMessageHeader",
        ] {
            consider(html.range(of: pattern, options: [.regularExpression, .caseInsensitive])?.lowerBound)
        }
        if let blockquote = html.range(of: "<blockquote", options: .caseInsensitive) {
            let end = html.index(blockquote.lowerBound, offsetBy: min(80, html.distance(from: blockquote.lowerBound, to: html.endIndex)))
            if html[blockquote.lowerBound..<end].lowercased().contains("cite") {
                consider(blockquote.lowerBound)
            }
        }
        consider(outlookHorizontalRuleCut(in: html))
        consider(outlookFromHeaderCut(in: html))
        consider(html.range(of: "-----Original Message-----", options: .caseInsensitive)?.lowerBound)
        consider(html.range(of: "Begin forwarded message:", options: .caseInsensitive)?.lowerBound)
        consider(html.range(
            of: #"[-–—_]{2,}.{0,20}forwarded message"#,
            options: [.regularExpression, .caseInsensitive]
        )?.lowerBound)
        guard let startHint = earliest else { return nil }
        let start = tagStart(before: startHint, in: html)
        let visible = String(html[..<start])
        let quoted = String(html[start...])
        if visible.trimmingCharacters(in: .whitespacesAndNewlines).count < 8 {
            return nil
        }
        return (visible, quoted)
    }

    private static func tagStart(before index: String.Index, in html: String) -> String.Index {
        var current = index
        var walked = 0
        while current > html.startIndex, walked < 240 {
            let previous = html.index(before: current)
            if html[previous] == "<" {
                return previous
            }
            current = previous
            walked += 1
        }
        return index
    }

    private static func outlookHorizontalRuleCut(in html: String) -> String.Index? {
        var search = html.startIndex
        while let hr = html.range(of: "<hr", options: .caseInsensitive, range: search..<html.endIndex) {
            let windowEnd = html.index(hr.lowerBound, offsetBy: min(900, html.distance(from: hr.lowerBound, to: html.endIndex)))
            let window = html[hr.lowerBound..<windowEnd].lowercased()
            if window.contains("from:") && (window.contains("sent:") || window.contains("date:")) {
                return hr.lowerBound
            }
            search = hr.upperBound
        }
        return nil
    }

    private static func outlookFromHeaderCut(in html: String) -> String.Index? {
        let pattern = #"<b>\s*from:\s*</b>"#
        guard let match = html.range(of: pattern, options: [.regularExpression, .caseInsensitive]) else {
            return nil
        }
        let start = tagStart(before: match.lowerBound, in: html)
        let windowEnd = html.index(match.lowerBound, offsetBy: min(800, html.distance(from: match.lowerBound, to: html.endIndex)))
        let window = html[match.lowerBound..<windowEnd].lowercased()
        guard window.contains("sent:") || window.contains("date:") else { return nil }
        guard window.contains("to:") || window.contains("subject:") else { return nil }
        return start
    }

    private static func splitPlain(_ text: String) -> (visible: String, quoted: String) {
        let lines = text.split(omittingEmptySubsequences: false, whereSeparator: \.isNewline).map(String.init)
        var cut = lines.count
        for index in lines.indices {
            let trimmed = lines[index].trimmingCharacters(in: .whitespaces)
            if isSeparatorLine(trimmed) {
                cut = index
                break
            }
            if isOriginalMessageLine(trimmed) {
                cut = index
                break
            }
            if looksLikeOutlookHeaders(lines, at: index) {
                cut = index
                break
            }
            if isOnWrote(trimmed) {
                cut = index
                break
            }
            if index + 1 < lines.count {
                let combined = trimmed + " " + lines[index + 1].trimmingCharacters(in: .whitespaces)
                if isOnWrote(combined) {
                    cut = index
                    break
                }
            }
        }
        if cut < 0 || cut >= lines.count {
            return (text, "")
        }
        let visible = lines[..<cut].joined(separator: "\n")
        let quoted = lines[cut...].joined(separator: "\n")
        let visibleText = visible.trimmingCharacters(in: .whitespacesAndNewlines)
        if visibleText.count < 8 {
            let cutLine = lines[cut].trimmingCharacters(in: .whitespaces)
            if isOriginalMessageLine(cutLine) || isSeparatorLine(cutLine) {
                return (visibleText, quoted)
            }
            return (text, "")
        }
        return (visible, quoted)
    }

    private static func looksLikeOutlookHeaders(_ lines: [String], at index: Int) -> Bool {
        let trimmed = lines[index].trimmingCharacters(in: .whitespaces)
        guard trimmed.lowercased().hasPrefix("from:") else { return false }
        let end = min(index + 7, lines.count)
        let window = lines[index..<end].joined(separator: "\n").lowercased()
        let hasSent = window.contains("sent:") || window.contains("date:")
        let hasRest = window.contains("to:") || window.contains("subject:")
        return hasSent && hasRest
    }

    private static func isSeparatorLine(_ line: String) -> Bool {
        let compact = line.filter { !$0.isWhitespace }
        guard compact.count >= 8 else { return false }
        return compact.allSatisfy { $0 == "_" || $0 == "-" || $0 == "—" }
    }

    private static func isOriginalMessageLine(_ line: String) -> Bool {
        let core = markerCore(line)
        return core == "original message"
            || core == "begin forwarded message:"
            || core == "forwarded message"
    }

    static func looksLikeForwardedContent(_ text: String?) -> Bool {
        guard let text, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            return false
        }
        if isForwardOnlyText(text) { return true }
        let head = String(text.prefix(1200))
        let folded = head.lowercased()
        if folded.contains("begin forwarded message") { return true }
        if folded.range(
            of: #"[-–—_]{2,}.{0,20}forwarded message"#,
            options: .regularExpression
        ) != nil {
            return true
        }
        for line in head.split(omittingEmptySubsequences: false, whereSeparator: \.isNewline) {
            let core = markerCore(String(line))
            if core == "forwarded message" || core == "begin forwarded message:" {
                return true
            }
        }
        return false
    }

    static func isForwardOnlyText(_ text: String) -> Bool {
        for line in text.split(omittingEmptySubsequences: false, whereSeparator: \.isNewline) {
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            if trimmed.isEmpty { continue }
            let core = markerCore(trimmed)
            return core == "forwarded message" || core == "begin forwarded message:"
        }
        return false
    }

    private static func markerCore(_ line: String) -> String {
        line.trimmingCharacters(in: .whitespaces)
            .lowercased()
            .filter { $0.isLetter || $0.isWhitespace || $0 == ":" }
            .replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespaces)
    }

    private static func bareForwardResult(
        quoted: String,
        quotedHTML: String,
        raw: String,
        fallbackHTML: String,
        signature: String
    ) -> QuoteClipResult? {
        let quotedText = quoted.trimmingCharacters(in: .whitespacesAndNewlines)
        let html = quotedHTML.trimmingCharacters(in: .whitespacesAndNewlines)
        guard looksLikeForwardedContent(quotedText)
            || looksLikeForwardedContent(html)
            || isForwardOnlyText(quotedText)
            || (quotedText.isEmpty && html.isEmpty && looksLikeForwardedContent(raw))
        else {
            return nil
        }
        let quotedHTMLOut = html.isEmpty ? fallbackHTML : quotedHTML
        return QuoteClipResult(
            visible: "",
            quoted: clamp(quotedText.isEmpty ? tidy(htmlToText(quotedHTMLOut)) : quoted, 80_000),
            raw: raw,
            htmlBody: "",
            htmlQuoted: clamp(quotedHTMLOut, 200_000),
            signatureText: clamp(tidy(signature), 8_000)
        )
    }

    private static func isOnWrote(_ line: String) -> Bool {
        let folded = line.trimmingCharacters(in: .whitespacesAndNewlines)
        guard folded.localizedCaseInsensitiveContains("wrote:") else { return false }
        return folded.range(of: #"^On .{8,240}wrote:\s*$"#, options: [.regularExpression, .caseInsensitive]) != nil
    }

    private static func stripLegalFooters(_ text: String) -> String {
        var value = text
        let markers = [
            "NOTICE: Pursuant to the Electronic Communications Privacy Act",
            "Disclaimer\nThe information contained in this communication",
            "The information contained in this communication from the sender is confidential",
            "This email has been scanned for viruses and malware",
            "IMPORTANT: This email may discuss privileged and confidential information",
        ]
        for marker in markers {
            if let range = value.range(of: marker, options: .caseInsensitive) {
                value = String(value[..<range.lowerBound])
            }
        }
        return value
    }

    static func htmlToText(_ html: String) -> String {
        var value = html
        if value.count > 200_000 {
            value = String(value.prefix(200_000))
        }
        value = value.replacingOccurrences(of: "(?i)<script[\\s\\S]*?</script>", with: "", options: .regularExpression)
        value = value.replacingOccurrences(of: "(?i)<style[\\s\\S]*?</style>", with: "", options: .regularExpression)
        value = value.replacingOccurrences(of: "(?i)<br\\s*/?>", with: "\n", options: .regularExpression)
        value = value.replacingOccurrences(of: "(?i)</p>", with: "\n\n", options: .regularExpression)
        value = value.replacingOccurrences(of: "(?i)</div>", with: "\n", options: .regularExpression)
        value = value.replacingOccurrences(of: "(?i)</tr>", with: "\n", options: .regularExpression)
        value = value.replacingOccurrences(of: "(?i)</li>", with: "\n", options: .regularExpression)
        value = value.replacingOccurrences(of: "<[^>]+>", with: "", options: .regularExpression)
        value = value
            .replacingOccurrences(of: "&nbsp;", with: " ")
            .replacingOccurrences(of: "&#160;", with: " ")
            .replacingOccurrences(of: "&amp;", with: "&")
            .replacingOccurrences(of: "&lt;", with: "<")
            .replacingOccurrences(of: "&gt;", with: ">")
            .replacingOccurrences(of: "&quot;", with: "\"")
            .replacingOccurrences(of: "&#39;", with: "'")
            .replacingOccurrences(of: "&apos;", with: "'")
            .replacingOccurrences(of: "&#x27;", with: "'")
        return value
    }

    private static func looksLikeHTML(_ value: String) -> Bool {
        value.range(of: #"</?[a-zA-Z][^>]*>"#, options: .regularExpression) != nil
    }

    private static func normalize(_ value: String) -> String {
        value.replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n")
    }

    private static func tidy(_ value: String) -> String {
        var text = value.replacingOccurrences(of: "[\u{00a0}\t]+", with: " ", options: .regularExpression)
        text = text.replacingOccurrences(of: " *\n *", with: "\n", options: .regularExpression)
        text = text.replacingOccurrences(of: "\n{3,}", with: "\n\n", options: .regularExpression)
        return text.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private static func clamp(_ text: String, _ max: Int) -> String {
        if text.count <= max { return text }
        return String(text.prefix(max))
    }
}
