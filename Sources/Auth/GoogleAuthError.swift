import Foundation

enum GoogleAuthError: LocalizedError {
    case notConfigured
    case missingProfile
    case missingRefreshToken
    case tokenRefreshFailed
    case canceled
    case timedOut
    case oauthFailed(String)
    case invalidCallback
    case tokenExchangeFailed(String)
    case browserOpenFailed

    var errorDescription: String? {
        switch self {
        case .notConfigured:
            return "Add your iOS OAuth client ID in Config/Google.xcconfig and rebuild."
        case .missingProfile:
            return "Google did not return an email for this account."
        case .missingRefreshToken:
            return "Google did not return a refresh token. Sign in again and click Allow on the consent screen."
        case .tokenRefreshFailed:
            return "Could not refresh the Google access token. Try signing in again."
        case .canceled:
            return "Sign-in was canceled."
        case .timedOut:
            return "Sign-in timed out. Finish Google’s prompt in your browser, then choose Open z8l when asked."
        case .oauthFailed(let message):
            return message
        case .invalidCallback:
            return "Google returned an invalid sign-in response."
        case .tokenExchangeFailed(let message):
            return "Google token exchange failed: \(message)"
        case .browserOpenFailed:
            return "Could not open your default browser to sign in with Google."
        }
    }
}
