import Foundation

struct PeoplePhoto: Decodable, Sendable {
    var url: String?
    var `default`: Bool?
}

struct PeopleEmail: Decodable, Sendable {
    var value: String?
}

struct GooglePersonRecord: Decodable, Sendable {
    var names: [PeopleName]?
    var emailAddresses: [PeopleEmail]?
    var photos: [PeoplePhoto]?

    var emails: [String] {
        (emailAddresses ?? []).compactMap { $0.value?.lowercased() }.filter { $0.contains("@") }
    }

    var photoURL: String? {
        (photos ?? []).first(where: { $0.default != true })?.url
    }
}

struct PeopleName: Decodable, Sendable {
    var displayName: String?
}

struct PeopleListResponse: Decodable, Sendable {
    var connections: [GooglePersonRecord]?
    var otherContacts: [GooglePersonRecord]?
    var nextPageToken: String?
}

struct PeopleUserInfo: Decodable, Sendable {
    var email: String?
    var picture: String?
}

struct PeopleAPIClient: Sendable {
    var accessToken: String

    func userInfo() async throws -> PeopleUserInfo {
        try await get(
            url: "https://openidconnect.googleapis.com/v1/userinfo",
            query: [:]
        )
    }

    func photoURLByEmail() async throws -> [String: String] {
        try await directory().photos
    }

    func directory() async throws -> (photos: [String: String], names: [String: String]) {
        var photos: [String: String] = [:]
        var names: [String: String] = [:]
        for person in try await connections() + otherContacts() {
            let name = person.names?.first?.displayName?
                .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            for email in person.emails {
                if let url = person.photoURL {
                    photos[email] = url
                }
                if !name.isEmpty {
                    names[email] = name
                }
            }
        }
        return (photos, names)
    }

    private func connections() async throws -> [GooglePersonRecord] {
        try await list(
            url: "https://people.googleapis.com/v1/people/me/connections",
            query: ["personFields": "emailAddresses,photos,names", "pageSize": "1000"],
            keyPath: \.connections
        )
    }

    private func otherContacts() async throws -> [GooglePersonRecord] {
        try await list(
            url: "https://people.googleapis.com/v1/otherContacts",
            query: ["readMask": "emailAddresses,photos,names", "pageSize": "1000"],
            keyPath: \.otherContacts
        )
    }

    private func list(
        url: String,
        query: [String: String],
        keyPath: KeyPath<PeopleListResponse, [GooglePersonRecord]?>
    ) async throws -> [GooglePersonRecord] {
        var records: [GooglePersonRecord] = []
        var pageToken: String?
        var pages = 0
        while pages < 4 {
            var next = query
            if let pageToken {
                next["pageToken"] = pageToken
            }
            let page: PeopleListResponse
            do {
                page = try await get(url: url, query: next)
            } catch let error as GmailAPIError {
                if case .http(let code, _) = error, code == 401 || code == 403 {
                    return records
                }
                throw error
            }
            records.append(contentsOf: page[keyPath: keyPath] ?? [])
            pageToken = page.nextPageToken
            pages += 1
            if pageToken == nil { break }
        }
        return records
    }

    private func get<T: Decodable>(url: String, query: [String: String]) async throws -> T {
        var components = URLComponents(string: url)
        if !query.isEmpty {
            components?.queryItems = query.map { URLQueryItem(name: $0.key, value: $0.value) }
        }
        guard let requestURL = components?.url else { throw GmailAPIError.invalidURL }
        var request = URLRequest(url: requestURL)
        request.setValue("Bearer \(accessToken)", forHTTPHeaderField: "Authorization")
        request.setValue("z8l/0.1", forHTTPHeaderField: "User-Agent")
        var attempt = 0
        while true {
            let (data, response) = try await URLSession.shared.data(for: request)
            let code = (response as? HTTPURLResponse)?.statusCode ?? 0
            if (200..<300).contains(code) {
                return try JSONDecoder().decode(T.self, from: data)
            }
            if code == 429 || code == 503, attempt < 4 {
                attempt += 1
                try await Task.sleep(for: .milliseconds(400 * attempt))
                continue
            }
            let message = (try? JSONDecoder().decode(GoogleAPIErrorEnvelope.self, from: data))?.error?.message
                ?? String(data: data, encoding: .utf8)
                ?? "HTTP \(code)"
            throw GmailAPIError.http(code, message)
        }
    }
}
