import SwiftUI

struct LabelsSettingsView: View {
    @Environment(AppState.self) private var appState
    @Environment(AppPreferences.self) private var preferences
    @State private var filter = ""
    @State private var draft = ""
    @State private var editingID: String?
    @State private var editingName = ""
    @State private var pendingDelete: GmailLabel?
    @State private var recordingID: String?
    @State private var colorPickerID: String?
    @State private var note = ""
    @State private var isBusy = false

    var body: some View {
        Form {
            Section {
                TextField("Filter", text: $filter, prompt: Text("Filter labels"))
            }
            Section {
                if visibleLabels.isEmpty {
                    Text(appState.gmailLabels.isEmpty ? "No labels yet." : "No labels match that filter.")
                        .foregroundStyle(.secondary)
                } else {
                    ForEach(visibleLabels) { label in
                        labelRow(label)
                    }
                }
            } header: {
                Text("Labels")
            } footer: {
                Text("Colors sync with Gmail. Click the shortcut chip to bind a key that toggles the label on the open thread.")
            }
            Section {
                HStack {
                    TextField("New label", text: $draft, prompt: Text("Invoices"))
                        .onSubmit(add)
                    Button("Add", action: add)
                        .disabled(!canAdd || isBusy)
                }
                if !note.isEmpty {
                    Text(note)
                        .foregroundStyle(.secondary)
                }
            }
        }
        .formStyle(.grouped)
        .disabled(isBusy)
        .padding()
        .background {
            if let recordingID {
                HotkeyCaptureMonitor(
                    onChord: { assign($0, to: recordingID) },
                    onCancel: stopRecording,
                    onReset: { clearShortcut(recordingID) }
                )
            }
        }
        .task {
            await appState.refreshUserLabels()
        }
        .onDisappear {
            stopRecording()
        }
        .confirmationDialog(
            "Delete “\(pendingDelete?.name ?? "")”?",
            isPresented: Binding(
                get: { pendingDelete != nil },
                set: { if !$0 { pendingDelete = nil } }
            ),
            titleVisibility: .visible
        ) {
            Button("Delete Label", role: .destructive) {
                if let pendingDelete {
                    Task { await delete(pendingDelete) }
                }
            }
            Button("Cancel", role: .cancel) {
                pendingDelete = nil
            }
        } message: {
            Text("Gmail removes the label from every conversation that has it. The mail itself stays.")
        }
    }

    private var visibleLabels: [GmailLabel] {
        let query = filter.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if query.isEmpty { return appState.gmailLabels }
        return appState.gmailLabels.filter { $0.name.lowercased().contains(query) }
    }

    private var canAdd: Bool {
        !Self.normalized(draft).isEmpty
    }

    @ViewBuilder
    private func labelRow(_ label: GmailLabel) -> some View {
        if editingID == label.id {
            HStack {
                TextField("Name", text: $editingName)
                    .onSubmit { Task { await saveRename(label) } }
                Button("Save") {
                    Task { await saveRename(label) }
                }
                .disabled(Self.normalized(editingName).isEmpty)
                Button("Cancel") {
                    editingID = nil
                    editingName = ""
                }
            }
        } else {
            HStack(spacing: 8) {
                colorMenu(for: label)
                Text(label.name)
                Spacer()
                shortcutChip(for: label)
                Button("Rename") {
                    editingID = label.id
                    editingName = label.name
                    note = ""
                }
                Button("Delete", role: .destructive) {
                    pendingDelete = label
                }
            }
            .contextMenu {
                Button("Rename") {
                    editingID = label.id
                    editingName = label.name
                }
                Button("Record Shortcut") {
                    beginRecording(label)
                }
                Button("Clear Shortcut") {
                    clearShortcut(label.id)
                }
                Button("Delete", role: .destructive) {
                    pendingDelete = label
                }
            }
        }
    }

    private func colorMenu(for label: GmailLabel) -> some View {
        Button {
            colorPickerID = colorPickerID == label.id ? nil : label.id
        } label: {
            Image(systemName: "tag.fill")
                .foregroundStyle(label.swatchColor)
                .frame(width: 18, height: 18)
        }
        .buttonStyle(.plain)
        .help("Label color")
        .popover(
            isPresented: Binding(
                get: { colorPickerID == label.id },
                set: { if !$0 { colorPickerID = nil } }
            ),
            arrowEdge: .bottom
        ) {
            LabelColorPicker(selected: label.color) { color in
                colorPickerID = nil
                Task { await setColor(label, color: color) }
            }
        }
    }

    private func shortcutChip(for label: GmailLabel) -> some View {
        let recording = recordingID == label.id
        return Button {
            beginRecording(label)
        } label: {
            Text(recording ? "Type shortcut" : preferences.displayLabelHotkey(for: label.id))
                .font(.caption.monospaced())
                .foregroundStyle(recording ? Color.accentColor : Color.secondary)
                .padding(.horizontal, 7)
                .padding(.vertical, 3)
                .background(
                    Color.primary.opacity(recording ? 0.08 : 0.05),
                    in: RoundedRectangle(cornerRadius: 6, style: .continuous)
                )
        }
        .buttonStyle(.plain)
        .help("Shortcut that toggles this label on the selected thread")
    }

    private func add() {
        let name = Self.normalized(draft)
        guard !name.isEmpty else { return }
        Task {
            isBusy = true
            defer { isBusy = false }
            do {
                try await appState.createUserLabel(named: name)
                draft = ""
                note = "Added “\(name)”."
            } catch {
                note = error.localizedDescription
            }
        }
    }

    private func saveRename(_ label: GmailLabel) async {
        let name = Self.normalized(editingName)
        guard !name.isEmpty else { return }
        if name == label.name {
            editingID = nil
            return
        }
        isBusy = true
        defer { isBusy = false }
        do {
            try await appState.renameUserLabel(id: label.id, to: name)
            editingID = nil
            editingName = ""
            note = "Renamed to “\(name)”."
        } catch {
            note = error.localizedDescription
        }
    }

    private func setColor(_ label: GmailLabel, color: GmailLabelColor?) async {
        isBusy = true
        defer { isBusy = false }
        do {
            try await appState.setUserLabelColor(id: label.id, color: color)
            note = ""
        } catch {
            note = error.localizedDescription
        }
    }

    private func delete(_ label: GmailLabel) async {
        pendingDelete = nil
        isBusy = true
        defer { isBusy = false }
        do {
            try await appState.deleteUserLabel(id: label.id)
            if editingID == label.id {
                editingID = nil
                editingName = ""
            }
            note = "Deleted “\(label.name)”."
        } catch {
            note = error.localizedDescription
        }
    }

    private func beginRecording(_ label: GmailLabel) {
        recordingID = label.id
        HotkeyRecording.isActive = true
        note = "Type a shortcut for \(label.name)."
    }

    private func assign(_ chord: HotkeyChord, to labelID: String) {
        let displaced = preferences.assignLabelHotkey(chord, to: labelID)
        if let displaced {
            note = "\(displaced.title) was cleared because it used \(chord.display)."
        } else {
            note = ""
        }
        stopRecording()
    }

    private func clearShortcut(_ labelID: String) {
        preferences.clearLabelHotkey(labelID)
        note = "Cleared the label shortcut."
        stopRecording()
    }

    private func stopRecording() {
        recordingID = nil
        HotkeyRecording.isActive = false
    }

    private static func normalized(_ value: String) -> String {
        value.trimmingCharacters(in: .whitespacesAndNewlines)
    }
}

private struct LabelColorPicker: View {
    var selected: GmailLabelColor?
    var onPick: (GmailLabelColor?) -> Void

    private let columns = Array(repeating: GridItem(.fixed(22), spacing: 6), count: 8)

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Button("Default") {
                onPick(nil)
            }
            .buttonStyle(.plain)
            .foregroundStyle(.secondary)
            LazyVGrid(columns: columns, spacing: 6) {
                ForEach(GmailLabelColor.palette, id: \.backgroundColor) { swatch in
                    let isSelected = selected?.backgroundColor.lowercased() == swatch.backgroundColor.lowercased()
                    Button {
                        onPick(swatch)
                    } label: {
                        Circle()
                            .fill(Color(nsColor: NSColor.fromMailHex(swatch.backgroundColor) ?? .systemGray))
                            .frame(width: 18, height: 18)
                            .overlay {
                                Circle()
                                    .strokeBorder(.white.opacity(0.9), lineWidth: isSelected ? 2 : 0)
                            }
                            .overlay {
                                Circle()
                                    .strokeBorder(Color.primary.opacity(isSelected ? 0.45 : 0.12), lineWidth: 1)
                            }
                    }
                    .buttonStyle(.plain)
                    .help(swatch.backgroundColor)
                }
            }
        }
        .padding(12)
        .frame(width: 220)
    }
}
