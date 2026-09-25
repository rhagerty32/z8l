import AppKit
import SwiftUI
import UniformTypeIdentifiers

struct ConversationListView: View {
    @Environment(AppState.self) private var appState
    @Environment(AppPreferences.self) private var preferences
    @State private var pinDropTargeted = false
    @State private var listDropTargeted = false

    var body: some View {
        @Bindable var appState = appState
        let _ = preferences.legacySentMailbox
        let listed = appState.listedConversations
        let pinned = appState.pinnedConversations
        let draggingPinned = appState.draggingConversationID.flatMap { id in
            appState.store.conversation(id: id)?.isPinned
        } == true
        let draggingUnpinned = appState.draggingConversationID.flatMap { id in
            appState.store.conversation(id: id).map { !$0.isPinned }
        } == true
        VStack(spacing: 0) {
            listChrome
            if appState.authError != nil {
                GoogleAuthIssueBanner()
            }
            if listed.isEmpty && pinned.isEmpty {
                if appState.isSearchingRemote {
                    ProgressView("Searching Gmail…")
                        .controlSize(.regular)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                } else if appState.isRestoringMail || appState.isSyncing {
                    ProgressView("Loading inbox…")
                        .controlSize(.regular)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                } else {
                    empty
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            } else {
                VStack(spacing: 0) {
                    if !pinned.isEmpty {
                        PinnedThreadsGrid(conversations: pinned)
                            .padding(.horizontal, 8)
                            .padding(.top, 8)
                            .padding(.bottom, 6)
                            .frame(maxWidth: .infinity)
                            .fixedSize(horizontal: false, vertical: true)
                            .background {
                                RoundedRectangle(cornerRadius: 12, style: .continuous)
                                    .fill(pinDropTargeted ? Color.accentColor.opacity(0.12) : Color.clear)
                                    .padding(.horizontal, 4)
                                    .padding(.vertical, 2)
                            }
                            .contentShape(Rectangle())
                            .onDrop(of: [ThreadDrag.uti], delegate: pinDropDelegate)
                        Divider()
                    }
                    ZStack(alignment: .top) {
                        ScrollViewReader { proxy in
                            List {
                                ForEach(listed) { conversation in
                                    ConversationRow(conversation: conversation)
                                        .id(conversation.id)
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
                            .animation(nil, value: appState.selectedConversationID)
                            .frame(minHeight: 0, maxHeight: .infinity)
                            .onChange(of: appState.listRevealNonce) {
                                guard let id = appState.selectedConversationID else { return }
                                proxy.scrollTo(id)
                            }
                        }
                        if draggingPinned {
                            Color.clear
                                .contentShape(Rectangle())
                                .onDrop(of: [ThreadDrag.uti], delegate: unpinDropDelegate)
                        }
                        if listDropTargeted {
                            RoundedRectangle(cornerRadius: 8, style: .continuous)
                                .strokeBorder(
                                    Color.accentColor.opacity(0.45),
                                    style: StrokeStyle(lineWidth: 1.5, dash: [6, 4])
                                )
                                .padding(6)
                                .allowsHitTesting(false)
                        }
                        if pinned.isEmpty && draggingUnpinned {
                            PinDropWell(isTargeted: pinDropTargeted)
                                .padding(.horizontal, 12)
                                .padding(.top, 10)
                                .onDrop(of: [ThreadDrag.uti], delegate: pinDropDelegate)
                        }
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .frame(minWidth: 0, maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background { HideSplitTitlebarSeparator() }
        .accessibilityIdentifier("mail-focus-list")
        .background { MailFocusRegionMarker(region: .conversationList) }
        .onChange(of: appState.searchText) {
            appState.searchQueryDidChange()
        }
        .onChange(of: appState.selectedConversationID) { _, newValue in
            if let renaming = appState.renamingConversationID, renaming != newValue {
                appState.cancelRenaming()
            }
        }
        .onChange(of: appState.draggingConversationID) { _, newValue in
            if newValue == nil {
                pinDropTargeted = false
                listDropTargeted = false
            }
        }
        .onDisappear {
            ConversationDragSession.shared.end(appState: appState)
        }
    }

    private var listChrome: some View {
        @Bindable var appState = appState
        return HStack(spacing: 8) {
            Button {
                appState.beginCompose()
            } label: {
                Image(systemName: "square.and.pencil")
            }
            .buttonStyle(.borderless)
            .help("New Message (\(preferences.hotkeys.display(for: .newMessage)))")
            .accessibilityLabel("New Message")
            Button {
                preferences.inspectorOpen.toggle()
            } label: {
                Image(systemName: "sidebar.trailing")
            }
            .buttonStyle(.borderless)
            .help("Toggle Inspector (\(preferences.hotkeys.display(for: .toggleInspector)))")
            .accessibilityLabel(preferences.inspectorOpen ? "Hide Inspector" : "Show Inspector")
            MailSearchField(
                text: $appState.searchText,
                focusNonce: appState.searchFocusNonce,
                prompt: "Subject or sender",
                onSubmit: { appState.submitSearch() }
            )
            .frame(maxWidth: .infinity)
            .frame(height: 22)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 6)
        .frame(maxWidth: .infinity)
    }

    private var pinDropDelegate: ConversationPinDropDelegate {
        ConversationPinDropDelegate(
            appState: appState,
            isTargeted: $pinDropTargeted,
            pin: true
        )
    }

    private var unpinDropDelegate: ConversationPinDropDelegate {
        ConversationPinDropDelegate(
            appState: appState,
            isTargeted: $listDropTargeted,
            pin: false
        )
    }

    @ViewBuilder
    private var empty: some View {
        if !appState.searchText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            ContentUnavailableView.search(text: appState.searchText)
        } else {
            ContentUnavailableView(
                appState.authError == nil ? "No conversations" : "Couldn't load mail",
                systemImage: appState.authError == nil ? appState.listSymbol : "exclamationmark.triangle",
                description: Text(emptyDescription)
            )
        }
    }

    private var emptyDescription: String {
        if let authError = appState.authError {
            return authError
        }
        if appState.isSyncing {
            return "Syncing mail…"
        }
        if appState.showingUnread {
            return "Nothing unread."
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

struct GoogleAuthIssueBanner: View {
    @Environment(AppState.self) private var appState

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(appState.authError ?? "Couldn't refresh Google sign-in.")
                .font(.caption)
                .foregroundStyle(.red)
                .fixedSize(horizontal: false, vertical: true)
            HStack(spacing: 12) {
                Button("Try again") {
                    Task { await appState.retryMailSync() }
                }
                .disabled(appState.isSyncing || appState.isSigningIn)
                Button("Sign in again") {
                    Task { await appState.reauthenticateGoogle() }
                }
                .disabled(appState.isSigningIn)
            }
            .controlSize(.small)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.red.opacity(0.08))
    }
}

struct PinnedThreadsGrid: View {
    let conversations: [Conversation]
    private let itemWidth: CGFloat = 80

    var body: some View {
        CenteredPinLayout(spacing: 8, itemWidth: itemWidth) {
            ForEach(conversations) { conversation in
                PinnedThreadCell(conversation: conversation)
                    .frame(width: itemWidth)
            }
        }
        .frame(maxWidth: .infinity)
    }
}

private struct CenteredPinLayout: Layout {
    var spacing: CGFloat
    var itemWidth: CGFloat

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout Void) -> CGSize {
        let width: CGFloat = {
            if let proposed = proposal.width, proposed.isFinite, proposed > 0 {
                return proposed
            }
            return itemWidth
        }()
        guard !subviews.isEmpty else { return .zero }
        let columns = max(1, Int((width + spacing) / (itemWidth + spacing)))
        var height: CGFloat = 0
        var index = 0
        while index < subviews.count {
            let count = min(columns, subviews.count - index)
            var rowHeight: CGFloat = 0
            for offset in 0..<count {
                let size = subviews[index + offset].sizeThatFits(
                    ProposedViewSize(width: itemWidth, height: nil)
                )
                rowHeight = max(rowHeight, size.height)
            }
            if height > 0 { height += spacing }
            height += rowHeight
            index += count
        }
        return CGSize(width: width, height: height)
    }

    func placeSubviews(
        in bounds: CGRect,
        proposal: ProposedViewSize,
        subviews: Subviews,
        cache: inout Void
    ) {
        let columns = max(1, Int((bounds.width + spacing) / (itemWidth + spacing)))
        var index = 0
        var y = bounds.minY
        while index < subviews.count {
            let count = min(columns, subviews.count - index)
            var rowHeight: CGFloat = 0
            for offset in 0..<count {
                let size = subviews[index + offset].sizeThatFits(
                    ProposedViewSize(width: itemWidth, height: nil)
                )
                rowHeight = max(rowHeight, size.height)
            }
            let rowWidth = CGFloat(count) * itemWidth + CGFloat(max(0, count - 1)) * spacing
            var x = bounds.minX + max(0, (bounds.width - rowWidth) / 2)
            for offset in 0..<count {
                subviews[index + offset].place(
                    at: CGPoint(x: x, y: y),
                    proposal: ProposedViewSize(width: itemWidth, height: rowHeight)
                )
                x += itemWidth + spacing
            }
            y += rowHeight + spacing
            index += count
        }
    }
}

struct PinDropWell: View {
    var isTargeted: Bool

    var body: some View {
        VStack(spacing: 6) {
            Image(systemName: "pin")
                .font(.title3)
            Text("Drop to pin")
                .font(.caption)
        }
        .foregroundStyle(isTargeted ? Color.accentColor : Color.secondary)
        .frame(maxWidth: .infinity)
        .padding(.vertical, 20)
        .background {
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .fill(isTargeted ? Color.accentColor.opacity(0.12) : Color.primary.opacity(0.04))
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .strokeBorder(
                    isTargeted ? Color.accentColor : Color.secondary.opacity(0.45),
                    style: StrokeStyle(lineWidth: 1.5, dash: [6, 4])
                )
        }
        .contentShape(Rectangle())
    }
}

struct ConversationDragPreview: View {
    var title: String
    var people: [Person]

    var body: some View {
        VStack(spacing: 6) {
            PinnedAvatarCluster(people: people, diameter: 44)
            Text(title)
                .font(.caption)
                .foregroundStyle(.secondary)
                .lineLimit(1)
        }
        .padding(10)
        .frame(width: 96)
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .shadow(color: .black.opacity(0.18), radius: 8, y: 2)
    }
}

struct PinnedThreadCell: View {
    @Environment(AppState.self) private var appState
    @Environment(AppPreferences.self) private var preferences
    let conversation: Conversation
    @State private var hovering = false
    @State private var overflowHovering = false
    @FocusState private var overflowFocused: Bool

    var body: some View {
        @Bindable var appState = appState
        let selfEmails = Set(appState.store.accounts.map(\.email))
        let title = conversation.title(people: appState.store.people, selfEmails: selfEmails)
        let renaming = appState.renamingConversationID == conversation.id
        let selected = appState.selectedConversationID == conversation.id
        let unread = conversation.unread
        let showOverflow = !renaming && (hovering || overflowHovering || overflowFocused || selected)
        VStack(spacing: 8) {
            ZStack(alignment: .bottomTrailing) {
                PinnedAvatarCluster(people: pinPeople, diameter: 56)
                if conversation.isFork {
                    Image(systemName: "arrow.triangle.branch")
                        .font(.caption2.weight(.bold))
                        .foregroundStyle(.secondary)
                        .padding(3)
                        .background(Circle().fill(Color(nsColor: .windowBackgroundColor)))
                        .offset(x: -2, y: -2)
                }
                if unread && preferences.unreadShowDot {
                    Circle()
                        .fill(preferences.unreadAccent.color)
                        .frame(width: 12, height: 12)
                        .overlay {
                            Circle().strokeBorder(Color(nsColor: .windowBackgroundColor), lineWidth: 2)
                        }
                        .offset(x: 2, y: 2)
                }
            }
            Group {
                if renaming {
                    InlineRenameField(
                        text: $appState.renamingDraft,
                        style: .caption,
                        alignment: .center,
                        onSubmit: commitRename,
                        onCancel: { appState.cancelRenaming() }
                    )
                } else {
                    Text(title)
                        .font(.caption.weight(unread && preferences.unreadBold ? .semibold : .regular))
                        .foregroundStyle(.secondary)
                        .multilineTextAlignment(.center)
                        .lineLimit(2)
                }
            }
            .frame(maxWidth: .infinity)
            .frame(minHeight: 28, alignment: .top)
            ConversationLabelMarks(labels: appState.userLabels(on: conversation), size: 9)
        }
        .padding(.vertical, 6)
        .padding(.horizontal, 2)
        .frame(maxWidth: .infinity)
        .background {
            if selected || hovering {
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .fill(Color.primary.opacity(selected ? 0.08 : 0.04))
            }
        }
        .contentShape(Rectangle())
        .onTapGesture {
            guard !renaming else { return }
            var transaction = Transaction()
            transaction.disablesAnimations = true
            withTransaction(transaction) {
                appState.selectConversation(conversation.id)
            }
        }
        .onHover { hovering = $0 }
        .onChange(of: appState.draggingConversationID) { _, id in
            if id == nil { hovering = false }
        }
        .overlay {
            DoubleClickCatcher(enabled: !renaming) {
                appState.beginRenaming(conversation.id)
            }
        }
        .overlay(alignment: .topTrailing) {
            ConversationListOverflowButton(
                conversation: conversation,
                visible: showOverflow,
                focused: $overflowFocused,
                onHoverChange: { overflowHovering = $0 },
                compact: true
            )
            .padding(3)
        }
        .contextMenu {
            ConversationActionsMenu(conversation: conversation)
        }
        .conversationDragSource(conversation: conversation, enabled: !renaming)
        .accessibilityLabel(title)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    private var pinPeople: [Person] {
        conversationPinPeople(conversation, from: appState.store)
    }

    private func commitRename() {
        appState.renameConversation(conversation.id, title: appState.renamingDraft)
    }
}

private struct HideSplitTitlebarSeparator: NSViewRepresentable {
    func makeNSView(context: Context) -> HideSplitTitlebarSeparatorView {
        HideSplitTitlebarSeparatorView()
    }

    func updateNSView(_ nsView: HideSplitTitlebarSeparatorView, context: Context) {}
}

private final class HideSplitTitlebarSeparatorView: NSView {
    override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        hide()
    }

    override func viewDidMoveToSuperview() {
        super.viewDidMoveToSuperview()
        hide()
    }

    func hide() {
        DispatchQueue.main.async { [weak self] in
            self?.apply()
        }
    }

    private func apply() {
        guard let item = splitViewItem(), item.titlebarSeparatorStyle != .none else { return }
        item.titlebarSeparatorStyle = .none
    }

    private func splitViewItem() -> NSSplitViewItem? {
        var controller = enclosingViewController()
        while let current = controller {
            if let split = current.parent as? NSSplitViewController {
                return split.splitViewItems.first { item in
                    item.viewController === current || current.view.isDescendant(of: item.viewController.view)
                }
            }
            controller = current.parent
        }
        return nil
    }

    private func enclosingViewController() -> NSViewController? {
        var responder: NSResponder? = self
        while let current = responder {
            if let vc = current as? NSViewController {
                return vc
            }
            responder = current.nextResponder
        }
        return nil
    }
}

struct ConversationRow: View {
    @Environment(AppState.self) private var appState
    @Environment(AppPreferences.self) private var preferences
    let conversation: Conversation
    @State private var rowHovering = false
    @State private var overflowHovering = false
    @FocusState private var overflowFocused: Bool

    var body: some View {
        @Bindable var appState = appState
        let selfEmails = Set(appState.store.accounts.map(\.email))
        let unread = conversation.unread
        let weight: Font.Weight = unread && preferences.unreadBold ? .semibold : .regular
        let renaming = appState.renamingConversationID == conversation.id
        let selected = appState.selectedConversationID == conversation.id
        // More stays discoverable on the selected row. Time and the reply mark
        // fade only while hover or keyboard focus on More actually reveals it.
        let revealOverflow = !renaming && (rowHovering || overflowHovering || overflowFocused)
        let showOverflow = revealOverflow || (selected && !renaming)
        VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 6) {
                if unread && preferences.unreadShowDot {
                    Circle()
                        .fill(preferences.unreadAccent.color)
                        .frame(width: 6, height: 6)
                }
                if conversation.isFork {
                    Image(systemName: "arrow.triangle.branch")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.secondary)
                        .help("Split from another thread")
                        .accessibilityLabel("Split thread")
                }
                Group {
                    if renaming {
                        InlineRenameField(
                            text: $appState.renamingDraft,
                            style: .body(semibold: weight == .semibold),
                            onSubmit: commitRename,
                            onCancel: { appState.cancelRenaming() }
                        )
                    } else {
                        Text(conversation.title(people: appState.store.people, selfEmails: selfEmails))
                            .font(.body.weight(weight))
                            .lineLimit(1)
                    }
                }
                .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
                ConversationLabelMarks(labels: appState.userLabels(on: conversation))
                Text(Formatters.relativeListTime(conversation.lastMessageAt))
                    .font(.caption)
                    .foregroundStyle(.tertiary)
                    .fixedSize()
                    .opacity(revealOverflow ? 0 : 1)
                    .accessibilityHidden(revealOverflow)
                replyStateIcon
                    .opacity(revealOverflow ? 0 : 1)
                    .accessibilityHidden(revealOverflow)
            }
            .padding(.trailing, showOverflow && !revealOverflow ? 26 : 0)
            .overlay(alignment: .trailing) {
                ConversationListOverflowButton(
                    conversation: conversation,
                    visible: showOverflow,
                    focused: $overflowFocused,
                    onHoverChange: { overflowHovering = $0 }
                )
            }
            Text(appState.store.snippet(for: conversation))
                .font(.subheadline.weight(weight))
                .foregroundStyle(.secondary)
                .lineLimit(1)
        }
        .padding(.vertical, 4)
        .listRowBackground(rowFill(selected: selected))
        .contentShape(Rectangle())
        .onTapGesture {
            guard !renaming else { return }
            var transaction = Transaction()
            transaction.disablesAnimations = true
            withTransaction(transaction) {
                appState.selectConversation(conversation.id)
            }
        }
        .onHover { rowHovering = $0 }
        .overlay {
            DoubleClickCatcher(enabled: !renaming) {
                appState.beginRenaming(conversation.id)
            }
        }
        .contextMenu {
            ConversationActionsMenu(conversation: conversation)
        }
        .conversationDragSource(conversation: conversation, enabled: !renaming)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    private func commitRename() {
        appState.renameConversation(conversation.id, title: appState.renamingDraft)
    }

    @ViewBuilder
    private var replyStateIcon: some View {
        let outgoing = appState.lastMessageIsOutgoing(in: conversation)
        Group {
            if let outgoing {
                Image(systemName: outgoing ? "arrow.up.right" : "arrow.down.left")
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(outgoing ? .tertiary : .secondary)
                    .help(outgoing ? "You sent the last reply" : "Waiting for a response")
                    .accessibilityLabel(outgoing ? "You sent the last reply" : "Waiting for a response")
            }
        }
        .frame(width: 14)
    }

    private func rowFill(selected: Bool) -> Color {
        if selected {
            return Color.primary.opacity(0.10)
        }
        if conversation.unread && preferences.unreadShowBackground {
            return preferences.unreadAccent.backgroundFill
        }
        return Color.clear
    }
}

/// List and pin overflow. Same ConversationActionsMenu as the thread-header More control.
/// Visible on hover and on the selected conversation. Borderless; the hover wash is only under the glyph.
private struct ConversationListOverflowButton: View {
    @Environment(AppPreferences.self) private var preferences
    let conversation: Conversation
    var visible: Bool
    var focused: FocusState<Bool>.Binding
    var onHoverChange: (Bool) -> Void
    var compact = false
    @State private var pointerInside = false

    var body: some View {
        Menu {
            ConversationActionsMenu(conversation: conversation)
        } label: {
            Image(systemName: "ellipsis")
                .font(compact ? .caption.weight(.bold) : .subheadline.weight(.semibold))
                .foregroundStyle(.secondary)
                .frame(width: compact ? 18 : 22, height: compact ? 18 : 22)
                .background {
                    RoundedRectangle(cornerRadius: compact ? 4 : 6, style: .continuous)
                        .fill(Color.primary.opacity(pointerInside && visible ? 0.08 : 0))
                }
                .contentShape(Rectangle())
        }
        .menuIndicator(.hidden)
        .menuStyle(.borderlessButton)
        .fixedSize()
        .focused(focused)
        .opacity(visible ? 1 : 0)
        .allowsHitTesting(visible)
        .accessibilityHidden(!visible)
        .onHover { inside in
            pointerInside = inside
            onHoverChange(inside)
        }
        .help(help)
        .accessibilityLabel("Conversation actions")
        .accessibilityIdentifier(ConversationMenuPresenter.actionsIdentifier)
        .background { ConversationMenuAnchor(id: conversation.id, place: .list) }
    }

    private var help: String {
        let chord = preferences.hotkeys.display(for: .openConversationMenu)
        if chord == "None" { return "Conversation actions" }
        return "Conversation actions (\(chord))"
    }
}

@MainActor
private func conversationPinPeople(_ conversation: Conversation, from store: MockMailStore) -> [Person] {
    let others = conversation.participantEmails
        .filter { !store.isSelf($0) }
        .map { store.person(for: $0) }
    if others.isEmpty, let account = store.sendingAccount(for: conversation) {
        return [account.asPerson]
    }
    return others
}

@MainActor
private enum ThreadDrag {
    static let uti = UTType(exportedAs: "app.z8l.conversation-id")

    static func provider(for id: Conversation.ID) -> NSItemProvider {
        NSItemProvider(item: id.uuidString as NSString, typeIdentifier: uti.identifier)
    }

    static func conversationID(from _: DropInfo) -> Conversation.ID? {
        ConversationDragSession.shared.activeID
            ?? uuid(from: NSPasteboard(name: .drag))
    }

    private static func uuid(from board: NSPasteboard) -> UUID? {
        let types: [NSPasteboard.PasteboardType] = [
            NSPasteboard.PasteboardType(uti.identifier),
            .string,
            .init("public.utf8-plain-text")
        ]
        for type in types {
            if let raw = board.string(forType: type), let id = UUID(uuidString: raw) {
                return id
            }
        }
        return nil
    }
}

private extension View {
    func conversationDragSource(conversation: Conversation, enabled: Bool) -> some View {
        modifier(ConversationDragSourceModifier(conversation: conversation, enabled: enabled))
    }
}

private struct ConversationDragSourceModifier: ViewModifier {
    @Environment(AppState.self) private var appState
    var conversation: Conversation
    var enabled: Bool

    func body(content: Content) -> some View {
        if enabled {
            content
                .onDrag {
                    ConversationDragSession.shared.begin(id: conversation.id, appState: appState)
                    return ThreadDrag.provider(for: conversation.id)
                } preview: {
                    let selfEmails = Set(appState.store.accounts.map(\.email))
                    ConversationDragPreview(
                        title: conversation.title(people: appState.store.people, selfEmails: selfEmails),
                        people: conversationPinPeople(conversation, from: appState.store)
                    )
                }
        } else {
            content
        }
    }
}

@MainActor
private struct ConversationPinDropDelegate: DropDelegate {
    var appState: AppState
    @Binding var isTargeted: Bool
    var pin: Bool

    func validateDrop(info: DropInfo) -> Bool {
        canAccept
    }

    func dropEntered(info: DropInfo) {
        isTargeted = canAccept
    }

    func dropExited(info: DropInfo) {
        isTargeted = false
    }

    func dropUpdated(info: DropInfo) -> DropProposal? {
        guard canAccept else {
            return DropProposal(operation: .cancel)
        }
        return DropProposal(operation: .move)
    }

    func performDrop(info: DropInfo) -> Bool {
        isTargeted = false
        let id = ThreadDrag.conversationID(from: info)
        ConversationDragSession.shared.end(appState: appState)
        guard let id, let conversation = appState.store.conversation(id: id) else { return false }
        if pin == conversation.isPinned {
            return true
        }
        appState.setConversationPinned(id, pinned: pin)
        return true
    }

    private var canAccept: Bool {
        guard let conversation = draggedConversation else { return false }
        return pin ? !conversation.isPinned : conversation.isPinned
    }

    private var draggedConversation: Conversation? {
        let id = ConversationDragSession.shared.activeID ?? appState.draggingConversationID
        guard let id else { return nil }
        return appState.store.conversation(id: id)
    }
}

@MainActor
private final class ConversationDragSession {
    static let shared = ConversationDragSession()

    private(set) var activeID: Conversation.ID?
    private var generation = 0
    private var monitor: Any?

    func begin(id: Conversation.ID, appState: AppState) {
        generation += 1
        let started = generation
        activeID = id
        appState.draggingConversationID = id
        if let monitor {
            NSEvent.removeMonitor(monitor)
            self.monitor = nil
        }
        monitor = NSEvent.addLocalMonitorForEvents(matching: [.leftMouseUp, .keyDown]) { event in
            if event.type == .keyDown {
                guard event.keyCode == 53 else { return event }
                ConversationDragSession.shared.end(appState: appState)
                return event
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) {
                Task { @MainActor in
                    guard ConversationDragSession.shared.generation == started else { return }
                    ConversationDragSession.shared.end(appState: appState)
                }
            }
            return event
        }
    }

    func end(appState: AppState) {
        generation += 1
        if let monitor {
            NSEvent.removeMonitor(monitor)
            self.monitor = nil
        }
        activeID = nil
        if appState.draggingConversationID != nil {
            appState.draggingConversationID = nil
        }
    }
}
