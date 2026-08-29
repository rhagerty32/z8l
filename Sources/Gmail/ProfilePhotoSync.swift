import CryptoKit
import Foundation

struct CachedPhoto: Sendable {
    var email: String
    var fileURL: URL
    var fetchedAt: Date
}

enum ProfilePhotoSync {
    static let ownMaxAge: TimeInterval = 24 * 60 * 60
    static let otherMaxAge: TimeInterval = 7 * 24 * 60 * 60

    static func hydrate() -> [CachedPhoto] {
        AvatarDisk.shared.existingPhotos()
    }

    static func refresh(
        accountEmail: String,
        accessToken: String,
        pictureURL: String?,
        emails: [String]
    ) async -> (photos: [CachedPhoto], names: [String: String]) {
        let client = PeopleAPIClient(accessToken: accessToken)
        var remote: [String: String] = [:]
        var names: [String: String] = [:]
        let own = accountEmail.lowercased()
        let wanted = Set(emails.map { $0.lowercased() } + [own])
        if AvatarDisk.shared.needsFetch(email: own, maxAge: ownMaxAge) {
        if let pictureURL, !pictureURL.isEmpty, !isPlaceholderPhoto(pictureURL) {
            remote[own] = pictureURL
        }
        if let info = try? await client.userInfo() {
            if let picture = info.picture, !isPlaceholderPhoto(picture) {
                remote[info.email?.lowercased() ?? own] = picture
            }
        }
        }
        let othersNeedFetch = wanted.contains {
            $0 != own && AvatarDisk.shared.needsFetch(email: $0, maxAge: otherMaxAge)
        }
        if othersNeedFetch {
            let directory = await listedDirectory(using: client)
            names = directory.names
            for (email, url) in directory.photos where remote[email] == nil {
                if !isPlaceholderPhoto(url) {
                    remote[email] = url
                }
            }
        }
        var hits: [CachedPhoto] = []
        await withTaskGroup(of: CachedPhoto?.self) { group in
            for email in wanted {
                let maxAge = email == own ? ownMaxAge : otherMaxAge
                guard let remoteURL = remote[email] else { continue }
                guard AvatarDisk.shared.needsFetch(email: email, maxAge: maxAge) else { continue }
                group.addTask {
                    await download(email: email, remoteURL: remoteURL)
                }
            }
            for await hit in group {
                if let hit {
                    hits.append(hit)
                }
            }
        }
        return (hits, names)
    }

    private static func listedDirectory(using client: PeopleAPIClient) async -> (photos: [String: String], names: [String: String]) {
        if let cached = AvatarDisk.shared.cachedDirectoryIfFresh(maxAge: otherMaxAge) {
            return (cached, [:])
        }
        let fresh = (try? await client.directory()) ?? (photos: [:], names: [:])
        if !fresh.photos.isEmpty {
            AvatarDisk.shared.storeDirectory(fresh.photos)
            return fresh
        }
        return (AvatarDisk.shared.cachedDirectoryIfFresh(maxAge: .infinity) ?? [:], fresh.names)
    }

    private static func download(email: String, remoteURL: String) async -> CachedPhoto? {
        guard let url = sizedPhotoURL(remoteURL) else { return nil }
        var request = URLRequest(url: url)
        request.setValue("z8l/0.1", forHTTPHeaderField: "User-Agent")
        guard let (data, response) = try? await URLSession.shared.data(for: request),
              let http = response as? HTTPURLResponse,
              (200..<300).contains(http.statusCode),
              data.count > 32
        else { return nil }
        let type = http.value(forHTTPHeaderField: "Content-Type") ?? ""
        guard let fileURL = AvatarDisk.shared.save(email: email, data: data, contentType: type, remoteURL: remoteURL)
        else { return nil }
        return CachedPhoto(email: email, fileURL: fileURL, fetchedAt: Date())
    }

    private static func sizedPhotoURL(_ raw: String) -> URL? {
        guard let regex = try? NSRegularExpression(pattern: "=s\\d+") else {
            return URL(string: raw)
        }
        let range = NSRange(raw.startIndex..<raw.endIndex, in: raw)
        let sized = regex.stringByReplacingMatches(in: raw, options: [], range: range, withTemplate: "=s256")
        return URL(string: sized)
    }

    private static func isPlaceholderPhoto(_ url: String) -> Bool {
        url.contains("default-user") || url.contains("/AAAAAAAAAAI/")
    }
}

struct AvatarRecord: Codable, Sendable {
    var fetchedAt: Date
    var remoteURL: String
    var fileName: String
}

final class AvatarDisk: @unchecked Sendable {
    static let shared = AvatarDisk()

    private let lock = NSLock()
    private var index: [String: AvatarRecord]
    private var directoryCache: [String: String] = [:]
    private var directoryFetchedAt: Date?
    private let directory: URL
    private let indexURL: URL

    private init() {
        let root = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("z8l", isDirectory: true)
            .appendingPathComponent("avatars", isDirectory: true)
        directory = root
        indexURL = root.appendingPathComponent("index.json")
        try? FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        if let data = try? Data(contentsOf: indexURL),
           let decoded = try? JSONDecoder().decode([String: AvatarRecord].self, from: data)
        {
            index = decoded
        } else {
            index = [:]
        }
    }

    func existingPhotos() -> [CachedPhoto] {
        lock.lock()
        let snapshot = index
        lock.unlock()
        return snapshot.compactMap { email, record in
            let url = directory.appendingPathComponent(record.fileName)
            guard FileManager.default.fileExists(atPath: url.path) else { return nil }
            return CachedPhoto(email: email, fileURL: url, fetchedAt: record.fetchedAt)
        }
    }

    func cachedDirectoryIfFresh(maxAge: TimeInterval) -> [String: String]? {
        lock.lock()
        defer { lock.unlock() }
        if maxAge == .infinity {
            return directoryCache.isEmpty ? nil : directoryCache
        }
        guard let directoryFetchedAt,
              Date().timeIntervalSince(directoryFetchedAt) < maxAge,
              !directoryCache.isEmpty
        else { return nil }
        return directoryCache
    }

    func storeDirectory(_ map: [String: String]) {
        lock.lock()
        directoryCache = map
        directoryFetchedAt = Date()
        lock.unlock()
    }

    func needsFetch(email: String, maxAge: TimeInterval) -> Bool {
        let key = email.lowercased()
        lock.lock()
        let record = index[key]
        lock.unlock()
        guard let record else { return true }
        let url = directory.appendingPathComponent(record.fileName)
        guard FileManager.default.fileExists(atPath: url.path) else { return true }
        return Date().timeIntervalSince(record.fetchedAt) >= maxAge
    }

    func save(email: String, data: Data, contentType: String, remoteURL: String) -> URL? {
        let key = email.lowercased()
        let ext = contentType.contains("png") ? "png" : "jpg"
        let fileName = "\(fileStem(for: key)).\(ext)"
        let url = directory.appendingPathComponent(fileName)
        do {
            try data.write(to: url, options: .atomic)
            lock.lock()
            index[key] = AvatarRecord(fetchedAt: Date(), remoteURL: remoteURL, fileName: fileName)
            if let encoded = try? JSONEncoder().encode(index) {
                try? encoded.write(to: indexURL, options: .atomic)
            }
            lock.unlock()
            return url
        } catch {
            print("[z8l] avatar save failed: \(error)")
            return nil
        }
    }

    private func fileStem(for email: String) -> String {
        let digest = SHA256.hash(data: Data(email.utf8))
        return digest.map { String(format: "%02x", $0) }.joined()
    }
}
