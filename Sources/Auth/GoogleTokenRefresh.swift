import Foundation

enum GoogleTokenRefresh {
    static func clientID(in bundle: Bundle = .main) -> String? {
        let keys = ["GoogleClientID", "GIDClientID"]
        for key in keys {
            guard let value = bundle.object(forInfoDictionaryKey: key) as? String else { continue }
            let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
            if trimmed.isEmpty || trimmed.contains("REPLACE_ME") || trimmed.contains("YOUR_CLIENT_ID") {
                continue
            }
            return trimmed
        }
        return nil
    }

    static func validAccessToken(for email: String, forceRefresh: Bool = false) async throws -> String {
        try await TokenRefreshLock.shared.validAccessToken(for: email, forceRefresh: forceRefresh)
    }
}

private actor TokenRefreshLock {
    static let shared = TokenRefreshLock()

    func validAccessToken(for email: String, forceRefresh: Bool) async throws -> String {
        guard var session = TokenStore.load(email: email) else {
            throw GoogleAuthError.missingProfile
        }
        if !forceRefresh, session.expiry.timeIntervalSinceNow > 120 {
            return session.accessToken
        }
        guard let clientID = GoogleTokenRefresh.clientID() else { throw GoogleAuthError.notConfigured }
        guard let url = URL(string: "https://oauth2.googleapis.com/token") else {
            throw GoogleAuthError.tokenRefreshFailed
        }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        request.httpBody = FormURLEncoder.encode([
            "client_id": clientID,
            "refresh_token": session.refreshToken,
            "grant_type": "refresh_token",
        ])
        let (data, response) = try await URLSession.shared.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else {
            let body = String(data: data, encoding: .utf8) ?? ""
            print("[z8l] token refresh failed HTTP \(status): \(body)")
            throw GoogleAuthError.tokenRefreshFailed
        }
        struct Payload: Decodable {
            var access_token: String
            var expires_in: Int
            var refresh_token: String?
        }
        let payload = try JSONDecoder().decode(Payload.self, from: data)
        session.accessToken = payload.access_token
        session.expiry = Date().addingTimeInterval(TimeInterval(payload.expires_in))
        if let refresh = payload.refresh_token, !refresh.isEmpty {
            session.refreshToken = refresh
        }
        try TokenStore.save(session)
        return session.accessToken
    }
}
