import Foundation

struct GmailProfile: Decodable {
    var emailAddress: String?
    var historyId: String?
}

struct GmailThreadList: Decodable {
    var threads: [GmailThreadRef]?
    var nextPageToken: String?
}

struct GmailThreadPage: Sendable {
    var ids: [String]
    var nextPageToken: String?
}

struct GmailThreadRef: Decodable {
    var id: String
}

struct GmailThread: Decodable {
    var id: String
    var messages: [GmailMessage]?
}

struct GmailMessage: Decodable {
    var id: String
    var threadId: String?
    var labelIds: [String]?
    var snippet: String?
    var internalDate: String?
    var payload: GmailPayload?
}

enum GmailThreadDetail: String, Sendable {
    case metadata
    case full

    var parallelism: Int {
        switch self {
        case .metadata: return 10
        case .full: return 5
        }
    }
}

struct GmailPayload: Decodable, Sendable {
    var mimeType: String?
    var filename: String?
    var headers: [GmailHeader]?
    var body: GmailBody?
    var parts: [GmailPayload]?
}

struct GmailHeader: Decodable, Sendable {
    var name: String
    var value: String
}

struct GmailBody: Decodable, Sendable {
    var size: Int?
    var data: String?
    var attachmentId: String?
}

struct GoogleAPIErrorEnvelope: Decodable {
    struct Inner: Decodable {
        var message: String?
        var status: String?
    }

    var error: Inner?
}

enum GmailAPIError: LocalizedError {
    case http(Int, String)
    case invalidURL

    var errorDescription: String? {
        switch self {
        case .http(let code, let message):
            return "Gmail API error (\(code)): \(message)"
        case .invalidURL:
            return "Could not build a Gmail API request."
        }
    }

    var isNotFound: Bool {
        if case .http(404, _) = self { return true }
        return false
    }

    var isUnauthorized: Bool {
        if case .http(401, _) = self { return true }
        return false
    }
}

struct GmailHistoryList: Decodable {
    var history: [GmailHistoryRecord]?
    var nextPageToken: String?
    var historyId: String?
}

struct GmailHistoryRecord: Decodable {
    var id: String?
    var messages: [GmailHistoryMessageRef]?
    var messagesAdded: [GmailHistoryMessageWrapper]?
    var messagesDeleted: [GmailHistoryMessageWrapper]?
    var labelsAdded: [GmailHistoryLabelChange]?
    var labelsRemoved: [GmailHistoryLabelChange]?

    var threadIDs: [String] {
        var ids: [String] = []
        func take(_ ref: GmailHistoryMessageRef?) {
            if let id = ref?.threadId, !id.isEmpty { ids.append(id) }
        }
        for message in messages ?? [] { take(message) }
        for wrapper in messagesAdded ?? [] { take(wrapper.message) }
        for wrapper in messagesDeleted ?? [] { take(wrapper.message) }
        for change in labelsAdded ?? [] { take(change.message) }
        for change in labelsRemoved ?? [] { take(change.message) }
        return ids
    }
}

struct GmailHistoryMessageWrapper: Decodable {
    var message: GmailHistoryMessageRef?
}

struct GmailHistoryLabelChange: Decodable {
    var message: GmailHistoryMessageRef?
    var labelIds: [String]?
}

struct GmailHistoryMessageRef: Decodable {
    var id: String?
    var threadId: String?
    var labelIds: [String]?
}

struct GmailSentMessage: Decodable {
    var id: String
    var threadId: String?
}

struct GmailLabelColor: Codable, Hashable, Sendable {
    var textColor: String
    var backgroundColor: String

    /// Gmail only accepts this fixed palette.
    static let palette: [GmailLabelColor] = [
        .pair("#000000", "#ffffff"),
        .pair("#434343", "#ffffff"),
        .pair("#666666", "#ffffff"),
        .pair("#999999", "#ffffff"),
        .pair("#cccccc", "#000000"),
        .pair("#efefef", "#000000"),
        .pair("#fb4c2f", "#ffffff"),
        .pair("#ffad47", "#000000"),
        .pair("#fad165", "#000000"),
        .pair("#16a766", "#ffffff"),
        .pair("#43d692", "#000000"),
        .pair("#4a86e8", "#ffffff"),
        .pair("#a479e2", "#ffffff"),
        .pair("#f691b2", "#000000"),
        .pair("#cc3a21", "#ffffff"),
        .pair("#eaa041", "#000000"),
        .pair("#f2c960", "#000000"),
        .pair("#149e5e", "#ffffff"),
        .pair("#3c78d8", "#ffffff"),
        .pair("#8e63ce", "#ffffff"),
        .pair("#e07798", "#ffffff"),
        .pair("#ac2b16", "#ffffff"),
        .pair("#0b804b", "#ffffff"),
        .pair("#285bac", "#ffffff"),
        .pair("#653e9b", "#ffffff"),
        .pair("#b65775", "#ffffff"),
        .pair("#822111", "#ffffff"),
        .pair("#076239", "#ffffff"),
        .pair("#1c4587", "#ffffff"),
        .pair("#41236d", "#ffffff"),
        .pair("#83334c", "#ffffff"),
        .pair("#464646", "#ffffff"),
    ]

    private static func pair(_ background: String, _ text: String) -> GmailLabelColor {
        GmailLabelColor(textColor: text, backgroundColor: background)
    }
}

struct GmailLabel: Decodable, Hashable, Sendable, Identifiable {
    var id: String
    var name: String
    var type: String?
    var color: GmailLabelColor?

    var isUserLabel: Bool {
        (type ?? "user") == "user"
    }

    init(id: String, name: String, type: String? = "user", color: GmailLabelColor? = nil) {
        self.id = id
        self.name = name
        self.type = type
        self.color = color
    }

    static func userLabelIDs(in labels: Set<String>) -> [String] {
        labels.filter { $0.hasPrefix("Label_") || $0.hasPrefix("local-") }.sorted()
    }
}

enum GmailLabelError: LocalizedError {
    case notSignedIn
    case emptyName
    case duplicate(String)

    var errorDescription: String? {
        switch self {
        case .notSignedIn:
            "Sign in with Gmail to manage labels."
        case .emptyName:
            "Give the label a name."
        case .duplicate(let name):
            "“\(name)” already exists."
        }
    }
}

struct GmailLabelList: Decodable {
    var labels: [GmailLabel]?
}

struct GmailAPIClient: Sendable {
    var accessToken: String

    func profile() async throws -> GmailProfile {
        try await get(path: "users/me/profile")
    }

    func messageMetadata(id: String) async throws -> GmailMessage {
        try await get(
            path: "users/me/messages/\(pathEscape(id))",
            items: [
                URLQueryItem(name: "format", value: "metadata"),
                URLQueryItem(name: "metadataHeaders", value: "From"),
                URLQueryItem(name: "metadataHeaders", value: "Subject"),
            ]
        )
    }

    func listLabels() async throws -> [GmailLabel] {
        let page: GmailLabelList = try await get(path: "users/me/labels")
        return page.labels ?? []
    }

    func createLabel(name: String, color: GmailLabelColor? = nil) async throws -> GmailLabel {
        struct Body: Encodable {
            var name: String
            var labelListVisibility = "labelShow"
            var messageListVisibility = "show"
            var color: GmailLabelColor?
        }
        return try await post(path: "users/me/labels", body: Body(name: name, color: color))
    }

    func updateLabel(id: String, name: String, color: GmailLabelColor?) async throws -> GmailLabel {
        struct Body: Encodable {
            var name: String
            var color: GmailLabelColor?
        }
        return try await patch(
            path: "users/me/labels/\(pathEscape(id))",
            body: Body(name: name, color: color)
        )
    }

    func deleteLabel(id: String) async throws {
        try await delete(path: "users/me/labels/\(pathEscape(id))")
    }

    func threadIDs(label: String, maxResults: Int) async throws -> [String] {
        try await threadPage(labelIds: [label], maxResults: maxResults).ids
    }

    func threadPage(
        query: String? = nil,
        labelIds: [String] = [],
        maxResults: Int = 50,
        pageToken: String? = nil
    ) async throws -> GmailThreadPage {
        var items = [URLQueryItem(name: "maxResults", value: "\(min(100, max(1, maxResults)))")]
        if let query {
            let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmed.isEmpty {
                items.append(URLQueryItem(name: "q", value: trimmed))
            }
        }
        for label in labelIds {
            items.append(URLQueryItem(name: "labelIds", value: label))
        }
        if let pageToken, !pageToken.isEmpty {
            items.append(URLQueryItem(name: "pageToken", value: pageToken))
        }
        let page: GmailThreadList = try await get(path: "users/me/threads", items: items)
        return GmailThreadPage(
            ids: page.threads?.map(\.id) ?? [],
            nextPageToken: page.nextPageToken
        )
    }

    func thread(id: String, detail: GmailThreadDetail = .full) async throws -> GmailThread {
        switch detail {
        case .full:
            return try await get(path: "users/me/threads/\(id)", query: ["format": "full"])
        case .metadata:
            return try await get(
                path: "users/me/threads/\(id)",
                items: [
                    URLQueryItem(name: "format", value: "metadata"),
                    URLQueryItem(name: "metadataHeaders", value: "From"),
                    URLQueryItem(name: "metadataHeaders", value: "To"),
                    URLQueryItem(name: "metadataHeaders", value: "Cc"),
                    URLQueryItem(name: "metadataHeaders", value: "Subject"),
                    URLQueryItem(name: "metadataHeaders", value: "Date"),
                    URLQueryItem(name: "metadataHeaders", value: "Message-ID"),
                    URLQueryItem(name: "metadataHeaders", value: "References"),
                    URLQueryItem(name: "metadataHeaders", value: "In-Reply-To"),
                ]
            )
        }
    }

    func attachmentData(messageID: String, attachmentID: String) async throws -> Data {
        struct Payload: Decodable {
            var size: Int?
            var data: String?
        }
        let payload: Payload = try await get(
            path: "users/me/messages/\(pathEscape(messageID))/attachments/\(pathEscape(attachmentID))"
        )
        guard let raw = payload.data, let data = Data.decodeBase64URL(raw), !data.isEmpty else {
            throw GmailAPIError.http(0, "Empty attachment payload")
        }
        return data
    }

    private func pathEscape(_ value: String) -> String {
        var allowed = CharacterSet.urlPathAllowed
        allowed.remove(charactersIn: "/")
        return value.addingPercentEncoding(withAllowedCharacters: allowed) ?? value
    }

    func threadIfExists(id: String, detail: GmailThreadDetail = .full) async throws -> GmailThread? {
        do {
            return try await thread(id: id, detail: detail)
        } catch let error as GmailAPIError where error.isNotFound {
            return nil
        }
    }

    func history(startHistoryId: String) async throws -> (records: [GmailHistoryRecord], historyId: String) {
        var records: [GmailHistoryRecord] = []
        var pageToken: String?
        var latest = startHistoryId
        while true {
            var items = [
                URLQueryItem(name: "startHistoryId", value: startHistoryId),
                URLQueryItem(name: "maxResults", value: "500"),
                URLQueryItem(name: "historyTypes", value: "messageAdded"),
                URLQueryItem(name: "historyTypes", value: "messageDeleted"),
                URLQueryItem(name: "historyTypes", value: "labelAdded"),
                URLQueryItem(name: "historyTypes", value: "labelRemoved"),
            ]
            if let pageToken, !pageToken.isEmpty {
                items.append(URLQueryItem(name: "pageToken", value: pageToken))
            }
            let page: GmailHistoryList = try await get(path: "users/me/history", items: items)
            records.append(contentsOf: page.history ?? [])
            if let historyId = page.historyId, !historyId.isEmpty {
                latest = historyId
            }
            pageToken = page.nextPageToken
            if pageToken == nil { break }
        }
        return (records, latest)
    }

    func modifyThread(id: String, addLabelIds: [String] = [], removeLabelIds: [String] = []) async throws {
        struct Body: Encodable {
            var addLabelIds: [String]?
            var removeLabelIds: [String]?
        }
        let body = Body(
            addLabelIds: addLabelIds.isEmpty ? nil : addLabelIds,
            removeLabelIds: removeLabelIds.isEmpty ? nil : removeLabelIds
        )
        try await post(path: "users/me/threads/\(id)/modify", body: body)
    }

    func trashThread(id: String) async throws {
        struct Empty: Encodable {}
        try await post(path: "users/me/threads/\(pathEscape(id))/trash", body: Empty())
    }

    func trashMessage(id: String) async throws {
        struct Empty: Encodable {}
        try await post(path: "users/me/messages/\(pathEscape(id))/trash", body: Empty())
    }

    func deleteThread(id: String) async throws {
        guard let url = URL(string: "https://gmail.googleapis.com/gmail/v1/users/me/threads/\(pathEscape(id))") else {
            throw GmailAPIError.invalidURL
        }
        var request = URLRequest(url: url)
        request.httpMethod = "DELETE"
        request.setValue("Bearer \(accessToken)", forHTTPHeaderField: "Authorization")
        request.setValue("z8l/0.1", forHTTPHeaderField: "User-Agent")
        _ = try await send(request)
    }

    func sendMessage(rfc822: Data, threadId: String?) async throws -> GmailSentMessage {
        struct Body: Encodable {
            var raw: String
            var threadId: String?

            func encode(to encoder: Encoder) throws {
                var container = encoder.container(keyedBy: CodingKeys.self)
                try container.encode(raw, forKey: .raw)
                if let threadId, !threadId.isEmpty {
                    try container.encode(threadId, forKey: .threadId)
                }
            }

            enum CodingKeys: String, CodingKey {
                case raw
                case threadId
            }
        }
        return try await post(
            path: "users/me/messages/send",
            body: Body(raw: rfc822.base64URLEncoded(), threadId: threadId)
        )
    }

    private func get<T: Decodable>(path: String, query: [String: String] = [:]) async throws -> T {
        try await get(
            path: path,
            items: query.map { URLQueryItem(name: $0.key, value: $0.value) }
        )
    }

    private func get<T: Decodable>(path: String, items: [URLQueryItem]) async throws -> T {
        var components = URLComponents(string: "https://gmail.googleapis.com/gmail/v1/\(path)")
        if !items.isEmpty {
            components?.queryItems = items
        }
        guard let url = components?.url else { throw GmailAPIError.invalidURL }
        var request = URLRequest(url: url)
        request.setValue("Bearer \(accessToken)", forHTTPHeaderField: "Authorization")
        request.setValue("z8l/0.1", forHTTPHeaderField: "User-Agent")
        let data = try await send(request)
        return try JSONDecoder().decode(T.self, from: data)
    }

    private func post<Body: Encodable>(path: String, body: Body) async throws {
        _ = try await postRaw(path: path, body: body)
    }

    private func post<Body: Encodable, T: Decodable>(path: String, body: Body) async throws -> T {
        let data = try await postRaw(path: path, body: body)
        return try JSONDecoder().decode(T.self, from: data)
    }

    private func postRaw<Body: Encodable>(path: String, body: Body) async throws -> Data {
        guard let url = URL(string: "https://gmail.googleapis.com/gmail/v1/\(path)") else {
            throw GmailAPIError.invalidURL
        }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("Bearer \(accessToken)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("z8l/0.1", forHTTPHeaderField: "User-Agent")
        request.httpBody = try JSONEncoder().encode(body)
        return try await send(request)
    }

    private func patch<Body: Encodable, T: Decodable>(path: String, body: Body) async throws -> T {
        guard let url = URL(string: "https://gmail.googleapis.com/gmail/v1/\(path)") else {
            throw GmailAPIError.invalidURL
        }
        var request = URLRequest(url: url)
        request.httpMethod = "PATCH"
        request.setValue("Bearer \(accessToken)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("z8l/0.1", forHTTPHeaderField: "User-Agent")
        request.httpBody = try JSONEncoder().encode(body)
        let data = try await send(request)
        return try JSONDecoder().decode(T.self, from: data)
    }

    private func delete(path: String) async throws {
        guard let url = URL(string: "https://gmail.googleapis.com/gmail/v1/\(path)") else {
            throw GmailAPIError.invalidURL
        }
        var request = URLRequest(url: url)
        request.httpMethod = "DELETE"
        request.setValue("Bearer \(accessToken)", forHTTPHeaderField: "Authorization")
        request.setValue("z8l/0.1", forHTTPHeaderField: "User-Agent")
        _ = try await send(request)
    }

    private func send(_ request: URLRequest) async throws -> Data {
        var attempt = 0
        while true {
            let (data, response) = try await URLSession.shared.data(for: request)
            let code = (response as? HTTPURLResponse)?.statusCode ?? 0
            if (200..<300).contains(code) {
                return data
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
