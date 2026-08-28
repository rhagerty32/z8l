import AppKit
import Carbon
import SwiftUI

struct HotkeysSettingsView: View {
    @Environment(AppPreferences.self) private var preferences
    @State private var filter = ""
    @State private var recording: HotkeyAction?
    @State private var note = ""

    var body: some View {
        Form {
            Section {
                TextField("Filter", text: $filter, prompt: Text("Filter hotkeys"))
            }
            ForEach(HotkeySection.allCases) { section in
                let actions = visibleActions(in: section)
                if !actions.isEmpty {
                    Section {
                        ForEach(actions) { action in
                            HotkeyRow(
                                action: action,
                                chordDisplay: preferences.hotkeys.display(for: action),
                                isCustomized: preferences.hotkeys.isCustomized(action),
                                conflict: preferences.hotkeys.conflict(for: action),
                                isRecording: recording == action
                            ) {
                                beginRecording(action)
                            } reset: {
                                reset(action)
                            }
                        }
                    } header: {
                        Text(section.title)
                    } footer: {
                        if section == .composer {
                            Text("Click a shortcut to record a new one. Escape cancels. Delete restores the default. Return sends from the composer; Shift+Return inserts a newline unless you change those bindings.")
                        }
                    }
                }
            }
            if !note.isEmpty {
                Section {
                    Text(note)
                        .foregroundStyle(.secondary)
                }
            }
            Section {
                Button("Restore Defaults") {
                    preferences.resetAllHotkeys()
                    note = "Restored the default email shortcuts."
                    recording = nil
                    HotkeyRecording.isActive = false
                }
            }
        }
        .formStyle(.grouped)
        .background {
            if let recording {
                HotkeyCaptureMonitor(
                    onChord: { assign($0, to: recording) },
                    onCancel: stopRecording,
                    onReset: { reset(recording) }
                )
            }
        }
        .onDisappear {
            stopRecording()
        }
    }

    private func visibleActions(in section: HotkeySection) -> [HotkeyAction] {
        let query = filter.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return section.actions.filter { action in
            if query.isEmpty { return true }
            return action.title.lowercased().contains(query)
                || action.detail.lowercased().contains(query)
                || preferences.hotkeys.display(for: action).lowercased().contains(query)
        }
    }

    private func beginRecording(_ action: HotkeyAction) {
        recording = action
        HotkeyRecording.isActive = true
        note = "Type a shortcut for \(action.title)."
    }

    private func assign(_ chord: HotkeyChord, to action: HotkeyAction) {
        let displaced = preferences.assignHotkey(chord, to: action)
        if let displaced {
            note = "\(displaced.title) was cleared because it used \(chord.display)."
        } else {
            note = ""
        }
        stopRecording()
    }

    private func reset(_ action: HotkeyAction) {
        preferences.resetHotkey(action)
        note = "Restored the default for \(action.title)."
        stopRecording()
    }

    private func stopRecording() {
        recording = nil
        HotkeyRecording.isActive = false
    }
}

private struct HotkeyRow: View {
    let action: HotkeyAction
    let chordDisplay: String
    let isCustomized: Bool
    let conflict: HotkeyAction?
    let isRecording: Bool
    var record: () -> Void
    var reset: () -> Void

    var body: some View {
        LabeledContent {
            HStack(spacing: 8) {
                if isCustomized {
                    Button(action: reset) {
                        Image(systemName: "arrow.counterclockwise")
                            .font(.caption.weight(.semibold))
                    }
                    .buttonStyle(.borderless)
                    .help("Restore default")
                }
                Button(action: record) {
                    Text(isRecording ? "Type shortcut" : chordDisplay)
                        .font(.body.monospaced())
                        .foregroundStyle(labelColor)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 4)
                        .background(background, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                        .overlay {
                            RoundedRectangle(cornerRadius: 6, style: .continuous)
                                .strokeBorder(border, lineWidth: 1)
                        }
                }
                .buttonStyle(.plain)
                .help(action.detail)
            }
        } label: {
            VStack(alignment: .leading, spacing: 2) {
                Text(action.title)
                if let conflict {
                    Text("Conflicts with \(conflict.title)")
                        .font(.caption)
                        .foregroundStyle(.red)
                } else if isCustomized {
                    Text("Custom")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }
        }
        .contextMenu {
            Button("Record Shortcut", action: record)
            Button("Restore Default", action: reset)
        }
    }

    private var labelColor: Color {
        if isRecording { return .accentColor }
        if conflict != nil { return .red }
        return .primary
    }

    private var background: Color {
        isRecording ? Color.accentColor.opacity(0.12) : Color.primary.opacity(0.06)
    }

    private var border: Color {
        if isRecording { return Color.accentColor.opacity(0.6) }
        if conflict != nil { return Color.red.opacity(0.5) }
        return Color.primary.opacity(0.08)
    }
}

private final class HotkeyCaptureSession: @unchecked Sendable {
    var onChord: (@MainActor (HotkeyChord) -> Void)?
    var onCancel: (@MainActor () -> Void)?
    var onReset: (@MainActor () -> Void)?
    private var monitor: Any?

    func start() {
        monitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
            self?.interpret(HotkeyEventSnapshot(event))
            return nil
        }
    }

    func stop() {
        if let monitor {
            NSEvent.removeMonitor(monitor)
        }
        monitor = nil
    }

    private func interpret(_ snapshot: HotkeyEventSnapshot) {
        MainActor.assumeIsolated {
            if snapshot.isRepeat { return }
            if snapshot.keyCode == kVK_Escape, snapshot.modifiersEmpty {
                onCancel?()
                return
            }
            if snapshot.keyCode == kVK_Delete || snapshot.keyCode == kVK_ForwardDelete, snapshot.modifiersEmpty {
                onReset?()
                return
            }
            if let chord = snapshot.chord {
                onChord?(chord)
            }
        }
    }
}

private struct HotkeyCaptureMonitor: View {
    var onChord: @MainActor (HotkeyChord) -> Void
    var onCancel: @MainActor () -> Void
    var onReset: @MainActor () -> Void
    @State private var session = HotkeyCaptureSession()

    var body: some View {
        Color.clear
            .frame(width: 0, height: 0)
            .accessibilityHidden(true)
            .onAppear {
                session.onChord = onChord
                session.onCancel = onCancel
                session.onReset = onReset
                session.start()
            }
            .onDisappear {
                session.stop()
            }
    }
}
