import Foundation
import UniformTypeIdentifiers

struct OutgoingAttachment: Sendable {
    var filename: String
    var mimeType: String
    var data: Data
}

enum GmailOutgoing {
    static func rfc822(
        fromName: String,
        fromEmail: String,
        to: [String],
        cc: [String] = [],
        bcc: [String] = [],
        subject: String,
        body: String,
        htmlBody: String? = nil,
        attachments: [OutgoingAttachment],
        inReplyTo: String?,
        references: String?
    ) -> Data {
        var headers: [(String, String)] = [
            ("From", mailbox(name: fromName, email: fromEmail)),
            ("To", to.map { mailbox(name: "", email: $0) }.joined(separator: ", ")),
        ]
        if !cc.isEmpty {
            headers.append(("Cc", cc.map { mailbox(name: "", email: $0) }.joined(separator: ", ")))
        }
        if !bcc.isEmpty {
            headers.append(("Bcc", bcc.map { mailbox(name: "", email: $0) }.joined(separator: ", ")))
        }
        headers.append(contentsOf: [
            ("Subject", encodedWord(subject)),
            ("Date", rfc2822Date(Date())),
            ("Message-ID", "<\(UUID().uuidString.lowercased())@z8l.app>"),
            ("MIME-Version", "1.0"),
        ])
        if let inReplyTo, !inReplyTo.isEmpty {
            headers.append(("In-Reply-To", angled(inReplyTo)))
        }
        if let references, !references.isEmpty {
            headers.append(("References", references))
        }

        let html = htmlBody?.trimmingCharacters(in: .whitespacesAndNewlines)
        let altBoundary = "z8l_alt_\(UUID().uuidString.replacingOccurrences(of: "-", with: ""))"
        let alternative = html.map { alternativeParts(plain: body, html: $0, boundary: altBoundary) }

        if attachments.isEmpty {
            if let alternative {
                headers.append(("Content-Type", "multipart/alternative; boundary=\"\(altBoundary)\""))
                return message(headers: headers, body: alternative + "--\(altBoundary)--\r\n")
            }
            headers.append(("Content-Type", "text/plain; charset=\"UTF-8\""))
            headers.append(("Content-Transfer-Encoding", "base64"))
            return message(headers: headers, body: wrappedBase64(Data(body.utf8)))
        }

        let boundary = "z8l_\(UUID().uuidString.replacingOccurrences(of: "-", with: ""))"
        headers.append(("Content-Type", "multipart/mixed; boundary=\"\(boundary)\""))
        var parts = ""
        if let alternative {
            parts += "--\(boundary)\r\n"
            parts += "Content-Type: multipart/alternative; boundary=\"\(altBoundary)\"\r\n\r\n"
            parts += alternative
            parts += "--\(altBoundary)--\r\n"
        } else {
            parts += "--\(boundary)\r\n"
            parts += "Content-Type: text/plain; charset=\"UTF-8\"\r\n"
            parts += "Content-Transfer-Encoding: base64\r\n\r\n"
            parts += wrappedBase64(Data(body.utf8))
            parts += "\r\n"
        }
        for attachment in attachments {
            parts += "--\(boundary)\r\n"
            parts += "Content-Type: \(attachment.mimeType); name=\"\(asciiFilename(attachment.filename))\"\r\n"
            parts += "Content-Disposition: attachment; filename=\"\(asciiFilename(attachment.filename))\"\r\n"
            parts += "Content-Transfer-Encoding: base64\r\n\r\n"
            parts += wrappedBase64(attachment.data)
            parts += "\r\n"
        }
        parts += "--\(boundary)--\r\n"
        return message(headers: headers, body: parts)
    }

    static func replySubject(_ subject: String) -> String {
        let trimmed = subject.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty { return "" }
        if trimmed.lowercased().hasPrefix("re:") { return trimmed }
        return "Re: \(trimmed)"
    }

    static func forwardSubject(_ subject: String) -> String {
        let trimmed = subject.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty { return "" }
        let folded = trimmed.lowercased()
        if folded.hasPrefix("fwd:") || folded.hasPrefix("fw:") { return trimmed }
        return "Fwd: \(trimmed)"
    }

    static func references(existing: String?, messageID: String?) -> String? {
        var parts = (existing ?? "")
            .split(whereSeparator: \.isWhitespace)
            .map(String.init)
            .filter { !$0.isEmpty }
        if let messageID, !messageID.isEmpty, !parts.contains(messageID) {
            parts.append(angled(messageID))
        }
        return parts.isEmpty ? nil : parts.joined(separator: " ")
    }

    static func mimeType(for attachment: Attachment) -> String {
        if let type = UTType(attachment.uti), let mime = type.preferredMIMEType {
            return mime
        }
        return "application/octet-stream"
    }

    static func uniquedEmails(_ emails: [String]) -> [String] {
        var seen = Set<String>()
        var result: [String] = []
        for email in emails {
            let key = email.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            guard key.contains("@"), seen.insert(key).inserted else { continue }
            result.append(key)
        }
        return result
    }

    private static func alternativeParts(plain: String, html: String, boundary: String) -> String {
        var parts = ""
        parts += "--\(boundary)\r\n"
        parts += "Content-Type: text/plain; charset=\"UTF-8\"\r\n"
        parts += "Content-Transfer-Encoding: base64\r\n\r\n"
        parts += wrappedBase64(Data(plain.utf8))
        parts += "\r\n"
        parts += "--\(boundary)\r\n"
        parts += "Content-Type: text/html; charset=\"UTF-8\"\r\n"
        parts += "Content-Transfer-Encoding: base64\r\n\r\n"
        parts += wrappedBase64(Data(html.utf8))
        parts += "\r\n"
        return parts
    }

    private static func message(headers: [(String, String)], body: String) -> Data {
        let headerBlock = headers
            .map { "\($0.0): \($0.1)" }
            .joined(separator: "\r\n")
        return Data("\(headerBlock)\r\n\r\n\(body)".utf8)
    }

    private static func mailbox(name: String, email: String) -> String {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return email }
        return "\(encodedWord(trimmed)) <\(email)>"
    }

    private static func encodedWord(_ value: String) -> String {
        if value.unicodeScalars.allSatisfy({ $0.isASCII && $0.value >= 32 && $0.value < 127 }) {
            return value
        }
        return "=?UTF-8?B?\(Data(value.utf8).base64EncodedString())?="
    }

    private static func asciiFilename(_ filename: String) -> String {
        let cleaned = filename
            .replacingOccurrences(of: "\"", with: "")
            .replacingOccurrences(of: "\r", with: "")
            .replacingOccurrences(of: "\n", with: "")
        if cleaned.unicodeScalars.allSatisfy({ $0.isASCII && $0.value >= 32 && $0.value < 127 }) {
            return cleaned
        }
        return "attachment"
    }

    private static func angled(_ value: String) -> String {
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.hasPrefix("<"), trimmed.hasSuffix(">") {
            return trimmed
        }
        return "<\(trimmed)>"
    }

    private static func rfc2822Date(_ date: Date) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone.current
        formatter.dateFormat = "EEE, dd MMM yyyy HH:mm:ss Z"
        return formatter.string(from: date)
    }

    private static func wrappedBase64(_ data: Data) -> String {
        let raw = data.base64EncodedString()
        guard !raw.isEmpty else { return "" }
        var lines: [String] = []
        var index = raw.startIndex
        while index < raw.endIndex {
            let end = raw.index(index, offsetBy: 76, limitedBy: raw.endIndex) ?? raw.endIndex
            lines.append(String(raw[index..<end]))
            index = end
        }
        return lines.joined(separator: "\r\n")
    }
}
