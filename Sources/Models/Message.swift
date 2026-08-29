import Foundation
import UniformTypeIdentifiers

enum AttachmentKind: Hashable, Sendable {
    case image
    case file
}

struct Attachment: Identifiable, Hashable, Sendable {
    var id: UUID
    var filename: String
    var byteCount: Int64
    var uti: String
    var kind: AttachmentKind
    var placeholderLabel: String?
    var fileURL: URL?
    var gmailAttachmentID: String? = nil
    var gmailMessageID: String? = nil
    var accountEmail: String? = nil
    var isInline: Bool = false
    var contentID: String? = nil

    var resolvedFileURL: URL? {
        AttachmentFileStore.existingURL(for: self)
    }

    var isLikelySignatureAsset: Bool {
        guard kind == .image else { return false }
        let stem = ((filename as NSString).deletingPathExtension as String).lowercased()
        let outlookInline = stem.range(of: #"^image\d{2,4}$"#, options: .regularExpression) != nil
        if outlookInline { return true }
        if isInline, byteCount > 0, byteCount < 12_000 { return true }
        return false
    }

    var byteCountLabel: String {
        Formatters.bytes(byteCount)
    }

    var symbolName: String {
        let type = UTType(uti)
        if type?.conforms(to: .spreadsheet) == true {
            return "tablecells"
        }
        if type?.conforms(to: .pdf) == true {
            return "doc.richtext"
        }
        if kind == .image {
            return "photo"
        }
        return "doc.fill"
    }

    static func fromFileURL(_ url: URL) -> Attachment {
        let values = try? url.resourceValues(forKeys: [.fileSizeKey, .contentTypeKey, .nameKey])
        let type = values?.contentType ?? UTType(filenameExtension: url.pathExtension) ?? .data
        let kind: AttachmentKind = type.conforms(to: .image) ? .image : .file
        return Attachment(
            id: UUID(),
            filename: values?.name ?? url.lastPathComponent,
            byteCount: Int64(values?.fileSize ?? 0),
            uti: type.identifier,
            kind: kind,
            placeholderLabel: kind == .image ? url.deletingPathExtension().lastPathComponent : nil,
            fileURL: url
        )
    }
}

struct Message: Identifiable, Hashable, Sendable {
    var id: UUID
    var conversationID: UUID
    var from: String
    var sentAt: Date
    var body: String
    var recipientEmails: [String]
    var attachments: [Attachment]
    var gmailMessageID: String? = nil
    var quotedBody: String? = nil
    var rawBody: String? = nil
    var rfcMessageID: String? = nil
    var rfcReferences: String? = nil
    var isPartial: Bool = false
    var htmlBody: String? = nil
    var htmlQuoted: String? = nil

    var hasHTMLBody: Bool {
        !(htmlBody?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ?? true)
    }

    var fullHTMLBody: String? {
        if let raw = rawBody?.trimmingCharacters(in: .whitespacesAndNewlines),
           !raw.isEmpty,
           raw.range(of: #"</?[a-zA-Z][^>]*>"#, options: .regularExpression) != nil
        {
            return raw
        }
        var parts: [String] = []
        if let html = htmlBody?.trimmingCharacters(in: .whitespacesAndNewlines), !html.isEmpty {
            parts.append(html)
        }
        if let quoted = htmlQuoted?.trimmingCharacters(in: .whitespacesAndNewlines), !quoted.isEmpty {
            parts.append(quoted)
        }
        if parts.isEmpty { return nil }
        return parts.joined(separator: "\n<hr>\n")
    }

    var hasHiddenQuote: Bool {
        let quoted = quotedBody?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let quotedHTML = htmlQuoted?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return !quoted.isEmpty || !quotedHTML.isEmpty
    }

    /// Forward with no extra commentary — chat shows a placeholder, not an empty bubble.
    var isBareForward: Bool {
        let htmlText = (htmlBody.map { QuoteClipper.htmlToText($0) } ?? "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        let plain = body.trimmingCharacters(in: .whitespacesAndNewlines)
        let authored = (hasHTMLBody && !htmlText.isEmpty) ? htmlText : plain
        if !authored.isEmpty, !QuoteClipper.isForwardOnlyText(authored) {
            return false
        }
        return QuoteClipper.looksLikeForwardedContent(quotedBody)
            || QuoteClipper.looksLikeForwardedContent(htmlQuoted)
            || QuoteClipper.isForwardOnlyText(plain)
            || (!hasHiddenQuote && QuoteClipper.looksLikeForwardedContent(rawBody))
    }

    var visibleAttachments: [Attachment] {
        attachments.filter { !$0.isLikelySignatureAsset }
    }
}
