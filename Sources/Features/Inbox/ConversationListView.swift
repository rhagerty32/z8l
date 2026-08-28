import SwiftUI

struct ConversationListView: View {
    @Environment(AppState.self) private var appState

    var body: some View {
        @Bindable var appState = appState
        let conversations = appState.visibleConversations
        Group {
            if conversations.isEmpty {
                if appState.isSearchingRemote {
                    ProgressView("Searching Gmail…")
                        .controlSize(.regular)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                } else if appState.isSyncing {
                    ProgressView("Loading inbox…")
                        .controlSize(.regular)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                } else {
                    empty
                }
            } else {
                List(selection: $appState.selectedConversationID) {
                    ForEach(conversations) { conversation in
                        ConversationRow(conversation: conversation)
                            .tag(conversation.id)
                            .onAppear {
                                appState.conversationAppeared(conversation.id)
                            }
                    }
                    if appState.isSearchingRemote || appState.isLoadingMore {
                        HStack(spacing: 8) {
                            ProgressView()
                                .controlSize(.small)
                            Text(appState.isSearchingRemote ? "Searching Gmail…" : "Loading older mail…")
                                .foregroundStyle(.secondary)
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 8)
                        .listRowSeparator(.hidden)
                    }
                }
            }
        }
        .navigationTitle(appState.listTitle)
        .searchable(
            text: $appState.searchText,
            isPresented: $appState.searchPresented,
            placement: .toolbar,
            prompt: "Search Gmail"
        )
        .onChange(of: appState.searchText) {
            appState.searchQueryDidChange()
        }
        .onChange(of: appState.selectedConversationID) { _, newValue in
            if let newValue {
                appState.conversationBecameVisible(newValue)
            }
        }
    }

    @ViewBuilder
    private var empty: some View {
        if !appState.searchText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            ContentUnavailableView.search(text: appState.searchText)
        } else {
            ContentUnavailableView(
                "No conversations",
                systemImage: appState.mailbox.symbol,
                description: Text(emptyDescription)
            )
        }
    }

    private var emptyDescription: String {
        if appState.isSyncing {
            return "Syncing mail…"
        }
        if let tab = appState.inboxTab {
            return "Nothing in \(tab.title.lowercased())."
        }
        if appState.mailbox == .inbox {
            return "This mailbox is empty."
        }
        return "Nothing in \(appState.mailbox.title.lowercased())."
    }
}

struct ConversationRow: View {
    @Environment(AppState.self) private var appState
    @Environment(AppPreferences.self) private var preferences
    let conversation: Conversation

    var body: some View {
        let selfEmails = Set(appState.store.accounts.map(\.email))
        let others = conversation.participantEmails
            .filter { !selfEmails.contains($0) }
            .map { appState.store.person(for: $0) }
        let unread = conversation.unread
        let weight: Font.Weight = unread && preferences.unreadBold ? .semibold : .regular
        HStack(alignment: .top, spacing: 8) {
            AvatarStack(people: others, size: 28)
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    if unread && preferences.unreadShowDot {
                        Circle()
                            .fill(preferences.unreadAccent.color)
                            .frame(width: 6, height: 6)
                    }
                    Text(conversation.title(people: appState.store.people, selfEmails: selfEmails))
                        .font(.body.weight(weight))
                        .lineLimit(1)
                    Spacer()
                    Text(Formatters.relativeListTime(conversation.lastMessageAt))
                        .font(.caption)
                        .foregroundStyle(.tertiary)
                }
                Text(appState.store.snippet(for: conversation))
                    .font(.subheadline.weight(weight))
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
        }
        .padding(.vertical, 4)
        .listRowBackground(rowFill)
        .contentShape(Rectangle())
        .contextMenu {
            Button("Mark as Unread") {
                appState.markConversationUnread(conversation.id)
            }
            .disabled(conversation.unread)
            Divider()
            Button(conversation.mailbox == .trash ? "Delete Forever" : "Delete", role: .destructive) {
                appState.deleteConversation(conversation.id)
            }
        }
    }

    private var rowFill: Color {
        if conversation.unread && preferences.unreadShowBackground {
            return preferences.unreadAccent.backgroundFill
        }
        return Color.clear
    }
}
