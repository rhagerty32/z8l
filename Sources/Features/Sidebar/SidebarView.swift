import SwiftUI

private enum SidebarSelection: Hashable {
    case mailbox(Mailbox)
    case tab(accountID: Account.ID, tab: InboxTab)
}

struct SidebarView: View {
    @Environment(AppState.self) private var appState

    var body: some View {
        List(selection: sidebarSelection) {
            Section("Mailboxes") {
                ForEach(Mailbox.folders) { box in
                    mailboxRow(box)
                        .tag(SidebarSelection.mailbox(box))
                }
            }
            Section("Accounts") {
                ForEach(appState.store.accounts) { account in
                    accountHeader(account)
                    if appState.isAccountExpanded(account.id) {
                        ForEach(InboxTab.allCases) { tab in
                            tabRow(account: account, tab: tab)
                                .tag(SidebarSelection.tab(accountID: account.id, tab: tab))
                        }
                    }
                }
                Button {
                    Task { await appState.addGoogleAccount() }
                } label: {
                    Label("Add account", systemImage: "plus")
                }
                .buttonStyle(SidebarFillButtonStyle())
                .disabled(appState.isSigningIn)
            }
        }
        .listStyle(.sidebar)
        .navigationTitle("z8l")
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if appState.isSyncing {
                VStack(alignment: .leading, spacing: 4) {
                    ProgressView(value: min(max(appState.syncFraction, 0.02), 1))
                        .progressViewStyle(.linear)
                    if !appState.syncLabel.isEmpty {
                        Text(appState.syncLabel)
                            .font(.caption2)
                            .foregroundStyle(.tertiary)
                            .lineLimit(1)
                    }
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
            }
        }
    }

    private var sidebarSelection: Binding<SidebarSelection?> {
        Binding(
            get: {
                if let tab = appState.inboxTab, let accountID = appState.selectedAccountID {
                    return .tab(accountID: accountID, tab: tab)
                }
                return .mailbox(appState.mailbox)
            },
            set: { newValue in
                switch newValue {
                case .mailbox(let box):
                    appState.selectMailbox(box)
                case .tab(let accountID, let tab):
                    appState.selectInboxTab(tab, accountID: accountID)
                case nil:
                    break
                }
            }
        )
    }

    private func mailboxRow(_ box: Mailbox) -> some View {
        HStack {
            Label(box.title, systemImage: box.symbol)
            Spacer(minLength: 0)
            unreadBadge(appState.store.unreadCount(in: box))
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
    }

    private func accountHeader(_ account: Account) -> some View {
        HStack(spacing: 6) {
            Button {
                appState.toggleAccountExpanded(account.id)
            } label: {
                Image(systemName: appState.isAccountExpanded(account.id) ? "chevron.down" : "chevron.right")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.secondary)
                    .frame(width: 16, height: 22)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)

            Button {
                appState.selectAccount(account.id)
            } label: {
                HStack(spacing: 8) {
                    PersonAvatar(person: appState.store.person(for: account.email), size: 22)
                    Text(account.email)
                        .lineLimit(1)
                    Spacer(minLength: 0)
                    unreadBadge(appState.store.unreadCount(forAccount: account.id))
                }
            }
            .buttonStyle(SidebarFillButtonStyle())
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
        .listRowBackground(accountRowBackground(account.id))
        .contextMenu {
            Button("Resync") {
                Task { await appState.resyncAccount(account.id) }
            }
            .disabled(appState.isSyncing)
            Divider()
            Button("Remove account", role: .destructive) {
                appState.removeAccount(account.id)
            }
        }
    }

    private func tabRow(account: Account, tab: InboxTab) -> some View {
        HStack {
            Label(tab.title, systemImage: tab.symbol)
            Spacer(minLength: 0)
            unreadBadge(appState.store.unreadCount(in: tab.mailbox, accountID: account.id, tab: tab))
        }
        .padding(.leading, 16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
        .id("\(account.id)-\(tab.id)")
    }

    @ViewBuilder
    private func unreadBadge(_ count: Int) -> some View {
        if count > 0 {
            Text("\(count)")
                .foregroundStyle(.secondary)
                .monospacedDigit()
        }
    }

    private func accountRowBackground(_ id: Account.ID) -> Color {
        appState.selectedAccountID == id && appState.inboxTab != nil
            ? Color.accentColor.opacity(0.08)
            : Color.clear
    }
}

private struct SidebarFillButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
            .opacity(configuration.isPressed ? 0.7 : 1)
    }
}
