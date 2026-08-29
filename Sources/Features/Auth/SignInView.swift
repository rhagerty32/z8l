import SwiftUI

struct SignInView: View {
    @Environment(AppState.self) private var appState

    var body: some View {
        VStack(spacing: 16) {
            Text("z8l")
                .font(.largeTitle.weight(.semibold))
            Text("Mail that reads like a conversation. Add a Gmail account to start.")
                .font(.body)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
                .frame(maxWidth: 320)
            Button {
                Task { await appState.addGoogleAccount() }
            } label: {
                if appState.isSigningIn {
                    ProgressView()
                        .controlSize(.small)
                        .frame(minWidth: 160)
                } else {
                    Text("Continue with Google")
                }
            }
            .buttonStyle(.borderedProminent)
            .controlSize(.large)
            .disabled(appState.isSigningIn)
            if appState.isSigningIn {
                Text("Finish signing in in your default browser, then choose Open z8l when asked.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: 320)
                Button("Cancel") {
                    appState.cancelGoogleSignIn()
                }
                .buttonStyle(.borderless)
            }
            Button("Use sample data") {
                appState.useSampleData()
            }
            .buttonStyle(.borderless)
            .disabled(appState.isSigningIn)
            if let authError = appState.authError {
                Text(authError)
                    .font(.caption)
                    .foregroundStyle(.red)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: 360)
            } else if !appState.isGoogleConfigured {
                Text("Google OAuth is not configured yet. Add your iOS client ID in Config/Google.xcconfig, then rebuild. Sample data still works.")
                    .font(.caption)
                    .foregroundStyle(.tertiary)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: 360)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}
