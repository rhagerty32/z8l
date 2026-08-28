import Foundation

struct SignatureExtractResult: Sendable, Equatable {
    var body: String
    var signature: String
    var profile: PersonProfile
}

enum SignatureExtractor {
    static func applied(
        to clip: QuoteClipResult,
        senderName: String,
        senderEmail: String
    ) -> (
        body: String,
        quoted: String?,
        profile: PersonProfile,
        htmlBody: String?,
        htmlQuoted: String?
    ) {
        let extracted = extract(
            from: clip.visible,
            priorSignature: clip.signatureText,
            senderName: senderName,
            senderEmail: senderEmail
        )
        let htmlBody = clip.htmlBody.trimmingCharacters(in: .whitespacesAndNewlines)
        let htmlQuoted = clip.htmlQuoted.trimmingCharacters(in: .whitespacesAndNewlines)
        return (
            extracted.body,
            clip.quoted.isEmpty ? nil : clip.quoted,
            extracted.profile,
            htmlBody.isEmpty ? nil : htmlBody,
            htmlQuoted.isEmpty ? nil : htmlQuoted
        )
    }

    static func extract(
        from text: String,
        priorSignature: String = "",
        senderName: String,
        senderEmail: String
    ) -> SignatureExtractResult {
        let cleaned = stripImageArtifacts(text)
        let split = splitSignature(cleaned, senderName: senderName, senderEmail: senderEmail)
        let signature = [priorSignature, split.signature]
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
            .joined(separator: "\n")
        var body = split.body.trimmingCharacters(in: .whitespacesAndNewlines)
        if body.count < 8 {
            body = cleaned.trimmingCharacters(in: .whitespacesAndNewlines)
        }
        let profile = parseProfile(
            signature.isEmpty ? split.signature : signature,
            senderName: senderName,
            senderEmail: senderEmail
        )
        return SignatureExtractResult(body: body, signature: signature, profile: profile)
    }

    private static func splitSignature(
        _ text: String,
        senderName: String,
        senderEmail: String
    ) -> (body: String, signature: String) {
        let lines = text.split(omittingEmptySubsequences: false, whereSeparator: \.isNewline).map(String.init)
        guard lines.count >= 2 else { return (text, "") }

        if let dash = peelDashSignature(lines) {
            return dash
        }

        var start = lines.count
        var weakRun = 0
        for index in stride(from: lines.count - 1, through: 0, by: -1) {
            let trimmed = lines[index].trimmingCharacters(in: .whitespaces)
            if trimmed.isEmpty {
                if start < lines.count {
                    if index + 1 < start {
                        break
                    }
                    start = index
                }
                continue
            }
            let kind = classify(trimmed, senderName: senderName, senderEmail: senderEmail)
            switch kind {
            case .strong:
                start = index
                weakRun = 0
            case .weak:
                start = index
                weakRun += 1
                if weakRun > 4 { break }
            case .closing:
                if start < lines.count {
                    start = index
                } else {
                    break
                }
            case .body:
                break
            }
            if kind == .body { break }
        }

        guard start > 0, start < lines.count else { return (text, "") }
        let signatureLines = Array(lines[start...])
        let score = signatureScore(signatureLines, senderName: senderName, senderEmail: senderEmail)
        guard score >= 3 else { return (text, "") }
        let body = lines[..<start].joined(separator: "\n")
        let signature = signatureLines.joined(separator: "\n")
        if body.trimmingCharacters(in: .whitespacesAndNewlines).count < 8 {
            return (text, "")
        }
        return (body, signature)
    }

    private static func peelDashSignature(_ lines: [String]) -> (body: String, signature: String)? {
        guard let sig = lines.lastIndex(where: { $0 == "-- " || $0 == "--" }) else { return nil }
        guard sig > 0, sig >= (lines.count * 2) / 3 else { return nil }
        let body = lines[..<sig].joined(separator: "\n")
        let signature = lines[(sig + 1)...].joined(separator: "\n")
        if body.trimmingCharacters(in: .whitespacesAndNewlines).count < 8 {
            return nil
        }
        return (body, signature)
    }

    private enum LineKind {
        case strong, weak, closing, body
    }

    private static func classify(_ line: String, senderName: String, senderEmail: String) -> LineKind {
        if isClosing(line) || isDeviceFooter(line) { return .closing }
        if isPhone(line) || isWebsite(line) || isAddress(line) { return .strong }
        if namesMatch(line, senderName: senderName) { return .strong }
        if looksLikePersonName(line) { return .strong }
        if isTitle(line) { return .strong }
        if isLocationList(line) { return .strong }
        if isEmailLine(line, senderEmail: senderEmail) { return .weak }
        if looksLikeCompany(line) { return .weak }
        if isOfficeLabel(line) || isHiringLine(line) { return .weak }
        if isImageArtifact(line) { return .weak }
        if looksLikeSentence(line) { return .body }
        if line.count <= 42 { return .weak }
        return .body
    }

    private static func signatureScore(_ lines: [String], senderName: String, senderEmail: String) -> Int {
        var score = 0
        for raw in lines {
            let line = raw.trimmingCharacters(in: .whitespaces)
            guard !line.isEmpty else { continue }
            if looksLikeSentence(line) && !isTitle(line) { score -= 4 }
            if isPhone(line) { score += 4 }
            if namesMatch(line, senderName: senderName) { score += 3 }
            if looksLikePersonName(line) { score += 2 }
            if isTitle(line) { score += 3 }
            if isWebsite(line) { score += 3 }
            if isAddress(line) { score += 3 }
            if isLocationList(line) { score += 3 }
            if looksLikeCompany(line) { score += 2 }
            if isOfficeLabel(line) || isHiringLine(line) { score += 1 }
            if isEmailLine(line, senderEmail: senderEmail) { score += 1 }
            if isDeviceFooter(line) { score += 1 }
        }
        return score
    }

    static func parseProfile(_ signature: String, senderName: String, senderEmail: String) -> PersonProfile {
        let lines = signature
            .split(omittingEmptySubsequences: false, whereSeparator: \.isNewline)
            .map { $0.trimmingCharacters(in: .whitespaces) }
            .filter { !$0.isEmpty && !isClosing($0) && !isDeviceFooter($0) && !isImageArtifact($0) }

        var profile = PersonProfile()
        var addressParts: [String] = []
        for line in lines {
            if profile.phone.isEmpty, isPhone(line) {
                profile.phone = normalizePhone(line)
                continue
            }
            if profile.website.isEmpty, isWebsite(line) {
                profile.website = normalizeWebsite(line)
                continue
            }
            if isEmailLine(line, senderEmail: senderEmail) {
                continue
            }
            if isAddress(line) {
                addressParts.append(line)
                continue
            }
            if profile.inferredName.isEmpty, namesMatch(line, senderName: senderName) || looksLikePersonName(line) {
                profile.inferredName = line
                continue
            }
            if profile.title.isEmpty, isTitle(line) {
                profile.title = line
                continue
            }
            if profile.company.isEmpty, looksLikeCompany(line) {
                profile.company = line
                continue
            }
        }
        if !addressParts.isEmpty {
            profile.address = addressParts.joined(separator: ", ")
        }
        if profile.inferredName.isEmpty, looksLikePersonName(senderName) {
            profile.inferredName = senderName
        }
        return profile
    }

    private static func stripImageArtifacts(_ text: String) -> String {
        text.split(omittingEmptySubsequences: false, whereSeparator: \.isNewline)
            .map(String.init)
            .filter { !isImageArtifact($0.trimmingCharacters(in: .whitespaces)) }
            .joined(separator: "\n")
    }

    private static func isImageArtifact(_ line: String) -> Bool {
        let folded = line.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if folded.hasPrefix("cid:") { return true }
        return folded.range(of: #"^image\d{2,4}(\.(png|jpe?g|gif|bmp|tif{1,2}))?$"#, options: .regularExpression) != nil
    }

    private static func isPhone(_ line: String) -> Bool {
        let digits = line.filter(\.isNumber)
        guard (10...15).contains(digits.count) else { return false }
        let folded = line.lowercased()
        if folded.contains("tel") || folded.contains("phone") || folded.contains("mobile")
            || folded.contains("cell") || folded.hasPrefix("m:") || folded.hasPrefix("o:")
        {
            return true
        }
        return line.contains("(") || line.contains("-") || line.contains("+") || line.contains(".")
    }

    private static func normalizePhone(_ line: String) -> String {
        let stripped = line.replacingOccurrences(
            of: "(?i)^(tel|phone|mobile|cell|m|o|direct|office)\\s*[:.]\\s*",
            with: "",
            options: .regularExpression
        )
        return stripped.trimmingCharacters(in: .whitespaces)
    }

    private static func isWebsite(_ line: String) -> Bool {
        let folded = line.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if folded.hasPrefix("http://") || folded.hasPrefix("https://") || folded.hasPrefix("www.") {
            return true
        }
        return folded.range(
            of: #"^[a-z0-9.-]+\.(com|org|net|io|co|ai|app|us|biz|edu)(/[^\s]*)?$"#,
            options: .regularExpression
        ) != nil
    }

    private static func normalizeWebsite(_ line: String) -> String {
        var value = line.trimmingCharacters(in: .whitespacesAndNewlines)
        if let match = value.range(of: #"https?://[^\s]+"#, options: .regularExpression) {
            return String(value[match])
        }
        if value.lowercased().hasPrefix("www.") {
            return "https://\(value)"
        }
        if !value.contains("://") {
            return "https://\(value)"
        }
        return value
    }

    private static func isEmailLine(_ line: String, senderEmail: String) -> Bool {
        guard let match = line.range(of: #"[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}"#, options: [.regularExpression, .caseInsensitive]) else {
            return false
        }
        let email = String(line[match]).lowercased()
        return email == senderEmail.lowercased() || line.split(separator: " ").count <= 3
    }

    private static func isAddress(_ line: String) -> Bool {
        if line.range(
            of: #"(?i)\d+.+\b(st|street|ave|avenue|blvd|boulevard|rd|road|dr|drive|ln|lane|way|suite|ste|fl|floor|apt|unit)\b"#,
            options: .regularExpression
        ) != nil {
            return true
        }
        return line.range(
            of: #"^[A-Za-z .'-]+,\s*([A-Z]{2}|[A-Za-z .']+)\s+\d{5}(-\d{4})?$"#,
            options: .regularExpression
        ) != nil
    }

    private static func isLocationList(_ line: String) -> Bool {
        let folded = line.lowercased().trimmingCharacters(in: .whitespaces)
        if folded.hasPrefix("offices:")
            || folded.hasPrefix("locations:")
            || folded.hasPrefix("office locations")
        {
            return true
        }
        let parts = line.split(separator: "|").map { $0.trimmingCharacters(in: .whitespaces) }
        guard parts.count >= 3 else { return false }
        return parts.allSatisfy { part in
            (1...40).contains(part.count) && part.split(separator: " ").count <= 5
        }
    }

    private static func isOfficeLabel(_ line: String) -> Bool {
        let folded = line.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: ": "))
        return folded == "corporate office"
            || folded == "head office"
            || folded == "main office"
            || folded == "mailing address"
            || folded == "headquarters"
            || folded.hasPrefix("corporate office")
    }

    private static func isHiringLine(_ line: String) -> Bool {
        let folded = line.lowercased()
        if folded.contains("we're hiring") || folded.contains("we’re hiring")
            || folded.contains("we are hiring") || folded.contains("now hiring")
        {
            return true
        }
        return folded.contains("careers page")
            || folded.contains("career page")
            || folded.contains("join our team")
    }

    private static func isTitle(_ line: String) -> Bool {
        let folded = line.lowercased()
        let keywords = [
            "ceo", "cto", "cfo", "coo", "founder", "co-founder", "president", "director",
            "manager", "engineer", "designer", "partner", "principal", "counsel", "attorney",
            "analyst", "specialist", "coordinator", "consultant", "architect", "lead",
            "head of", "vp ", "vice president", "managing", "officer",
        ]
        return keywords.contains { folded.contains($0) } && line.count <= 60 && !looksLikeSentence(line)
    }

    private static func looksLikePersonName(_ line: String) -> Bool {
        let words = line.split(separator: " ")
        guard (2...4).contains(words.count), line.count <= 40, line.filter(\.isNumber).isEmpty else {
            return false
        }
        guard !looksLikeSentence(line) else { return false }
        return words.allSatisfy { word in
            guard let first = word.first else { return false }
            return first.isUppercase || word == "&"
        }
    }

    private static func namesMatch(_ line: String, senderName: String) -> Bool {
        let folded = line.lowercased()
        let name = senderName.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard name.count >= 3, !name.contains("@") else { return false }
        if folded == name { return true }
        if name.contains(" "), folded.hasPrefix(name) { return true }
        let parts = name.split(separator: " ")
        if parts.count >= 2 {
            return folded == parts.map(String.init).joined(separator: " ")
        }
        return false
    }

    private static func looksLikeCompany(_ line: String) -> Bool {
        let words = line.split(separator: " ")
        guard (1...6).contains(words.count), line.count <= 48 else { return false }
        if looksLikeSentence(line) || isTitle(line) || isPhone(line) || isWebsite(line) { return false }
        let small = Set(["and", "of", "the", "at", "&", "+"])
        let titled = words.filter { word in
            let token = word.trimmingCharacters(in: CharacterSet(charactersIn: ".,"))
            guard let first = token.first else { return false }
            return first.isUppercase || small.contains(token.lowercased())
        }
        return titled.count == words.count
    }

    private static func looksLikeSentence(_ line: String) -> Bool {
        if isLocationList(line) { return false }
        if line.count > 70 { return true }
        let words = line.split(separator: " ")
        if words.count >= 8 { return true }
        if line.contains("!"), words.count >= 4 { return true }
        if line.contains("?"), words.count >= 4 { return true }
        if line.hasSuffix("."), words.count >= 5 { return true }
        return false
    }

    private static func isClosing(_ line: String) -> Bool {
        let folded = line.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: ",.! "))
        let closings: Set<String> = [
            "thanks", "thank you", "thanks!", "best", "best regards", "kind regards",
            "regards", "cheers", "sincerely", "warmly", "take care", "talk soon",
            "sent from my iphone", "sent from my ipad",
        ]
        return closings.contains(folded)
    }

    private static func isDeviceFooter(_ line: String) -> Bool {
        let folded = line.lowercased()
        return folded.hasPrefix("sent from my ")
            || folded.hasPrefix("get outlook for ")
            || folded == "sent from gmail"
    }
}
