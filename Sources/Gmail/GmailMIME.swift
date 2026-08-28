import CryptoKit
import Foundation
import UniformTypeIdentifiers

enum StableID {
    static func uuid(_ parts: String...) -> UUID {
        let joined = parts.joined(separator: "\u{1e}")
        let digest = SHA256.hash(data: Data(joined.utf8))
        var bytes = Array(digest.prefix(16))
        bytes[6] = (bytes[6] & 0x0F) | 0x50
        bytes[8] = (bytes[8] & 0x3F) | 0x80
        return UUID(uuid: (
            bytes[0], bytes[1], bytes[2], bytes[3],
            bytes[4], bytes[5], bytes[6], bytes[7],
            bytes[8], bytes[9], bytes[10], bytes[11],
            bytes[12], bytes[13], bytes[14], bytes[15]
        ))
    }
}

enum MailAddressParser {
    static func parseList(_ raw: String) -> [(name: String?, email: String)] {
        var results: [(name: String?, email: String)] = []
        var current = ""
        var inQuotes = false
        for character in raw {
            if character == "\"" {
                inQuotes.toggle()
                current.append(character)
                continue
            }
            if character == "," && !inQuotes {
                if let mailbox = parseMailbox(current) {
                    results.append(mailbox)
                }
                current = ""
                continue
            }
            current.append(character)
        }
        if let mailbox = parseMailbox(current) {
            results.append(mailbox)
        }
        return results
    }

    static func parseMailbox(_ raw: String) -> (name: String?, email: String)? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        if let start = trimmed.lastIndex(of: "<"),
           let end = trimmed.lastIndex(of: ">"),
           start < end
        {
            let email = String(trimmed[trimmed.index(after: start)..<end])
                .trimmingCharacters(in: .whitespacesAndNewlines)
                .lowercased()
            guard email.contains("@") else { return nil }
            var name = String(trimmed[..<start]).trimmingCharacters(in: .whitespacesAndNewlines)
            name = name.trimmingCharacters(in: CharacterSet(charactersIn: "\""))
            return (name.isEmpty ? nil : name, email)
        }
        let email = trimmed.lowercased()
        guard email.contains("@") else { return nil }
        return (nil, email)
    }
}

enum GmailMIME {
    static func decodeParts(_ payload: GmailPayload?) -> (plain: String?, html: String?) {
        guard let payload else { return (nil, nil) }
        var text: String?
        var html: String?
        walk(payload, text: &text, html: &html)
        return (text, html)
    }

    static func decodeAndClip(_ payload: GmailPayload?) -> QuoteClipResult {
        let parts = decodeParts(payload)
        return QuoteClipper.clip(html: parts.html, plain: parts.plain)
    }

    static func attachments(
        from payload: GmailPayload?,
        messageID: String,
        accountEmail: String
    ) -> [Attachment] {
        guard let payload else { return [] }
        var result: [Attachment] = []
        collectAttachments(payload, messageID: messageID, accountEmail: accountEmail, into: &result)
        return result
    }

    private static func walk(_ part: GmailPayload, text: inout String?, html: inout String?) {
        let mime = (part.mimeType ?? "text/plain").lowercased()
        if mime.hasPrefix("multipart/") {
            for child in part.parts ?? [] {
                walk(child, text: &text, html: &html)
            }
            return
        }
        guard let data = part.body?.data, !data.isEmpty else { return }
        let decoded = decodeBase64(data)
        if mime == "text/plain", text == nil {
            text = decoded
        } else if mime == "text/html", html == nil {
            html = decoded
        }
    }

    private static func collectAttachments(
        _ part: GmailPayload,
        messageID: String,
        accountEmail: String,
        into result: inout [Attachment]
    ) {
        let mime = (part.mimeType ?? "").lowercased()
        if mime.hasPrefix("multipart/") {
            for child in part.parts ?? [] {
                collectAttachments(child, messageID: messageID, accountEmail: accountEmail, into: &result)
            }
            return
        }
        if mime.hasPrefix("text/") { return }

        let attachmentID = part.body?.attachmentId
        let inlineData = part.body?.data.flatMap(Data.decodeBase64URL)
        guard !(attachmentID ?? "").isEmpty || !(inlineData?.isEmpty ?? true) else { return }

        var filename = part.filename?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        if filename.isEmpty {
            filename = filenameFromDisposition(part) ?? ""
        }
        let isImage = mime.hasPrefix("image/")
            || UTType(filenameExtension: (filename as NSString).pathExtension)?.conforms(to: .image) == true
        if filename.isEmpty {
            guard isImage else { return }
            let ext = mime.split(separator: "/").last.map(String.init) ?? "png"
            filename = "image.\(ext)"
        }

        let type = UTType(filenameExtension: (filename as NSString).pathExtension)
            ?? (isImage ? .png : .data)
        let kind: AttachmentKind = type.conforms(to: .image) || isImage ? .image : .file
        let contentID = header(part, "content-id")?.trimmingCharacters(in: CharacterSet(charactersIn: "<> "))
        let isInline = isInlinePart(part, mime: mime)
        var attachment = Attachment(
            id: StableID.uuid("att", accountEmail, messageID, filename, attachmentID ?? contentID ?? ""),
            filename: filename,
            byteCount: Int64(part.body?.size ?? inlineData?.count ?? 0),
            uti: type.identifier,
            kind: kind,
            placeholderLabel: kind == .image ? (filename as NSString).deletingPathExtension : nil,
            fileURL: nil,
            gmailAttachmentID: attachmentID,
            gmailMessageID: messageID,
            accountEmail: accountEmail,
            isInline: isInline,
            contentID: contentID
        )
        if let inlineData, !inlineData.isEmpty {
            attachment.fileURL = AttachmentFileStore.write(inlineData, for: attachment)
            if attachment.byteCount == 0 {
                attachment.byteCount = Int64(inlineData.count)
            }
        } else if let cached = AttachmentFileStore.existingURL(for: attachment) {
            attachment.fileURL = cached
        }
        result.append(attachment)
    }

    private static func header(_ part: GmailPayload, _ name: String) -> String? {
        part.headers?.first { $0.name.lowercased() == name.lowercased() }?.value
    }

    private static func isInlinePart(_ part: GmailPayload, mime: String) -> Bool {
        let disposition = header(part, "content-disposition")?.lowercased() ?? ""
        if disposition.contains("inline") { return true }
        if disposition.contains("attachment") { return false }
        return mime.hasPrefix("image/") && header(part, "content-id") != nil
    }

    private static func filenameFromDisposition(_ part: GmailPayload) -> String? {
        guard let disposition = header(part, "content-disposition") else { return nil }
        guard let match = disposition.range(
            of: #"filename\*?=(?:UTF-8''|"?)([^";]+)"#,
            options: [.regularExpression, .caseInsensitive]
        ) else { return nil }
        var value = String(disposition[match])
        if let eq = value.firstIndex(of: "=") {
            value = String(value[value.index(after: eq)...])
        }
        value = value.trimmingCharacters(in: CharacterSet(charactersIn: "\"' "))
        return value.isEmpty ? nil : value
    }

    private static func decodeBase64(_ value: String) -> String {
        guard let data = Data.decodeBase64URL(value) else { return value }
        return String(data: data, encoding: .utf8)
            ?? String(data: data, encoding: .isoLatin1)
            ?? ""
    }
}
