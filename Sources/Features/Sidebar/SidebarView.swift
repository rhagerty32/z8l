import SwiftUI

private enum SidebarSelection: Hashable {
    case unread
    case mailbox(Mailbox)
    case tab(InboxTab)
}

struct SidebarView: View {
    @Environment(AppState.self) private var appState
    @Environment(AppPreferences.self) private var preferences

    var body: some View {
        List(selection: sidebarSelection) {
            Section {
                unreadRow()
                    .tag(SidebarSelection.unread)
                ForEach(InboxTab.categories) { tab in
                    tabRow(tab)
                        .tag(SidebarSelection.tab(tab))
                }
            }
            Section {
                ForEach(Mailbox.sidebarFolders(includeSent: preferences.legacySentMailbox)) { box in
                    mailboxRow(box)
                        .tag(SidebarSelection.mailbox(box))
                }
            }
        }
        .listStyle(.sidebar)
        .navigationTitle("z8l")
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .safeAreaInset(edge: .bottom, spacing: 0) {
            VStack(alignment: .leading, spacing: 0) {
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
                    .padding(.top, 8)
                    .padding(.bottom, appState.currentAccount == nil ? 8 : 4)
                }
                if let account = appState.currentAccount {
                    accountFooter(account)
                }
            }
        }
    }

    private var sidebarSelection: Binding<SidebarSelection?> {
        Binding(
            get: {
                if appState.showingUnread {
                    return .unread
                }
                if let tab = appState.inboxTab {
                    return .tab(tab)
                }
                return .mailbox(appState.mailbox)
            },
            set: { newValue in
                switch newValue {
                case .unread:
                    appState.selectUnread()
                case .mailbox(let box):
                    appState.selectMailbox(box)
                case .tab(let tab):
                    appState.selectInboxTab(tab)
                case nil:
                    break
                }
            }
        )
    }

    private func unreadRow() -> some View {
        HStack {
            Label("Unread", systemImage: "envelope.badge")
            Spacer(minLength: 0)
            unreadBadge(appState.inboxUnreadCount)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
    }

    private func mailboxRow(_ box: Mailbox) -> some View {
        HStack {
            Label(box.title, systemImage: box.symbol)
            Spacer(minLength: 0)
            unreadBadge(appState.unreadCount(for: box))
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
    }

    private func tabRow(_ tab: InboxTab) -> some View {
        HStack {
            Label(tab.title, systemImage: tab.symbol)
            Spacer(minLength: 0)
            unreadBadge(appState.unreadCount(for: tab))
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
    }

    private func accountFooter(_ account: Account) -> some View {
        HStack(spacing: 8) {
            PersonAvatar(person: appState.store.person(for: account.email), size: 22)
            VStack(alignment: .leading, spacing: 1) {
                Text(account.displayName)
                    .font(.caption.weight(.medium))
                    .lineLimit(1)
                Text(account.email)
                    .font(.caption2)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
        .contextMenu {
            Button("Resync") {
                Task { await appState.resyncAccount(account.id) }
            }
            .disabled(appState.isSyncing)
            Divider()
            Button("Sign Out", role: .destructive) {
                appState.removeAccount(account.id)
            }
        }
    }

    @ViewBuilder
    private func unreadBadge(_ count: Int) -> some View {
        if count > 0 {
            Text("\(count)")
                .foregroundStyle(.secondary)
                .monospacedDigit()
        }
    }
}
