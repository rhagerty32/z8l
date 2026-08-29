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

    static func validAccessToken(for email: String) async throws -> String {
        guard var session = TokenStore.load(email: email) else {
            throw GoogleAuthError.missingProfile
        }
        if session.expiry.timeIntervalSinceNow > 120 {
            return session.accessToken
        }
        guard let clientID = clientID() else { throw GoogleAuthError.notConfigured }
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
        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
            throw GoogleAuthError.tokenRefreshFailed
        }
        struct Payload: Decodable {
            var access_token: String
            var expires_in: Int
        }
        let payload = try JSONDecoder().decode(Payload.self, from: data)
        session.accessToken = payload.access_token
        session.expiry = Date().addingTimeInterval(TimeInterval(payload.expires_in))
        try TokenStore.save(session)
        return session.accessToken
    }
}
