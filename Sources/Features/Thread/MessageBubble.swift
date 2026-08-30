import SwiftUI

struct MessageBubble: View {
    @Environment(AppState.self) private var appState
    @Environment(AppPreferences.self) private var preferences
    let message: Message
    var grouped: Bool
    var outgoing: Bool
    var findQuery: String = ""
    var findHit: ThreadFindHit? = nil
    var compact: Bool = false
    var onReply: (() -> Void)? = nil
    var onReplyAll: (() -> Void)? = nil
    @State private var showingQuote = false
    @State private var showingProfile = false
    @State private var showingFullMessage = false
    @State private var showingRaw = false
    @State private var showingHTML = false
    @State private var rawSection: RawMessageSection = .headers
    @State private var htmlClipped = false
    @State private var quoteHTMLClipped = false
    @State private var selection: SelectionReport?
    @State private var renaming = false
    @State private var nameDraft = ""

    private var isSelfSender: Bool {
        appState.store.isSelf(message.from)
    }

    var body: some View {
        let person = appState.store.person(for: message.from)
        HStack(alignment: .top, spacing: 8) {
            if outgoing {
                Spacer(minLength: 12)
                bubbleColumn()
                avatarSlot(person: person)
            } else {
                avatarSlot(person: person)
                bubbleColumn()
                Spacer(minLength: 12)
            }
        }
        .frame(minWidth: 0, maxWidth: .infinity)
        .popover(isPresented: $showingProfile, arrowEdge: outgoing ? .trailing : .leading) {
            PersonProfilePopover(person: person, isSelf: isSelfSender)
        }
        .sheet(isPresented: $showingFullMessage) {
            FullMessageDialog(message: message, outgoing: outgoing)
        }
        .sheet(isPresented: $showingRaw) {
            RawMessageSheet(message: message, initial: rawSection)
        }
        .sheet(isPresented: $showingHTML) {
            RenderedHTMLSheet(message: message)
        }
        .onAppear(perform: revealFindHit)
        .onChange(of: findHit) { _, _ in
            revealFindHit()
        }
    }

    private var isCurrentFindMessage: Bool {
        findHit?.messageID == message.id
    }

    private var bodyFindRange: NSRange? {
        guard isCurrentFindMessage, findHit?.field == .body else { return nil }
        return findHit?.range
    }

    private var quotedFindRange: NSRange? {
        guard isCurrentFindMessage, findHit?.field == .quoted else { return nil }
        return findHit?.range
    }

    private var findPreviewHeight: CGFloat? {
        isCurrentFindMessage ? nil : preferences.messagePreviewLength.maxHeight
    }

    private func revealFindHit() {
        if findHit?.messageID == message.id, findHit?.field == .quoted {
            showingQuote = true
        }
    }

    @ViewBuilder
    private func avatarSlot(person: Person) -> some View {
        Group {
            if grouped {
                Color.clear
            } else {
                PersonAvatar(person: person, size: 28)
                    .pointerStyle(.link)
                    .onTapGesture { showingProfile = true }
            }
        }
        .frame(width: 28, height: 28)
    }

    @ViewBuilder
    private func nameLabel() -> some View {
        if renaming, !isSelfSender {
            InlineRenameField(
                text: $nameDraft,
                style: .body(semibold: true),
                alignment: outgoing ? .right : .left,
                onSubmit: commitRename,
                onCancel: { renaming = false }
            )
            .frame(minWidth: 80, maxWidth: 280)
        } else {
            Text(appState.store.displayName(for: message.from))
                .font(.subheadline.weight(.semibold))
                .lineLimit(1)
                .pointerStyle(.link)
                .help(isSelfSender ? "You" : "Click for profile · Double-click to edit name")
                .onTapGesture { showingProfile = true }
                .highPriorityGesture(
                    TapGesture(count: 2).onEnded {
                        guard !isSelfSender else { return }
                        nameDraft = appState.store.person(for: message.from).name
                        renaming = true
                    }
                )
        }
    }

    private func commitRename() {
        appState.renamePerson(email: message.from, name: nameDraft)
        renaming = false
    }

    private func bubbleColumn() -> some View {
        VStack(alignment: outgoing ? .trailing : .leading, spacing: 4) {
            if !grouped {
                HStack(spacing: 8) {
                    nameLabel()
                    Text(Formatters.messageTime(message.sentAt))
                        .font(.caption)
                        .foregroundStyle(.tertiary)
                        .lineLimit(1)
                        .fixedSize()
                }
                .frame(maxWidth: .infinity, alignment: outgoing ? .trailing : .leading)
            }
            if message.isBareForward {
                forwardPlaceholder
            } else if message.hasHTMLBody, let html = message.htmlBody {
                clippedPreview(isClipped: htmlClipped && !isCurrentFindMessage, fill: bubbleFill) {
                    MailHTMLBody(
                        html: html,
                        maxHeight: findPreviewHeight,
                        isClipped: $htmlClipped,
                        highlightQuery: findQuery,
                        activeRange: bodyFindRange,
                        onSelectionChange: { report in
                            selection = report
                        }
                    )
                }
                .overlay(alignment: .topLeading) {
                    selectionToolbar(padding: CGSize(width: 10, height: 8))
                }
            } else if !message.body.isEmpty {
                clippedPreview(isClipped: preferences.messagePreviewLength.truncatesText(message.body) && !isCurrentFindMessage, fill: bubbleFill) {
                    SelectableMailText(
                        content: .plain(message.body),
                        maxHeight: findPreviewHeight,
                        highlightQuery: findQuery,
                        activeRange: bodyFindRange,
                        onSelectionChange: { report in
                            selection = report
                        }
                    )
                    .frame(maxHeight: findPreviewHeight, alignment: .top)
                    .clipped()
                }
                .overlay(alignment: .topLeading) {
                    selectionToolbar(padding: CGSize(width: 10, height: 8))
                }
            }
            if hasRevealableQuote {
                Button {
                    showingQuote.toggle()
                } label: {
                    HStack(spacing: 4) {
                        Image(systemName: showingQuote ? "chevron.down" : "chevron.right")
                        Text(showingQuote ? "Hide quoted replies" : "Quoted replies hidden")
                    }
                    .font(.caption)
                    .foregroundStyle(.tertiary)
                }
                .buttonStyle(.plain)
                if showingQuote {
                    if let html = revealedQuoteHTML {
                        clippedPreview(isClipped: quoteHTMLClipped && !isCurrentFindMessage, fill: quoteFill) {
                            MailHTMLBody(
                                html: html,
                                maxHeight: findPreviewHeight,
                                isClipped: $quoteHTMLClipped,
                                highlightQuery: findQuery,
                                activeRange: quotedFindRange
                            )
                        }
                    } else if let quoted = revealedQuotePlain {
                        clippedPreview(isClipped: preferences.messagePreviewLength.truncatesText(quoted) && !isCurrentFindMessage, fill: quoteFill) {
                            SelectableMailText(
                                content: .plain(quoted),
                                maxHeight: findPreviewHeight,
                                highlightQuery: findQuery,
                                activeRange: quotedFindRange
                            )
                            .font(.callout)
                            .foregroundStyle(.secondary)
                            .frame(maxHeight: findPreviewHeight, alignment: .top)
                            .clipped()
                        }
                    }
                }
            }
            ForEach(message.visibleAttachments) { attachment in
                AttachmentView(attachment: attachment)
            }
            if appState.queuedSendIDs.contains(message.id) {
                Button("Unsend") {
                    appState.unsend(message.id)
                }
                .buttonStyle(.plain)
                .font(.caption)
                .foregroundStyle(.blue)
            }
        }
        .frame(minWidth: 0, maxWidth: bubbleMaxWidth, alignment: outgoing ? .trailing : .leading)
        .contextMenu { messageMenu }
    }

    @ViewBuilder
    private func selectionToolbar(padding: CGSize) -> some View {
        if !showingFullMessage {
            MessageSelectionChrome(
                message: message,
                selection: selection,
                padding: padding,
                onClear: { selection = nil }
            )
        }
    }

    private var bubbleMaxWidth: CGFloat {
        let wide: CGFloat = message.hasHTMLBody && !message.isBareForward ? 720 : 560
        return compact ? min(wide, 480) : wide
    }

    private var hasRevealableQuote: Bool {
        message.hasHiddenQuote || revealableForwardBody != nil
    }

    private var revealedQuoteHTML: String? {
        guard let html = message.htmlQuoted?.trimmingCharacters(in: .whitespacesAndNewlines), !html.isEmpty else {
            return nil
        }
        return message.htmlQuoted
    }

    private var revealedQuotePlain: String? {
        if let quoted = message.quotedBody, !quoted.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return quoted
        }
        return revealableForwardBody
    }

    private var revealableForwardBody: String? {
        guard message.isBareForward, !message.hasHiddenQuote else { return nil }
        let text = message.body.trimmingCharacters(in: .whitespacesAndNewlines)
        return text.isEmpty ? nil : message.body
    }

    private var forwardPlaceholder: some View {
        HStack(spacing: 6) {
            Image(systemName: "arrowshape.turn.up.right")
            Text("Forwarded the message")
        }
        .font(.callout)
        .foregroundStyle(.secondary)
        .padding(.horizontal, 10)
        .padding(.vertical, 8)
        .background(RoundedRectangle(cornerRadius: 8).fill(bubbleFill))
    }

    @ViewBuilder
    private var messageMenu: some View {
        Button("Reply") {
            if let onReply {
                onReply()
            } else {
                appState.issue(.reply)
            }
        }
        .mailHotkey(.reply, bindings: preferences.hotkeys)
        Button("Reply All") {
            if let onReplyAll {
                onReplyAll()
            } else {
                appState.issue(.replyAll)
            }
        }
        .mailHotkey(.replyAll, bindings: preferences.hotkeys)
        Button("Forward") {
            appState.forwardMessage(message)
        }
        Divider()
        Button("Copy Message") {
            appState.copyMessage(message)
        }
        Button("Copy as Quote") {
            appState.copyQuoted(message)
        }
        Divider()
        Menu("View Raw") {
            Button("Headers") { openRaw(.headers) }
            Button("Plain body") { openRaw(.plain) }
            Button("Full MIME") { openRaw(.mime) }
            Button("Rendered HTML") { showingHTML = true }
                .disabled(message.fullHTMLBody == nil)
        }
        if message.gmailMessageID != nil {
            Divider()
            Button("Delete Message", role: .destructive) {
                appState.deleteMessage(message)
            }
        }
    }

    private func openRaw(_ section: RawMessageSection) {
        rawSection = section
        showingRaw = true
    }

    private var bubbleFill: Color {
        outgoing ? Color.accentColor.opacity(0.18) : Color.primary.opacity(0.06)
    }

    private var quoteFill: Color {
        Color.primary.opacity(0.04)
    }

    private func clippedPreview<Content: View>(
        isClipped: Bool,
        fill: Color,
        @ViewBuilder content: () -> Content
    ) -> some View {
        content()
            .padding(.horizontal, 10)
            .padding(.vertical, 8)
            .padding(.bottom, isClipped ? 18 : 0)
            .background(RoundedRectangle(cornerRadius: 8).fill(fill))
            .overlay(alignment: .bottom) {
                if isClipped {
                    clipFade(fill: fill)
                    Button {
                        showingFullMessage = true
                    } label: {
                        Text("Show full message")
                            .font(.caption.weight(.medium))
                            .foregroundStyle(.secondary)
                            .padding(.bottom, 6)
                    }
                    .buttonStyle(.plain)
                }
            }
            .frame(maxWidth: bubbleMaxWidth, alignment: outgoing ? .trailing : .leading)
        .pointerStyle(isClipped ? .link : .default)
        .help(isClipped ? "Click to read the full message" : "")
    }

    private func clipFade(fill: Color) -> some View {
        ZStack(alignment: .bottom) {
            LinearGradient(
                colors: [fill.opacity(0), fill],
                startPoint: .top,
                endPoint: .bottom
            )
            .frame(height: 44)
            .clipShape(
                UnevenRoundedRectangle(
                    bottomLeadingRadius: 8,
                    bottomTrailingRadius: 8,
                    style: .continuous
                )
            )
        }
        .allowsHitTesting(false)
    }
}

struct FullMessageDialog: View {
    @Environment(AppState.self) private var appState
    @Environment(\.dismiss) private var dismiss
    let message: Message
    var outgoing: Bool
    @State private var selection: SelectionReport?

    var body: some View {
        VStack(spacing: 0) {
            header
            Divider()
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    if message.isBareForward {
                        HStack(spacing: 6) {
                            Image(systemName: "arrowshape.turn.up.right")
                            Text("Forwarded the message")
                        }
                        .font(.callout)
                        .foregroundStyle(.secondary)
                    } else if message.hasHTMLBody, let html = message.htmlBody {
                        MailHTMLBody(
                            html: html,
                            onSelectionChange: { selection = $0 }
                        )
                        .overlay(alignment: .topLeading) {
                            MessageSelectionChrome(
                                message: message,
                                selection: selection,
                                onClear: { selection = nil }
                            )
                        }
                    } else if !message.body.isEmpty {
                        SelectableMailText(
                            content: .plain(message.body),
                            onSelectionChange: { selection = $0 }
                        )
                        .overlay(alignment: .topLeading) {
                            MessageSelectionChrome(
                                message: message,
                                selection: selection,
                                padding: .zero,
                                onClear: { selection = nil }
                            )
                        }
                    }
                    if message.hasHiddenQuote || (message.isBareForward && !message.body.isEmpty) {
                        Text("Quoted replies")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(.secondary)
                            .padding(.top, 4)
                        if let html = message.htmlQuoted, !html.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                            MailHTMLBody(html: html)
                                .padding(10)
                                .background(
                                    RoundedRectangle(cornerRadius: 8)
                                        .fill(Color.primary.opacity(0.04))
                                )
                        } else if let quoted = message.quotedBody, !quoted.isEmpty {
                            Text(quoted)
                                .font(.callout)
                                .foregroundStyle(.secondary)
                                .textSelection(.enabled)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .padding(10)
                                .background(
                                    RoundedRectangle(cornerRadius: 8)
                                        .fill(Color.primary.opacity(0.04))
                                )
                        } else if message.isBareForward, !message.body.isEmpty {
                            Text(message.body)
                                .font(.callout)
                                .foregroundStyle(.secondary)
                                .textSelection(.enabled)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .padding(10)
                                .background(
                                    RoundedRectangle(cornerRadius: 8)
                                        .fill(Color.primary.opacity(0.04))
                                )
                        }
                    }
                    ForEach(message.visibleAttachments) { attachment in
                        AttachmentView(attachment: attachment)
                    }
                }
                .padding(20)
            }
        }
        .frame(minWidth: 620, idealWidth: 760, minHeight: 440, idealHeight: 600)
        .background(.background)
    }

    private var header: some View {
        let person = appState.store.person(for: message.from)
        return HStack(spacing: 10) {
            PersonAvatar(person: person, size: 32)
            VStack(alignment: .leading, spacing: 2) {
                Text(appState.store.displayName(for: message.from))
                    .font(.headline)
                Text(Formatters.messageTime(message.sentAt))
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            Spacer(minLength: 12)
            Button("Close") {
                dismiss()
            }
            .keyboardShortcut(.cancelAction)
        }
        .padding(.horizontal, 20)
        .padding(.vertical, 14)
    }
}
