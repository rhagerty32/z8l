import CryptoKit
import Foundation

enum ComposeFileStore {
    static var root: URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent("Library/Application Support")
        return base.appendingPathComponent("z8l/compose", isDirectory: true)
    }

    static func importFile(from url: URL) -> Attachment? {
        let accessed = url.startAccessingSecurityScopedResource()
        defer {
            if accessed {
                url.stopAccessingSecurityScopedResource()
            }
        }
        let dest = root
            .appendingPathComponent(UUID().uuidString, isDirectory: true)
            .appendingPathComponent(url.lastPathComponent)
        do {
            try FileManager.default.createDirectory(
                at: dest.deletingLastPathComponent(),
                withIntermediateDirectories: true
            )
            if FileManager.default.fileExists(atPath: dest.path) {
                try FileManager.default.removeItem(at: dest)
            }
            try FileManager.default.copyItem(at: url, to: dest)
            return Attachment.fromFileURL(dest)
        } catch {
            print("[z8l] compose copy failed: \(error)")
            return nil
        }
    }

    static func importFiles(_ result: Result<[URL], Error>) -> [Attachment] {
        guard let urls = try? result.get() else { return [] }
        return importFileURLs(urls)
    }

    static func importFileURLs(_ urls: [URL]) -> [Attachment] {
        urls.compactMap { url in
            guard url.isFileURL else { return nil }
            var isDirectory: ObjCBool = false
            guard FileManager.default.fileExists(atPath: url.path, isDirectory: &isDirectory),
                  !isDirectory.boolValue
            else { return nil }
            return importFile(from: url)
        }
    }

    static func importData(_ data: Data, filename: String) -> Attachment? {
        let safeName = filename.isEmpty ? "attachment" : filename
        let dest = root
            .appendingPathComponent(UUID().uuidString, isDirectory: true)
            .appendingPathComponent(safeName)
        do {
            try FileManager.default.createDirectory(
                at: dest.deletingLastPathComponent(),
                withIntermediateDirectories: true
            )
            try data.write(to: dest, options: .atomic)
            return Attachment.fromFileURL(dest)
        } catch {
            print("[z8l] compose data copy failed: \(error)")
            return nil
        }
    }
}

enum AttachmentFileStore {
    static var root: URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent("Library/Application Support")
        return base.appendingPathComponent("z8l/attachments", isDirectory: true)
    }

    static func url(for attachment: Attachment) -> URL? {
        guard let account = attachment.accountEmail, !account.isEmpty,
              let messageID = attachment.gmailMessageID, !messageID.isEmpty
        else { return nil }
        let attachmentID = attachment.gmailAttachmentID ?? attachment.filename
        guard !attachmentID.isEmpty else { return nil }
        return url(accountEmail: account, messageID: messageID, attachmentID: attachmentID, filename: attachment.filename)
    }

    static func existingURL(for attachment: Attachment) -> URL? {
        if let fileURL = attachment.fileURL, FileManager.default.fileExists(atPath: fileURL.path) {
            return fileURL
        }
        guard let url = url(for: attachment), FileManager.default.fileExists(atPath: url.path) else {
            return nil
        }
        return url
    }

    static func write(_ data: Data, for attachment: Attachment) -> URL? {
        guard let url = url(for: attachment) else { return nil }
        do {
            try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            try data.write(to: url, options: .atomic)
            return url
        } catch {
            print("[z8l] attachment cache write failed: \(error)")
            return nil
        }
    }

    static func url(accountEmail: String, messageID: String, attachmentID: String, filename: String) -> URL {
        let digest = SHA256.hash(data: Data("\(accountEmail)|\(messageID)|\(attachmentID)".utf8))
        let stem = digest.prefix(16).map { String(format: "%02x", $0) }.joined()
        let ext = (filename as NSString).pathExtension
        let name = ext.isEmpty ? stem : "\(stem).\(ext)"
        let account = accountEmail.replacingOccurrences(of: "/", with: "_")
        return root
            .appendingPathComponent(account, isDirectory: true)
            .appendingPathComponent(messageID, isDirectory: true)
            .appendingPathComponent(name)
    }
}

actor AttachmentLoader {
    static let shared = AttachmentLoader()

    private var inflight: [String: Task<Data, Error>] = [:]

    func data(for attachment: Attachment, accessToken: String) async throws -> Data {
        if let url = AttachmentFileStore.existingURL(for: attachment),
           let data = try? Data(contentsOf: url),
           !data.isEmpty
        {
            return data
        }
        guard let messageID = attachment.gmailMessageID,
              let attachmentID = attachment.gmailAttachmentID
        else {
            throw GmailAPIError.http(0, "Missing Gmail attachment identifiers")
        }
        let key = "\(attachment.accountEmail ?? "")|\(messageID)|\(attachmentID)"
        if let existing = inflight[key] {
            return try await existing.value
        }
        let task = Task {
            let client = GmailAPIClient(accessToken: accessToken)
            let data = try await client.attachmentData(messageID: messageID, attachmentID: attachmentID)
            _ = AttachmentFileStore.write(data, for: attachment)
            return data
        }
        inflight[key] = task
        defer { inflight[key] = nil }
        return try await task.value
    }
}
