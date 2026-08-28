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
                appState.showingAccountPicker = true
            }
            .buttonStyle(.borderless)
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

struct AccountPickerSheet: View {
    @Environment(AppState.self) private var appState
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("Sample mailboxes")
                .font(.title2.weight(.semibold))
            Text("Fixture accounts for UI work. They are not Google logins.")
                .foregroundStyle(.secondary)
            if appState.store.availableAccountsToAdd().isEmpty {
                ContentUnavailableView(
                    "All sample accounts added",
                    systemImage: "person.crop.circle.badge.checkmark"
                )
                .frame(minHeight: 160)
            } else {
                VStack(spacing: 4) {
                    ForEach(appState.store.availableAccountsToAdd()) { account in
                        Button {
                            appState.addAccount(account)
                            dismiss()
                        } label: {
                            HStack(spacing: 12) {
                                PersonAvatar(person: account.asPerson, size: 32)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(account.displayName)
                                    Text(account.email)
                                        .font(.caption)
                                        .foregroundStyle(.secondary)
                                }
                                Spacer()
                            }
                            .padding(8)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
            HStack {
                Spacer()
                Button("Cancel") { dismiss() }
                    .keyboardShortcut(.cancelAction)
            }
        }
        .padding(20)
        .frame(width: 420, height: 360)
    }
}
