import Foundation
import Security

struct GoogleAccountSession: Codable, Hashable, Sendable {
    var email: String
    var name: String
    var pictureURL: String?
    var accessToken: String
    var refreshToken: String
    var expiry: Date
    var scopes: [String]

    var account: Account {
        Account.google(email: email, displayName: name)
    }
}

enum TokenStore {
    static func save(_ session: GoogleAccountSession) throws {
        try FileStore.replaceAll(with: session)
        for email in Keychain.emails() {
            Keychain.delete(email: email)
        }
    }

    static func load(email: String) -> GoogleAccountSession? {
        if let session = FileStore.loadMap()[email] {
            return session
        }
        return migrateFromKeychain(email: email)
    }

    static func loadAll() -> [GoogleAccountSession] {
        var byEmail = FileStore.loadMap()
        if byEmail.isEmpty {
            for email in Keychain.emails() {
                if let session = migrateFromKeychain(email: email) {
                    byEmail[email] = session
                }
            }
        }
        return Array(byEmail.values)
    }

    static func delete(email: String) {
        Keychain.delete(email: email)
        FileStore.delete(email: email)
    }

    private static func migrateFromKeychain(email: String) -> GoogleAccountSession? {
        guard let data = Keychain.copy(account: email),
              let session = try? JSONDecoder().decode(GoogleAccountSession.self, from: data)
        else { return nil }
        try? FileStore.upsert(session: session)
        Keychain.delete(email: email)
        return session
    }
}

private enum Keychain {
    static func copy(account: String) -> Data? {
        var query = baseQuery(account: account)
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: AnyObject?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        guard status == errSecSuccess else { return nil }
        return result as? Data
    }

    static func emails() -> [String] {
        var query = baseQuery(account: nil)
        query[kSecMatchLimit as String] = kSecMatchLimitAll
        query[kSecReturnAttributes as String] = true
        query[kSecReturnData as String] = false
        var result: AnyObject?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        guard status == errSecSuccess, let items = result as? [[String: Any]] else {
            return []
        }
        return items.compactMap { $0[kSecAttrAccount as String] as? String }
    }

    static func delete(email: String) {
        SecItemDelete(baseQuery(account: email) as CFDictionary)
    }

    private static func baseQuery(account: String?) -> [String: Any] {
        var query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
        ]
        if let account {
            query[kSecAttrAccount as String] = account
        }
        return query
    }

    private static let service = "app.z8l.google-oauth"
}

private enum FileStore {
    static func replaceAll(with session: GoogleAccountSession) throws {
        try saveMap([session.email: session])
    }

    static func upsert(session: GoogleAccountSession) throws {
        var map = loadMap()
        map[session.email] = session
        try saveMap(map)
    }

    static func delete(email: String) {
        var map = loadMap()
        guard map.removeValue(forKey: email) != nil else { return }
        try? saveMap(map)
    }

    static func loadMap() -> [String: GoogleAccountSession] {
        guard let data = try? Data(contentsOf: fileURL) else { return [:] }
        return (try? JSONDecoder().decode([String: GoogleAccountSession].self, from: data)) ?? [:]
    }

    private static func saveMap(_ map: [String: GoogleAccountSession]) throws {
        try FileManager.default.createDirectory(at: directoryURL, withIntermediateDirectories: true)
        let data = try JSONEncoder().encode(map)
        try data.write(to: fileURL, options: .atomic)
        try FileManager.default.setAttributes(
            [.posixPermissions: 0o600],
            ofItemAtPath: fileURL.path
        )
    }

    private static var directoryURL: URL {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("z8l", isDirectory: true)
    }

    private static var fileURL: URL {
        directoryURL.appendingPathComponent("google-oauth.json")
    }
}
