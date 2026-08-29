import AppKit
import SwiftUI

struct OpaqueWindowFill: NSViewRepresentable {
    func makeNSView(context: Context) -> NSView {
        let view = NSView()
        view.wantsLayer = true
        view.layer?.backgroundColor = NSColor.windowBackgroundColor.cgColor
        return view
    }

    func updateNSView(_ nsView: NSView, context: Context) {
        nsView.layer?.backgroundColor = NSColor.windowBackgroundColor.cgColor
    }
}

struct ComposerView: View {
    var caption: String
    @Binding var draft: String
    @Binding var attachments: [Attachment]
    var composerFocused: FocusState<Bool>.Binding
    var isSending: Bool = false
    var maxEditorHeight: CGFloat = 160
    var mentionPeople: [Person] = []
    var quotePeople: [Person] = []
    var gmailLabels: [GmailLabel] = []
    var quotedBody: ((String?) -> String?)? = nil
    var mergeContext: SnippetMergeContext = .empty
    var onMentionAdded: ((Person) -> Void)? = nil
    var onSolo: ((Person) -> Void)? = nil
    var onReplyAllSlash: (() -> Void)? = nil
    var showsAttach: Bool = true
    var showsSend: Bool = true
    var slashEnabled: Bool = true
    var showsMergeTagBar: Bool = false
    var onAttach: () -> Void
    var onSend: () -> Void
    var onDraftReply: (() async throws -> String)? = nil
    @Binding var pendingLabels: [GmailLabel]
    @Environment(AppPreferences.self) private var preferences

    @State private var editorHeight: CGFloat = 20
    @State private var mentionQuery: String?
    @State private var mentionHighlight = 0
    @State private var pendingMention: Person?
    @State private var mentionGeneration = 0
    @State private var slashQuery: String?
    @State private var slashHighlight = 0
    @State private var pendingSlash: SlashPayload?
    @State private var pendingSlashInsert: String?
    @State private var slashGeneration = 0
    @State private var pendingPlainInsert: String?
    @State private var plainInsertGeneration = 0
    @State private var pendingFormat: ComposerFormatCommand?
    @State private var formatGeneration = 0
    @State private var formatState = ComposerFormatState()
    @State private var markdownPasteOpen = false
    @State private var markdownParseGeneration = 0
    @State private var markdownPlainGeneration = 0
    @State private var isDraftingReply = false
    @State private var draftReplyError: String?
    @State private var fileDropTargeted = false

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if !caption.isEmpty {
                Text(caption)
                    .font(.caption)
                    .foregroundStyle(.tertiary)
            }
            if !attachments.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 10) {
                        ForEach(attachments) { attachment in
                            FileChip(attachment: attachment, fillsAvailableWidth: false)
                                .padding(.top, 8)
                                .padding(.trailing, 8)
                                .overlay(alignment: .topTrailing) {
                                    Button {
                                        attachments.removeAll { $0.id == attachment.id }
                                    } label: {
                                        Image(systemName: "xmark.circle.fill")
                                            .font(.system(size: 14))
                                            .symbolRenderingMode(.palette)
                                            .foregroundStyle(.secondary, Color(nsColor: .windowBackgroundColor))
                                    }
                                    .buttonStyle(.plain)
                                    .disabled(isSending)
                                }
                        }
                    }
                }
            }
            if !pendingLabels.isEmpty {
                HStack(spacing: 6) {
                        ForEach(pendingLabels, id: \.name) { label in
                        HStack(spacing: 4) {
                            LabelTagIcon(label: label, size: 9)
                            Text(label.name)
                            Button {
                                pendingLabels.removeAll { $0.name.lowercased() == label.name.lowercased() }
                            } label: {
                                Image(systemName: "xmark")
                                    .font(.system(size: 9, weight: .bold))
                            }
                            .buttonStyle(.plain)
                        }
                        .font(.caption)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 4)
                        .background(.quaternary.opacity(0.7), in: Capsule())
                    }
                }
            }
            HStack(alignment: .bottom, spacing: 8) {
                VStack(alignment: .leading, spacing: 6) {
                    ComposerFormatBar(
                        state: formatState,
                        onCommand: issueFormat,
                        showsAttach: showsAttach,
                        attachHelp: "Attach (\(preferences.hotkeys.display(for: .attachFile)))",
                        onAttach: onAttach,
                        showsDraftReply: onDraftReply != nil,
                        isDraftingReply: isDraftingReply,
                        draftReplyEnabled: ReplyDraftGenerator.isAvailable,
                        draftReplyHelp: ReplyDraftGenerator.availabilityHelp,
                        onDraftReply: { Task { await runDraftReply() } }
                    )
                    .disabled(isSending)
                    if let draftReplyError {
                        Text(draftReplyError)
                            .font(.caption)
                            .foregroundStyle(.red)
                    }
                    if showsMergeTagBar {
                        mergeTagBar
                    }
                    GrowingComposerText(
                        text: $draft,
                        focused: composerFocused,
                        maxHeight: maxEditorHeight,
                        hotkeys: preferences.hotkeys,
                        fileDropEnabled: canDropFiles,
                        onFileDropTargeted: { fileDropTargeted = $0 },
                        onFilesDropped: { attachDroppedFiles($0) },
                        mentionOpen: mentionQuery != nil && !mentionMatches.isEmpty,
                        pendingMention: pendingMention,
                        mentionGeneration: mentionGeneration,
                        slashOpen: slashMenuOpen,
                        pendingSlash: pendingSlash,
                        pendingSlashInsert: pendingSlashInsert,
                        slashGeneration: slashGeneration,
                        pendingPlainInsert: pendingPlainInsert,
                        plainInsertGeneration: plainInsertGeneration,
                        pendingFormat: pendingFormat,
                        formatGeneration: formatGeneration,
                        onHeightChange: { editorHeight = max(20, $0) },
                        onSend: onSend,
                        onMentionQuery: { query in
                            mentionQuery = query
                            mentionHighlight = 0
                            if query != nil { slashQuery = nil }
                        },
                        onMentionCommit: commitMention,
                        onMentionMove: { delta in
                            guard !mentionMatches.isEmpty else { return }
                            mentionHighlight = min(
                                mentionMatches.count - 1,
                                max(0, mentionHighlight + delta)
                            )
                        },
                        onMentionInserted: { person, body, applied in
                            draft = body
                            pendingMention = nil
                            mentionQuery = nil
                            if applied {
                                onMentionAdded?(person)
                            }
                        },
                        onSlashQuery: { query in
                            guard slashEnabled else {
                                slashQuery = nil
                                return
                            }
                            slashQuery = query
                            slashHighlight = 0
                            if query != nil { mentionQuery = nil }
                        },
                        onSlashCommit: commitSlash,
                        onSlashMove: { delta in
                            guard !slashMatches.isEmpty else { return }
                            slashHighlight = min(
                                slashMatches.count - 1,
                                max(0, slashHighlight + delta)
                            )
                        },
                        onSlashApplied: { payload, body in
                            draft = body
                            pendingSlash = nil
                            pendingSlashInsert = nil
                            slashQuery = nil
                            applySlashEffect(payload)
                        },
                        onFormatState: { formatState = $0 },
                        markdownPasteOpen: markdownPasteOpen,
                        markdownParseGeneration: markdownParseGeneration,
                        markdownPlainGeneration: markdownPlainGeneration,
                        onMarkdownPastePrompt: { markdownPasteOpen = $0 },
                        onMarkdownPasteParse: {
                            markdownPasteOpen = false
                            markdownParseGeneration += 1
                        },
                        onMarkdownPastePlain: {
                            markdownPasteOpen = false
                            markdownPlainGeneration += 1
                        }
                    )
                    .frame(height: min(editorHeight, maxEditorHeight))
                    .disabled(isSending)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 5)
                    .background(.quaternary.opacity(0.5), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                    .overlay(alignment: .topLeading) {
                        ComposerPopupAnchor(
                            isOpen: mentionQuery != nil && !mentionMatches.isEmpty,
                            contentID: mentionMatches.map(\.email).joined(separator: ",") + ":\(mentionHighlight)",
                            minWidth: 320,
                            content: MentionPickerContent(
                                people: mentionMatches,
                                highlight: mentionHighlight,
                                onPick: { insertMention($0) }
                            )
                        )
                        .frame(width: 1, height: 1)
                        .allowsHitTesting(false)
                    }
                    .overlay(alignment: .topLeading) {
                        ComposerPopupAnchor(
                            isOpen: slashMenuOpen,
                            contentID: slashMatches.map(\.id).joined(separator: ",") + ":\(slashHighlight)",
                            minWidth: 320,
                            content: SlashPickerContent(
                                items: slashMatches,
                                highlight: slashHighlight,
                                onPick: { insertSlash($0) }
                            )
                        )
                        .frame(width: 1, height: 1)
                        .allowsHitTesting(false)
                    }
                    .overlay(alignment: .topLeading) {
                        ComposerPopupAnchor(
                            isOpen: markdownPasteOpen,
                            contentID: markdownPasteOpen ? "markdown-paste" : "",
                            minWidth: 280,
                            content: MarkdownPastePromptContent(
                                onParse: {
                                    markdownPasteOpen = false
                                    markdownParseGeneration += 1
                                },
                                onPlain: {
                                    markdownPasteOpen = false
                                    markdownPlainGeneration += 1
                                }
                            )
                        )
                        .frame(width: 1, height: 1)
                        .allowsHitTesting(false)
                    }
                }
                .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
                if isSending {
                    ProgressView()
                        .controlSize(.small)
                        .frame(width: 72, height: 24)
                } else if showsSend {
                    Button("Send", action: onSend)
                        .buttonStyle(.borderedProminent)
                        .disabled((MailComposeHTML.isBlank(draft) && attachments.isEmpty) || isDraftingReply)
                }
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
        .frame(minWidth: 0)
        .background { OpaqueWindowFill() }
        .overlay {
            if fileDropTargeted {
                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .strokeBorder(Color.accentColor, style: StrokeStyle(lineWidth: 2, dash: [7, 4]))
                    .background(Color.accentColor.opacity(0.08), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                    .allowsHitTesting(false)
            }
        }
        .dropDestination(for: URL.self) { urls, _ in
            guard canDropFiles else { return false }
            return attachDroppedFiles(urls)
        } isTargeted: { hovering in
            fileDropTargeted = hovering && canDropFiles
        }
    }

    private var canDropFiles: Bool {
        showsAttach && !isSending
    }

    @discardableResult
    private func attachDroppedFiles(_ urls: [URL]) -> Bool {
        let imported = ComposeFileStore.importFileURLs(urls)
        guard !imported.isEmpty else { return false }
        attachments.append(contentsOf: imported)
        return true
    }

    private var mentionMatches: [Person] {
        guard let mentionQuery else { return [] }
        return PersonSearch.mentionMatches(query: mentionQuery, people: mentionPeople)
    }

    private var slashMatches: [SlashMenuItem] {
        guard slashEnabled, let slashQuery else { return [] }
        return SlashCatalog.items(
            query: slashQuery,
            people: quotePeople.isEmpty ? mentionPeople : quotePeople,
            labels: gmailLabels,
            snippets: preferences.slashSnippets,
            quoteAvailable: quotedBody != nil,
            draftReplyAvailable: onDraftReply != nil && ReplyDraftGenerator.isAvailable
        )
    }

    private var slashMenuOpen: Bool {
        slashEnabled && slashQuery != nil && !slashMatches.isEmpty
    }

    private func commitMention() {
        guard mentionMatches.indices.contains(mentionHighlight) else { return }
        insertMention(mentionMatches[mentionHighlight])
    }

    private func insertMention(_ person: Person) {
        pendingMention = person
        mentionGeneration += 1
    }

    private func commitSlash() {
        guard slashMatches.indices.contains(slashHighlight) else { return }
        insertSlash(slashMatches[slashHighlight])
    }

    private func insertSlash(_ item: SlashMenuItem) {
        guard SlashCatalog.canCommit(item) else { return }
        var payload = item.payload
        switch payload {
        case .quoteLast:
            pendingSlashInsert = quotedBody?(nil)
        case .quote(let email):
            pendingSlashInsert = quotedBody?(email)
            payload = .quoteLast
        case .snippet(let html):
            pendingSlashInsert = SnippetMerge.expand(html, context: mergeContext)
        default:
            pendingSlashInsert = nil
        }
        pendingSlash = payload
        slashGeneration += 1
    }

    private func applySlashEffect(_ payload: SlashPayload) {
        switch payload {
        case .solo(let person):
            onSolo?(person)
        case .all:
            onReplyAllSlash?()
        case .label(let label):
            let name = label.name.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !name.isEmpty else { return }
            if !pendingLabels.contains(where: { $0.name.lowercased() == name.lowercased() }) {
                pendingLabels.append(label)
            }
        case .draftReply:
            Task { await runDraftReply() }
        default:
            break
        }
    }

    private func runDraftReply() async {
        guard let onDraftReply, !isDraftingReply else { return }
        isDraftingReply = true
        draftReplyError = nil
        defer { isDraftingReply = false }
        do {
            draft = try await onDraftReply()
            composerFocused.wrappedValue = true
        } catch {
            draftReplyError = error.localizedDescription
        }
    }

    private func issueFormat(_ command: ComposerFormatCommand) {
        pendingFormat = command
        formatGeneration += 1
    }

    private var mergeTagBar: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                ForEach(SnippetMerge.insertTokens, id: \.token) { item in
                    Button(item.label) {
                        pendingPlainInsert = "{{\(item.token)}}"
                        plainInsertGeneration += 1
                    }
                    .buttonStyle(.borderless)
                    .font(.caption)
                    .padding(.horizontal, 8)
                    .padding(.vertical, 4)
                    .background(.quaternary.opacity(0.7), in: Capsule())
                }
            }
        }
        .help("Insert a merge tag. It fills from the To person when you run the snippet.")
    }
}

private struct ComposerFormatBar: View {
    var state: ComposerFormatState
    var onCommand: (ComposerFormatCommand) -> Void
    var showsAttach: Bool = false
    var attachHelp: String = "Attach"
    var onAttach: (() -> Void)? = nil
    var showsDraftReply: Bool = false
    var isDraftingReply: Bool = false
    var draftReplyEnabled: Bool = true
    var draftReplyHelp: String = ""
    var onDraftReply: (() -> Void)? = nil
    @State private var showingSize = false
    @State private var showingTextColor = false
    @State private var showingHighlight = false
    @State private var showingPresets = false

    private enum SizeOption: CaseIterable, Identifiable {
        case body, h1, h2, h3

        var id: Self { self }

        var block: MailTextBlock {
            switch self {
            case .body: .body
            case .h1: .h1
            case .h2: .h2
            case .h3: .h3
            }
        }

        var title: String {
            switch self {
            case .body: "Default"
            case .h1: "Title"
            case .h2: "Heading"
            case .h3: "Subheading"
            }
        }
    }

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 2) {
            if showsAttach {
                formatButton("paperclip", active: false, help: attachHelp) {
                    onAttach?()
                }
            }
            if showsDraftReply {
                Button {
                    onDraftReply?()
                } label: {
                    if isDraftingReply {
                        ProgressView()
                            .controlSize(.small)
                            .frame(width: 22, height: 22)
                    } else {
                        Image(systemName: "apple.intelligence")
                            .font(.system(size: 12, weight: .regular))
                            .frame(width: 22, height: 22)
                            .foregroundStyle(Color.secondary)
                    }
                }
                .buttonStyle(.borderless)
                .help(draftReplyHelp)
                .disabled(isDraftingReply || !draftReplyEnabled)
            }
            if showsAttach || showsDraftReply {
                Divider().frame(height: 14)
            }
            formatButton("bold", active: state.bold, help: "Bold (⌘B)") {
                onCommand(.toggleBold)
            }
            formatButton("italic", active: state.italic, help: "Italic (⌘I)") {
                onCommand(.toggleItalic)
            }
            formatButton("underline", active: state.underline, help: "Underline (⌘U)") {
                onCommand(.toggleUnderline)
            }
            Divider().frame(height: 14)
            formatButton("textformat.size", active: showingSize || headingActive, help: "Text size") {
                open(.size)
            }
            .popover(isPresented: $showingSize, arrowEdge: .bottom) {
                optionList(SizeOption.allCases.map { ($0.title, $0.block == state.block) }) { index in
                    onCommand(.applyBlock(SizeOption.allCases[index].block))
                    showingSize = false
                }
            }
            formatButton("text.quote", active: state.block == .quote, help: "Quote") {
                onCommand(.quote)
            }
            formatButton("chevron.left.forwardslash.chevron.right", active: state.block == .pre, help: "Code block") {
                onCommand(.codeBlock)
            }
            Divider().frame(height: 14)
            formatButton("character", active: showingTextColor, help: "Text color") {
                open(.textColor)
            }
            .popover(isPresented: $showingTextColor, arrowEdge: .bottom) {
                swatchGrid(MailComposeHTML.textSwatches) { color in
                    onCommand(.foregroundHex(color?.mailHex))
                    showingTextColor = false
                }
                .padding(10)
            }
            formatButton("highlighter", active: showingHighlight, help: "Highlight") {
                open(.highlight)
            }
            .popover(isPresented: $showingHighlight, arrowEdge: .bottom) {
                swatchGrid(MailComposeHTML.fillSwatches) { color in
                    onCommand(.backgroundHex(color?.mailHex))
                    showingHighlight = false
                }
                .padding(10)
            }
            formatButton("paintpalette", active: showingPresets, help: "Presets") {
                open(.presets)
            }
            .popover(isPresented: $showingPresets, arrowEdge: .bottom) {
                optionList(ComposeColorPreset.allCases.map { ($0.title, false) }) { index in
                    onCommand(.preset(ComposeColorPreset.allCases[index]))
                    showingPresets = false
                }
            }
            }
        }
        .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
    }

    private enum PopoverKind {
        case size, textColor, highlight, presets
    }

    private func open(_ kind: PopoverKind) {
        showingSize = kind == .size && !showingSize
        showingTextColor = kind == .textColor && !showingTextColor
        showingHighlight = kind == .highlight && !showingHighlight
        showingPresets = kind == .presets && !showingPresets
    }

    private var headingActive: Bool {
        state.block == .h1 || state.block == .h2 || state.block == .h3
    }

    private func optionList(
        _ items: [(String, Bool)],
        onPick: @escaping (Int) -> Void
    ) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            ForEach(Array(items.enumerated()), id: \.offset) { index, item in
                Button {
                    onPick(index)
                } label: {
                    HStack {
                        Text(item.0)
                        Spacer(minLength: 12)
                        if item.1 {
                            Image(systemName: "checkmark")
                        }
                    }
                    .font(.caption)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 8)
                    .padding(.vertical, 5)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        }
        .frame(minWidth: 140)
        .padding(6)
    }

    private func formatButton(_ symbol: String, active: Bool, help: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.system(size: 12, weight: active ? .semibold : .regular))
                .frame(width: 22, height: 22)
                .foregroundStyle(active ? Color.accentColor : Color.secondary)
        }
        .buttonStyle(.borderless)
        .help(help)
    }

    private func swatchGrid(_ colors: [NSColor?], onPick: @escaping (NSColor?) -> Void) -> some View {
        HStack(spacing: 6) {
            ForEach(Array(colors.enumerated()), id: \.offset) { _, color in
                Button {
                    onPick(color)
                } label: {
                    Circle()
                        .fill(color.map { Color(nsColor: $0) } ?? Color.clear)
                        .frame(width: 18, height: 18)
                        .overlay {
                            Circle().strokeBorder(Color.secondary.opacity(0.4), lineWidth: 1)
                        }
                        .overlay {
                            if color == nil {
                                Image(systemName: "slash.circle")
                                    .font(.system(size: 11))
                                    .foregroundStyle(.secondary)
                            }
                        }
                }
                .buttonStyle(.plain)
            }
        }
    }
}

private struct MentionPickerContent: View {
    var people: [Person]
    var highlight: Int
    var onPick: (Person) -> Void

    var body: some View {
        PersonTypeahead(
            people: people,
            highlight: highlight,
            elevated: true,
            onPick: onPick
        )
        .frame(width: 320)
        .fixedSize(horizontal: false, vertical: true)
    }
}

private struct MarkdownPastePromptContent: View {
    var onParse: () -> Void
    var onPlain: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Parse markdown?")
                .font(.callout.weight(.semibold))
            Text("The pasted text looks like markdown.")
                .font(.caption)
                .foregroundStyle(.secondary)
            HStack(spacing: 8) {
                Button("Parse", action: onParse)
                    .buttonStyle(.borderedProminent)
                    .controlSize(.small)
                Button("Paste as text", action: onPlain)
                    .buttonStyle(.bordered)
                    .controlSize(.small)
            }
            Text("↩ Parse   Esc Paste as text")
                .font(.caption2)
                .foregroundStyle(.tertiary)
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(.background)
        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
        .overlay {
            RoundedRectangle(cornerRadius: 8, style: .continuous)
                .strokeBorder(Color.primary.opacity(0.08))
        }
        .shadow(color: Color.black.opacity(0.22), radius: 14, y: 6)
    }
}
