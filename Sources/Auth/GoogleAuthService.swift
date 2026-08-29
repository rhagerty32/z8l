import AppKit
import Foundation

@MainActor
final class GoogleAuthService {
    static let gmailScopes = [
        "openid",
        "email",
        "profile",
        "https://www.googleapis.com/auth/gmail.modify",
        "https://www.googleapis.com/auth/contacts.readonly",
        "https://www.googleapis.com/auth/contacts.other.readonly",
    ]

    static var clientID: String? { GoogleTokenRefresh.clientID() }

    static var reversedClientID: String? {
        if let value = Bundle.main.object(forInfoDictionaryKey: "GoogleReversedClientID") as? String {
            let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmed.isEmpty,
               !trimmed.contains("REPLACE"),
               !trimmed.contains("YOUR_CLIENT_ID"),
               !trimmed.contains("$(")
            {
                return trimmed
            }
        }
        guard let clientID, clientID.hasSuffix(".apps.googleusercontent.com") else { return nil }
        let prefix = String(clientID.dropLast(".apps.googleusercontent.com".count))
        return "com.googleusercontent.apps.\(prefix)"
    }

    static var isConfigured: Bool { clientID != nil && reversedClientID != nil }

    nonisolated static func handleOpenURL(_ url: URL) {
        Task { @MainActor in
            _ = GoogleOAuthCallbackBroker.shared.complete(with: url)
        }
    }

    nonisolated static func cancelPendingSignIn() {
        Task { @MainActor in
            GoogleOAuthCallbackBroker.shared.fail(GoogleAuthError.canceled)
        }
    }

    func signIn() async throws -> GoogleAccountSession {
        guard let clientID = Self.clientID, let reversed = Self.reversedClientID else {
            throw GoogleAuthError.notConfigured
        }
        let redirectURI = "\(reversed):/oauth2redirect"
        let pkce = PKCE.make()
        let state = PKCE.randomURLSafe()
        let authURL = try Self.authorizationURL(
            clientID: clientID,
            redirectURI: redirectURI,
            state: state,
            challenge: pkce.challenge
        )
        print("[z8l] Opening Google OAuth in your default browser:\n\(authURL.absoluteString)")
        let callback = try await GoogleOAuthCallbackBroker.shared.wait(
            scheme: reversed,
            state: state,
            timeout: .seconds(300)
        ) {
            do {
                let config = NSWorkspace.OpenConfiguration()
                config.activates = true
                try await NSWorkspace.shared.open(authURL, configuration: config)
            } catch {
                throw GoogleAuthError.browserOpenFailed
            }
        }
        NSApp.activate()
        let code = try Self.authorizationCode(from: callback, expectedState: state)
        let tokens = try await Self.exchangeCode(
            code: code,
            clientID: clientID,
            redirectURI: redirectURI,
            verifier: pkce.verifier
        )
        let profile = try await Self.loadProfile(accessToken: tokens.access_token, idToken: tokens.id_token)
        guard let refresh = tokens.refresh_token, !refresh.isEmpty else {
            throw GoogleAuthError.missingRefreshToken
        }
        let session = GoogleAccountSession(
            email: profile.email,
            name: profile.name,
            pictureURL: profile.picture,
            accessToken: tokens.access_token,
            refreshToken: refresh,
            expiry: Date().addingTimeInterval(TimeInterval(tokens.expires_in)),
            scopes: (tokens.scope ?? Self.gmailScopes.joined(separator: " "))
                .split(separator: " ")
                .map(String.init)
        )
        try TokenStore.save(session)
        return session
    }

    func restoreSession() -> GoogleAccountSession? {
        let sessions = TokenStore.loadAll().sorted { $0.email < $1.email }
        guard let keep = sessions.first else { return nil }
        if sessions.count > 1 {
            try? TokenStore.save(keep)
        }
        return keep
    }

    func signOut(email: String) {
        TokenStore.delete(email: email)
    }

    func validAccessToken(for email: String, forceRefresh: Bool = false) async throws -> String {
        try await GoogleTokenRefresh.validAccessToken(for: email, forceRefresh: forceRefresh)
    }

    private static func authorizationURL(
        clientID: String,
        redirectURI: String,
        state: String,
        challenge: String
    ) throws -> URL {
        var components = URLComponents()
        components.scheme = "https"
        components.host = "accounts.google.com"
        components.path = "/o/oauth2/v2/auth"
        components.queryItems = [
            URLQueryItem(name: "client_id", value: clientID),
            URLQueryItem(name: "redirect_uri", value: redirectURI),
            URLQueryItem(name: "response_type", value: "code"),
            URLQueryItem(name: "scope", value: gmailScopes.joined(separator: " ")),
            URLQueryItem(name: "state", value: state),
            URLQueryItem(name: "code_challenge", value: challenge),
            URLQueryItem(name: "code_challenge_method", value: "S256"),
            URLQueryItem(name: "access_type", value: "offline"),
            URLQueryItem(name: "prompt", value: "consent select_account"),
            URLQueryItem(name: "include_granted_scopes", value: "true"),
        ]
        guard let url = components.url else { throw GoogleAuthError.notConfigured }
        return url
    }

    private static func authorizationCode(from url: URL, expectedState: String) throws -> String {
        let items = queryItems(from: url)
        let value: (String) -> String? = { name in
            items.first(where: { $0.name == name })?.value
        }
        if let error = value("error") {
            if error == "access_denied" {
                throw GoogleAuthError.canceled
            }
            throw GoogleAuthError.oauthFailed(value("error_description") ?? error)
        }
        guard value("state") == expectedState else {
            throw GoogleAuthError.invalidCallback
        }
        guard let code = value("code"), !code.isEmpty else {
            throw GoogleAuthError.invalidCallback
        }
        return code
    }

    private static func queryItems(from url: URL) -> [URLQueryItem] {
        var items: [URLQueryItem] = []
        if let components = URLComponents(url: url, resolvingAgainstBaseURL: false) {
            items.append(contentsOf: components.queryItems ?? [])
            if let fragment = components.fragment,
               let fragmentComponents = URLComponents(string: "?\(fragment)")
            {
                items.append(contentsOf: fragmentComponents.queryItems ?? [])
            }
        }
        return items
    }

    private static func exchangeCode(
        code: String,
        clientID: String,
        redirectURI: String,
        verifier: String
    ) async throws -> TokenResponse {
        guard let url = URL(string: "https://oauth2.googleapis.com/token") else {
            throw GoogleAuthError.tokenExchangeFailed("bad token URL")
        }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        request.httpBody = FormURLEncoder.encode([
            "client_id": clientID,
            "code": code,
            "code_verifier": verifier,
            "grant_type": "authorization_code",
            "redirect_uri": redirectURI,
        ])
        let (data, response) = try await URLSession.shared.data(for: request)
        if let http = response as? HTTPURLResponse, !(200..<300).contains(http.statusCode) {
            let message = String(data: data, encoding: .utf8) ?? "HTTP \(http.statusCode)"
            throw GoogleAuthError.tokenExchangeFailed(message)
        }
        return try JSONDecoder().decode(TokenResponse.self, from: data)
    }

    private static func loadProfile(accessToken: String, idToken: String?) async throws -> (email: String, name: String, picture: String?) {
        if let profile = try? await fetchUserInfo(accessToken: accessToken) {
            return profile
        }
        if let idToken, let parsed = emailFromIDToken(idToken) {
            return (parsed.email, parsed.name ?? parsed.email, nil)
        }
        throw GoogleAuthError.missingProfile
    }

    private static func fetchUserInfo(accessToken: String) async throws -> (email: String, name: String, picture: String?) {
        guard let url = URL(string: "https://openidconnect.googleapis.com/v1/userinfo") else {
            throw GoogleAuthError.missingProfile
        }
        var request = URLRequest(url: url)
        request.setValue("Bearer \(accessToken)", forHTTPHeaderField: "Authorization")
        let (data, response) = try await URLSession.shared.data(for: request)
        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
            throw GoogleAuthError.missingProfile
        }
        let payload = try JSONDecoder().decode(UserInfoResponse.self, from: data)
        guard let email = payload.email, !email.isEmpty else {
            throw GoogleAuthError.missingProfile
        }
        return (email, payload.name ?? email, payload.picture)
    }

    private static func emailFromIDToken(_ jwt: String) -> (email: String, name: String?)? {
        let parts = jwt.split(separator: ".")
        guard parts.count >= 2, let data = Data.decodeBase64URL(String(parts[1])) else { return nil }
        struct Payload: Decodable {
            var email: String?
            var name: String?
        }
        guard let payload = try? JSONDecoder().decode(Payload.self, from: data),
              let email = payload.email
        else { return nil }
        return (email, payload.name)
    }
}

@MainActor
final class GoogleOAuthCallbackBroker {
    static let shared = GoogleOAuthCallbackBroker()

    private struct Pending {
        var state: String
        var scheme: String
        var continuation: CheckedContinuation<URL, Error>
    }

    private var pending: Pending?

    func wait(
        scheme: String,
        state: String,
        timeout: Duration,
        start: @escaping () async throws -> Void
    ) async throws -> URL {
        try await withCheckedThrowingContinuation { continuation in
            Task { @MainActor in
                fail(GoogleAuthError.canceled)
                pending = Pending(state: state, scheme: scheme, continuation: continuation)
                do {
                    try await start()
                } catch {
                    fail(error)
                    return
                }
                try? await Task.sleep(for: timeout)
                if pending?.state == state {
                    fail(GoogleAuthError.timedOut)
                }
            }
        }
    }

    func complete(with url: URL) -> Bool {
        guard let current = pending else { return false }
        guard let urlScheme = url.scheme,
              urlScheme.caseInsensitiveCompare(current.scheme) == .orderedSame
        else { return false }
        pending = nil
        current.continuation.resume(returning: url)
        return true
    }

    func fail(_ error: Error) {
        guard let current = pending else { return }
        pending = nil
        current.continuation.resume(throwing: error)
    }
}

private struct TokenResponse: Decodable {
    var access_token: String
    var expires_in: Int
    var refresh_token: String?
    var scope: String?
    var id_token: String?
}

private struct UserInfoResponse: Decodable {
    var email: String?
    var name: String?
    var picture: String?
}
