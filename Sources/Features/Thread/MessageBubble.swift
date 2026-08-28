import SwiftUI

struct MessageBubble: View {
    @Environment(AppState.self) private var appState
    @Environment(AppPreferences.self) private var preferences
    let message: Message
    var grouped: Bool
    var subsetCaption: String?
    var outgoing: Bool
    @State private var showingQuote = false
    @State private var showingProfile = false
    @State private var showingFullMessage = false
    @State private var htmlClipped = false
    @State private var quoteHTMLClipped = false

    var body: some View {
        let person = appState.store.person(for: message.from)
        let isSelf = appState.store.isSelf(message.from)
        HStack(alignment: .top, spacing: 8) {
            if outgoing {
                Spacer(minLength: 48)
                bubbleColumn()
                avatarSlot(person: person)
            } else {
                avatarSlot(person: person)
                bubbleColumn()
                Spacer(minLength: 48)
            }
        }
        .frame(maxWidth: .infinity)
        .popover(isPresented: $showingProfile, arrowEdge: outgoing ? .trailing : .leading) {
            PersonProfilePopover(person: person, isSelf: isSelf)
        }
        .sheet(isPresented: $showingFullMessage) {
            FullMessageDialog(message: message, outgoing: outgoing)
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

    private func bubbleColumn() -> some View {
        VStack(alignment: outgoing ? .trailing : .leading, spacing: 4) {
            if !grouped {
                HStack(spacing: 8) {
                    Text(appState.store.displayName(for: message.from))
                        .font(.subheadline.weight(.semibold))
                        .pointerStyle(.link)
                        .onTapGesture { showingProfile = true }
                    Text(Formatters.messageTime(message.sentAt))
                        .font(.caption)
                        .foregroundStyle(.tertiary)
                }
            }
            if message.hasHTMLBody, let html = message.htmlBody {
                clippedPreview(isClipped: htmlClipped, fill: bubbleFill) {
                    MailHTMLBody(
                        html: html,
                        maxHeight: preferences.messagePreviewLength.maxHeight,
                        isClipped: $htmlClipped
                    )
                }
            } else if !message.body.isEmpty {
                clippedPreview(isClipped: preferences.messagePreviewLength.truncatesText(message.body), fill: bubbleFill) {
                    Text(message.body)
                        .textSelection(.enabled)
                        .multilineTextAlignment(.leading)
                        .lineLimit(preferences.messagePreviewLength.lineLimit)
                }
            }
            if message.hasHiddenQuote {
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
                    if let html = message.htmlQuoted, !html.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                        clippedPreview(isClipped: quoteHTMLClipped, fill: quoteFill) {
                            MailHTMLBody(
                                html: html,
                                maxHeight: preferences.messagePreviewLength.maxHeight,
                                isClipped: $quoteHTMLClipped
                            )
                        }
                    } else if let quoted = message.quotedBody {
                        clippedPreview(isClipped: preferences.messagePreviewLength.truncatesText(quoted), fill: quoteFill) {
                            Text(quoted)
                                .font(.callout)
                                .foregroundStyle(.secondary)
                                .textSelection(.enabled)
                                .multilineTextAlignment(.leading)
                                .lineLimit(preferences.messagePreviewLength.lineLimit)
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
            if let subsetCaption {
                Text(subsetCaption)
                    .font(.caption)
                    .foregroundStyle(.tertiary)
            }
        }
        .frame(maxWidth: bubbleMaxWidth, alignment: outgoing ? .trailing : .leading)
    }

    private var bubbleMaxWidth: CGFloat {
        message.hasHTMLBody ? 720 : 560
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
        HugContent(maxWidth: bubbleMaxWidth) {
            content()
                .padding(.horizontal, 10)
                .padding(.vertical, 8)
                .padding(.bottom, isClipped ? 18 : 0)
                .background(RoundedRectangle(cornerRadius: 8).fill(fill))
                .overlay(alignment: .bottom) {
                    if isClipped {
                        clipFade(fill: fill)
                    }
                }
                .overlay {
                    if isClipped {
                        Color.clear
                            .contentShape(Rectangle())
                            .onTapGesture { showingFullMessage = true }
                    }
                }
        }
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
            Text("Show full message")
                .font(.caption.weight(.medium))
                .foregroundStyle(.secondary)
                .padding(.bottom, 6)
        }
        .allowsHitTesting(false)
    }
}

/// Wraps at `maxWidth`, but sizes to the text when it's shorter.
private struct HugContent: Layout {
    var maxWidth: CGFloat

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout Void) -> CGSize {
        guard let child = subviews.first else { return .zero }
        let cap = min(maxWidth, proposal.width ?? maxWidth)
        let singleLine = child.sizeThatFits(ProposedViewSize(width: nil, height: proposal.height))
        if singleLine.width <= cap {
            return singleLine
        }
        return child.sizeThatFits(ProposedViewSize(width: cap, height: proposal.height))
    }

    func placeSubviews(
        in bounds: CGRect,
        proposal: ProposedViewSize,
        subviews: Subviews,
        cache: inout Void
    ) {
        guard let child = subviews.first else { return }
        child.place(at: bounds.origin, proposal: ProposedViewSize(bounds.size))
    }
}

struct FullMessageDialog: View {
    @Environment(AppState.self) private var appState
    @Environment(\.dismiss) private var dismiss
    let message: Message
    var outgoing: Bool

    var body: some View {
        VStack(spacing: 0) {
            header
            Divider()
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    if message.hasHTMLBody, let html = message.htmlBody {
                        MailHTMLBody(html: html)
                    } else if !message.body.isEmpty {
                        Text(message.body)
                            .textSelection(.enabled)
                            .multilineTextAlignment(.leading)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    if message.hasHiddenQuote {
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
