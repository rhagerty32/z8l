import AppKit
import SwiftUI
import UniformTypeIdentifiers
import WebKit

struct SignatureSettingsView: View {
    @Environment(AppPreferences.self) private var preferences
    @Environment(AppState.self) private var appState
    @State private var selectedID: UUID?
    @State private var dropTargeted = false
    @State private var note = ""
    @State private var htmlDraft = ""
    @State private var pickingImage = false
    @State private var pickingCellID: UUID?

    var body: some View {
        @Bindable var preferences = preferences
        VStack(spacing: 0) {
            toolbar
            Divider()
            Group {
                if preferences.signature.mode == .html {
                    htmlEditor
                } else {
                    visualEditor
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            Divider()
            previewBar
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color(nsColor: .windowBackgroundColor))
        .onAppear {
            htmlDraft = preferences.signature.htmlSource
            if selectedID == nil {
                selectedID = preferences.signature.blocks.first?.id
            }
        }
        .onChange(of: preferences.signature.mode) { _, mode in
            if mode == .html, htmlDraft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                htmlDraft = preferences.signature.compiledHTML()
                preferences.signature.htmlSource = htmlDraft
            }
        }
        .fileImporter(
            isPresented: $pickingImage,
            allowedContentTypes: [.image],
            allowsMultipleSelection: false
        ) { result in
            if case .success(let urls) = result, let url = urls.first, let data = SignatureHTML.ingestImage(from: url) {
                applyImage(data)
            }
        }
    }

    private var selected: Binding<SignatureBlock>? {
        @Bindable var preferences = preferences
        guard let selectedID, let index = preferences.signature.blocks.firstIndex(where: { $0.id == selectedID }) else {
            return nil
        }
        return $preferences.signature.blocks[index]
    }

    private var toolbar: some View {
        @Bindable var preferences = preferences
        return VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 16) {
                Toggle("Use signature", isOn: $preferences.signature.enabled)
                    .toggleStyle(.switch)
                    .fixedSize()
                Toggle("New messages", isOn: $preferences.signature.onNewMessages)
                    .disabled(!preferences.signature.enabled)
                    .fixedSize()
                Toggle("Replies", isOn: $preferences.signature.onReplies)
                    .disabled(!preferences.signature.enabled)
                    .fixedSize()
                Spacer(minLength: 12)
                Picker("Editor", selection: $preferences.signature.mode) {
                    ForEach(SignatureEditorMode.allCases) { mode in
                        Text(mode.title).tag(mode)
                    }
                }
                .pickerStyle(.segmented)
                .labelsHidden()
                .frame(width: 168)
            }
            HStack(spacing: 8) {
                Menu("Templates") {
                    ForEach(SignatureTemplate.allCases) { template in
                        Button(template.title) {
                            preferences.signature.applyTemplate(template, person: accountPerson)
                            selectedID = preferences.signature.blocks.first?.id
                            note = "Applied \(template.title.lowercased())."
                        }
                    }
                }
                Button("Fill from account") {
                    preferences.signature = preferences.signature.applying(person: accountPerson)
                    note = "Filled from \(accountPerson.email)."
                }
                Button("Paste HTML") {
                    pasteHTML()
                }
                Spacer(minLength: 8)
                Button("Copy HTML") {
                    NSPasteboard.general.clearContents()
                    NSPasteboard.general.setString(preferences.signature.wrappedHTML(), forType: .html)
                    NSPasteboard.general.setString(preferences.signature.compiledHTML(), forType: .string)
                    note = "Copied signature HTML."
                }
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .controlSize(.regular)
    }

    private var visualEditor: some View {
        HStack(spacing: 0) {
            palette
                .frame(width: 176)
            Divider()
            canvas
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            Divider()
            inspector
                .frame(width: 292)
        }
    }

    private var palette: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("Blocks")
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)
                .padding(.horizontal, 12)
                .padding(.top, 12)
                .padding(.bottom, 8)
            ScrollView {
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(SignatureBlockKind.allCases) { kind in
                        Button {
                            addBlock(kind)
                        } label: {
                            Label(kind.title, systemImage: kind.systemImage)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .padding(.horizontal, 8)
                                .padding(.vertical, 7)
                                .background(.quaternary.opacity(0.45), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                        }
                        .buttonStyle(.plain)
                        .draggable(kind.dragToken)
                        .help("Click to add, or drag onto the canvas")
                    }
                }
                .padding(.horizontal, 12)
            }
            Text("Drop images on the canvas or an image block.")
                .font(.caption)
                .foregroundStyle(.tertiary)
                .fixedSize(horizontal: false, vertical: true)
                .padding(12)
        }
    }

    private var canvas: some View {
        @Bindable var preferences = preferences
        return VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("Layout")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.secondary)
                Spacer()
                if dropTargeted {
                    Text("Drop to add")
                        .font(.caption)
                        .foregroundStyle(.tint)
                }
            }
            .padding(.horizontal, 12)
            .padding(.top, 12)
            List {
                ForEach(preferences.signature.blocks) { block in
                    canvasRow(block)
                        .listRowInsets(EdgeInsets(top: 4, leading: 12, bottom: 4, trailing: 12))
                        .listRowSeparator(.hidden)
                        .listRowBackground(Color.clear)
                }
                .onMove(perform: moveBlocks)
            }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
        }
        .background(dropTargeted ? Color.accentColor.opacity(0.08) : Color(nsColor: .controlBackgroundColor))
        .onDrop(of: [.image, .fileURL, .png, .jpeg, .tiff, .webP, .utf8PlainText], isTargeted: $dropTargeted) { providers in
            handleCanvasDrop(providers)
        }
    }

    private func canvasRow(_ block: SignatureBlock) -> some View {
        let selected = block.id == selectedID
        return HStack(alignment: .center, spacing: 10) {
            Image(systemName: "line.3.horizontal")
                .foregroundStyle(.tertiary)
                .frame(width: 12)
            Image(systemName: block.kind.systemImage)
                .foregroundStyle(.secondary)
                .frame(width: 16)
            VStack(alignment: .leading, spacing: 6) {
                Text(block.kind.title)
                    .font(.caption.weight(.semibold))
                if showsCanvasPreview(block.kind) {
                    canvasPreview(block)
                } else if block.canvasTitle != block.kind.title {
                    Text(block.canvasTitle)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(2)
                }
            }
            Spacer(minLength: 0)
        }
        .padding(10)
        .background(
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .fill(Color(nsColor: .textBackgroundColor))
        )
        .overlay {
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .strokeBorder(selected ? Color.accentColor : Color.primary.opacity(0.08), lineWidth: selected ? 2 : 1)
        }
        .contentShape(Rectangle())
        .onTapGesture { selectedID = block.id }
        .contextMenu {
            Button("Duplicate") { duplicate(block.id) }
            Button("Move up") { nudge(block.id, by: -1) }
            Button("Move down") { nudge(block.id, by: 1) }
            Divider()
            Button("Delete", role: .destructive) { remove(block.id) }
        }
    }

    private func showsCanvasPreview(_ kind: SignatureBlockKind) -> Bool {
        kind == .image || kind == .grid || kind == .html
    }

    @ViewBuilder
    private func canvasPreview(_ block: SignatureBlock) -> some View {
        switch block.kind {
        case .image:
            if let data = block.imageData, let image = NSImage(data: data) {
                Image(nsImage: image)
                    .resizable()
                    .scaledToFit()
                    .frame(maxWidth: CGFloat(min(block.imageWidth, 220)), maxHeight: 80)
                    .clipShape(RoundedRectangle(cornerRadius: CGFloat(block.imageRadius), style: .continuous))
            } else {
                dashedDrop("Drop logo, photo, or banner")
            }
        case .grid:
            HStack(alignment: .top, spacing: 8) {
                ForEach(block.cells.prefix(block.columns)) { cell in
                    VStack(alignment: .leading, spacing: 4) {
                        if let data = cell.imageData, let image = NSImage(data: data) {
                            Image(nsImage: image)
                                .resizable()
                                .scaledToFit()
                                .frame(height: 36)
                        }
                        Text(cell.title.isEmpty ? "Column" : cell.title)
                            .font(.caption2.weight(.semibold))
                            .lineLimit(1)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
        case .html:
            Text(block.html)
                .font(.system(.caption2, design: .monospaced))
                .lineLimit(3)
                .foregroundStyle(.secondary)
        default:
            EmptyView()
        }
    }

    private func dashedDrop(_ label: String) -> some View {
        Text(label)
            .font(.caption)
            .foregroundStyle(.tertiary)
            .frame(maxWidth: .infinity, minHeight: 44)
            .overlay {
                RoundedRectangle(cornerRadius: 8, style: .continuous)
                    .strokeBorder(style: StrokeStyle(lineWidth: 1, dash: [5, 4]))
                    .foregroundStyle(.tertiary)
            }
    }

    private var inspector: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Text("Inspector")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.secondary)
                themeInspector
                if let selected {
                    Divider()
                    blockInspector(selected)
                } else {
                    Text("Select a block to edit it.")
                        .foregroundStyle(.secondary)
                }
            }
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .background(Color(nsColor: .windowBackgroundColor))
    }

    private var themeInspector: some View {
        @Bindable var preferences = preferences
        return VStack(alignment: .leading, spacing: 10) {
            Text("Theme")
                .font(.subheadline.weight(.semibold))
            Picker("Font", selection: $preferences.signature.font) {
                ForEach(SignatureFont.allCases) { font in
                    Text(font.title).tag(font)
                }
            }
            Stepper("Base size \(preferences.signature.fontSize)px", value: $preferences.signature.fontSize, in: 10...22)
            colorField("Text", hex: $preferences.signature.textColor)
            colorField("Accent", hex: $preferences.signature.accentHex)
        }
    }

    @ViewBuilder
    private func blockInspector(_ block: Binding<SignatureBlock>) -> some View {
        HStack {
            Text(block.wrappedValue.kind.title)
                .font(.subheadline.weight(.semibold))
            Spacer()
            Button("Delete", role: .destructive) {
                remove(block.wrappedValue.id)
            }
        }
        switch block.wrappedValue.kind {
        case .text:
            Picker("Role", selection: block.role) {
                ForEach(SignatureTextRole.allCases) { role in
                    Text(role.title).tag(role)
                }
            }
            TextField("Text", text: block.text, axis: .vertical)
                .lineLimit(2...6)
            textStyleControls(block)
            TextField("Link URL", text: block.link)
        case .image:
            Button("Choose image…") { pickingImage = true }
            Text("Or drop a file on this block / the canvas.")
                .font(.caption)
                .foregroundStyle(.secondary)
            Stepper("Width \(block.wrappedValue.imageWidth)px", value: block.imageWidth, in: 32...640, step: 8)
            Stepper("Radius \(block.wrappedValue.imageRadius)px", value: block.imageRadius, in: 0...80)
            TextField("Alt text", text: block.imageAlt)
            TextField("Link URL", text: block.imageLink)
            Picker("Align", selection: block.align) {
                ForEach(SignatureAlign.allCases) { Text($0.title).tag($0) }
            }
            .pickerStyle(.segmented)
        case .contact:
            Picker("Layout", selection: block.contactLayout) {
                ForEach(SignatureContactLayout.allCases) { Text($0.title).tag($0) }
            }
            .pickerStyle(.segmented)
            Toggle("Field labels", isOn: block.contactShowLabels)
            TextField("Inline separator", text: block.contactSeparator)
            ForEach(block.wrappedValue.contactFields.indices, id: \.self) { index in
                let field = Binding(
                    get: { block.wrappedValue.contactFields[index] },
                    set: { block.wrappedValue.contactFields[index] = $0 }
                )
                VStack(alignment: .leading, spacing: 4) {
                    Toggle(field.wrappedValue.kind.title, isOn: field.enabled)
                    TextField(field.wrappedValue.kind.title, text: field.value)
                }
            }
            Button("Add custom field") {
                block.wrappedValue.contactFields.append(SignatureContactField(kind: .custom, value: ""))
            }
        case .grid:
            Stepper(
                "Columns \(block.wrappedValue.columns)",
                value: Binding(
                    get: { block.wrappedValue.columns },
                    set: { block.wrappedValue.setColumnCount($0) }
                ),
                in: 2...4
            )
            Stepper("Gap \(block.wrappedValue.gridGap)px", value: block.gridGap, in: 4...40)
            ForEach(Array(block.wrappedValue.cells.enumerated()), id: \.element.id) { index, _ in
                gridCellInspector(block, index: index)
            }
        case .divider:
            colorField("Color", hex: block.dividerColor)
            Stepper("Thickness \(block.wrappedValue.dividerThickness)px", value: block.dividerThickness, in: 1...8)
            Stepper("Width \(block.wrappedValue.dividerWidthPercent)%", value: block.dividerWidthPercent, in: 10...100, step: 5)
            Picker("Style", selection: block.dividerStyle) {
                ForEach(SignatureDividerStyle.allCases) { Text($0.title).tag($0) }
            }
        case .spacer:
            Stepper("Height \(block.wrappedValue.spacerHeight)px", value: block.spacerHeight, in: 4...64)
        case .social:
            ForEach(block.wrappedValue.socialLinks.indices, id: \.self) { index in
                let link = Binding(
                    get: { block.wrappedValue.socialLinks[index] },
                    set: { block.wrappedValue.socialLinks[index] = $0 }
                )
                HStack {
                    Picker("Network", selection: link.network) {
                        ForEach(SignatureSocialNetwork.allCases) { Text($0.title).tag($0) }
                    }
                    .labelsHidden()
                    TextField("https://", text: link.url)
                }
            }
            Button("Add link") {
                block.wrappedValue.socialLinks.append(SignatureSocialLink(network: .website))
            }
        case .button:
            TextField("Label", text: block.buttonLabel)
            TextField("URL", text: block.buttonURL)
            colorField("Fill", hex: block.buttonFill)
            colorField("Text", hex: block.buttonTextColor)
            Stepper("Radius \(block.wrappedValue.buttonRadius)px", value: block.buttonRadius, in: 0...24)
            Toggle("Bold", isOn: block.bold)
        case .disclaimer:
            TextField("Disclaimer", text: block.text, axis: .vertical)
                .lineLimit(3...8)
            Stepper("Size \(block.wrappedValue.fontSize)px", value: block.fontSize, in: 9...14)
            colorField("Color", hex: block.colorHex)
        case .html:
            TextEditor(text: block.html)
                .font(.system(.body, design: .monospaced))
                .frame(minHeight: 140)
        }
        HStack {
            Button("Up") { nudge(block.wrappedValue.id, by: -1) }
            Button("Down") { nudge(block.wrappedValue.id, by: 1) }
            Button("Duplicate") { duplicate(block.wrappedValue.id) }
        }
    }

    private func gridCellInspector(_ block: Binding<SignatureBlock>, index: Int) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Column \(index + 1)")
                .font(.caption.weight(.semibold))
            if index < block.wrappedValue.cells.count {
                let cell = Binding {
                    block.wrappedValue.cells[index]
                } set: { block.wrappedValue.cells[index] = $0 }
                if let data = cell.wrappedValue.imageData, let image = NSImage(data: data) {
                    Image(nsImage: image)
                        .resizable()
                        .scaledToFit()
                        .frame(height: 48)
                }
                Button("Image…") {
                    pickingCellID = cell.wrappedValue.id
                    pickingImage = true
                }
                Stepper("Image width \(cell.wrappedValue.imageWidth)px", value: cell.imageWidth, in: 24...240, step: 4)
                TextField("Title", text: cell.title)
                TextField("Subtitle", text: cell.subtitle)
                TextField("Detail", text: cell.detail)
                TextField("Link", text: cell.link)
            }
        }
        .padding(8)
        .background(.quaternary.opacity(0.35), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
    }

    private func textStyleControls(_ block: Binding<SignatureBlock>) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Stepper("Size \(block.wrappedValue.fontSize)px", value: block.fontSize, in: 10...32)
            colorField("Color", hex: block.colorHex)
            HStack {
                Toggle("Bold", isOn: block.bold)
                Toggle("Italic", isOn: block.italic)
                Toggle("Underline", isOn: block.underline)
            }
            Picker("Align", selection: block.align) {
                ForEach(SignatureAlign.allCases) { Text($0.title).tag($0) }
            }
            .pickerStyle(.segmented)
        }
    }

    private func colorField(_ title: String, hex: Binding<String>) -> some View {
        HStack(spacing: 8) {
            Text(title)
                .frame(width: 52, alignment: .leading)
            ColorPicker(title, selection: Binding(
                get: { Color(nsColor: NSColor.fromMailHex(hex.wrappedValue) ?? .labelColor) },
                set: { newColor in
                    hex.wrappedValue = NSColor(newColor).usingColorSpace(.sRGB)?.mailHex ?? hex.wrappedValue
                }
            ), supportsOpacity: false)
            .labelsHidden()
            .frame(width: 28)
            TextField("#000000", text: hex)
                .textFieldStyle(.roundedBorder)
                .font(.system(.caption, design: .monospaced))
        }
    }

    private var htmlEditor: some View {
        @Bindable var preferences = preferences
        return VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("Paste or write email HTML. It’s sent as-is, wrapped so chat bubbles hide it.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                Spacer()
                Button("Apply HTML") {
                    preferences.signature.htmlSource = htmlDraft
                    preferences.signature.mode = .html
                    note = "HTML signature saved."
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 12)
            TextEditor(text: $htmlDraft)
                .font(.system(.body, design: .monospaced))
                .padding(8)
                .onChange(of: htmlDraft) { _, value in
                    preferences.signature.htmlSource = value
                }
        }
        .padding(.bottom, 8)
    }

    private var previewBar: some View {
        @Bindable var preferences = preferences
        return VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text("Inbox preview")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.secondary)
                Text("Recipients see this. Your bubbles do not.")
                    .font(.caption)
                    .foregroundStyle(.tertiary)
                    .lineLimit(1)
                Spacer(minLength: 8)
                if !note.isEmpty {
                    Text(note)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
            }
            SignaturePreviewWebView(html: preferences.signature.wrappedHTML())
                .frame(maxWidth: .infinity)
                .frame(height: 168)
                .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                .overlay {
                    RoundedRectangle(cornerRadius: 8, style: .continuous)
                        .strokeBorder(Color.primary.opacity(0.08))
                }
        }
        .padding(14)
        .background(Color(nsColor: .windowBackgroundColor))
    }

    private var accountPerson: Person {
        if let account = appState.currentAccount {
            var person = appState.store.person(for: account.email)
            if person.name.isEmpty { person.name = account.displayName }
            if person.email.isEmpty { person.email = account.email }
            return person
        }
        return Person.unknown("you@company.com")
    }

    private func addBlock(_ kind: SignatureBlockKind) {
        var block = SignatureBlock(kind: kind)
        if kind == .text, let person = Optional(accountPerson) {
            block.role = .name
            block.text = person.name
            block.bold = true
        }
        preferences.signature.blocks.append(block)
        selectedID = block.id
    }

    private func moveBlocks(from offsets: IndexSet, to offset: Int) {
        preferences.signature.blocks.move(fromOffsets: offsets, toOffset: offset)
    }

    private func nudge(_ id: UUID, by delta: Int) {
        guard let index = preferences.signature.blocks.firstIndex(where: { $0.id == id }) else { return }
        let next = index + delta
        guard preferences.signature.blocks.indices.contains(next) else { return }
        preferences.signature.blocks.swapAt(index, next)
    }

    private func duplicate(_ id: UUID) {
        guard let index = preferences.signature.blocks.firstIndex(where: { $0.id == id }) else { return }
        var copy = preferences.signature.blocks[index]
        copy.id = UUID()
        preferences.signature.blocks.insert(copy, at: index + 1)
        selectedID = copy.id
    }

    private func remove(_ id: UUID) {
        preferences.signature.blocks.removeAll { $0.id == id }
        if selectedID == id {
            selectedID = preferences.signature.blocks.first?.id
        }
    }

    private func pasteHTML() {
        let html = NSPasteboard.general.string(forType: .html)
            ?? NSPasteboard.general.string(forType: .string)
            ?? ""
        let trimmed = html.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else {
            note = "Clipboard is empty."
            return
        }
        htmlDraft = trimmed
        preferences.signature.htmlSource = trimmed
        preferences.signature.mode = .html
        note = "Pasted HTML signature."
    }

    private func applyImage(_ data: Data) {
        if let cellID = pickingCellID,
           let blockIndex = preferences.signature.blocks.firstIndex(where: { $0.cells.contains { $0.id == cellID } }),
           let cellIndex = preferences.signature.blocks[blockIndex].cells.firstIndex(where: { $0.id == cellID })
        {
            preferences.signature.blocks[blockIndex].cells[cellIndex].imageData = data
            pickingCellID = nil
            selectedID = preferences.signature.blocks[blockIndex].id
            return
        }
        if let selectedID,
           let index = preferences.signature.blocks.firstIndex(where: { $0.id == selectedID }),
           preferences.signature.blocks[index].kind == .image
        {
            preferences.signature.blocks[index].imageData = data
            return
        }
        var block = SignatureBlock(kind: .image)
        block.imageData = data
        preferences.signature.blocks.append(block)
        selectedID = block.id
    }

    private func handleCanvasDrop(_ providers: [NSItemProvider]) -> Bool {
        if providers.contains(where: { $0.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) }) {
            for provider in providers {
                _ = provider.loadObject(ofClass: NSString.self) { object, _ in
                    guard let token = object as? String, let kind = SignatureBlockKind.from(dragToken: token) else { return }
                    Task { @MainActor in
                        addBlock(kind)
                    }
                }
            }
            return true
        }
        nonisolated(unsafe) let imageProviders = providers
        Task { @MainActor in
            if let data = await SignatureHTML.ingestImageProviders(imageProviders) {
                applyImage(data)
            }
        }
        return true
    }
}

private struct SignaturePreviewWebView: NSViewRepresentable {
    var html: String

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeNSView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.defaultWebpagePreferences.allowsContentJavaScript = false
        let view = WKWebView(frame: .zero, configuration: config)
        view.setValue(false, forKey: "drawsBackground")
        context.coordinator.load(html, into: view)
        return view
    }

    func updateNSView(_ view: WKWebView, context: Context) {
        context.coordinator.load(html, into: view)
    }

    final class Coordinator {
        private var loaded: String?

        func load(_ html: String, into view: WKWebView) {
            guard loaded != html else { return }
            loaded = html
            let body = html.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                ? "<p style='color:#9ca3af;font:13px/1.4 -apple-system,sans-serif'>Nothing to preview yet.</p>"
                : html
            view.loadHTMLString(
                """
                <!DOCTYPE html><html><head><meta charset="utf-8">
                <style>html,body{margin:0;background:transparent;color:#222}
                body{padding:8px 4px;font:13px/1.45 Arial,Helvetica,sans-serif}</style>
                </head><body>\(body)</body></html>
                """,
                baseURL: nil
            )
        }
    }
}
