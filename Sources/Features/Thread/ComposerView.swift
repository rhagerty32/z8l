import AppKit
import SwiftUI

struct ComposerView: View {
    var caption: String
    @Binding var draft: String
    @Binding var attachments: [Attachment]
    var composerFocused: FocusState<Bool>.Binding
    var isSending: Bool = false
    var onAttach: () -> Void
    var onSend: () -> Void
    @Environment(AppPreferences.self) private var preferences

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if !caption.isEmpty {
                Text(caption)
                    .font(.caption)
                    .foregroundStyle(.tertiary)
            }
            if !attachments.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        ForEach(attachments) { attachment in
                            FileChip(attachment: attachment)
                                .overlay(alignment: .topTrailing) {
                                    Button {
                                        attachments.removeAll { $0.id == attachment.id }
                                    } label: {
                                        Image(systemName: "xmark.circle.fill")
                                            .symbolRenderingMode(.hierarchical)
                                    }
                                    .buttonStyle(.plain)
                                    .offset(x: 4, y: -4)
                                    .disabled(isSending)
                                }
                        }
                    }
                }
            }
            HStack(alignment: .bottom, spacing: 8) {
                Button(action: onAttach) {
                    Image(systemName: "paperclip")
                }
                .buttonStyle(.borderless)
                .help("Attach (\(preferences.hotkeys.display(for: .attachFile)))")
                .disabled(isSending)
                TextField("Message", text: $draft, axis: .vertical)
                    .textFieldStyle(.plain)
                    .font(.body)
                    .lineLimit(1...8)
                    .focused(composerFocused)
                    .disabled(isSending)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 8)
                    .background(.quaternary.opacity(0.5), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                    .onKeyPress { press in
                        handleKeyPress(press)
                    }
                if isSending {
                    ProgressView()
                        .controlSize(.small)
                        .frame(width: 72, height: 24)
                } else {
                    Button("Send", action: onSend)
                        .buttonStyle(.borderedProminent)
                        .disabled(draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && attachments.isEmpty)
                }
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
        .background(.bar)
    }

    private func handleKeyPress(_ press: KeyPress) -> KeyPress.Result {
        guard press.phase == .down || press.phase == .repeat else { return .ignored }
        guard var chord = HotkeyChord(press: press) else { return .ignored }
        if chord.key == "return", NSEvent.modifierFlags.contains(.shift) {
            chord.modifiers.insert(.shift)
        }
        if preferences.hotkeys.matches(.insertNewline, chord) {
            insertNewline()
            return .handled
        }
        if press.phase == .repeat { return .ignored }
        if preferences.hotkeys.matches(.send, chord)
            || preferences.hotkeys.matches(.sendAlternate, chord) {
            let menuChord = preferences.hotkeys.chord(for: preferences.hotkeys.menuSendAction)
            if chord.isMenuEligible, chord == menuChord {
                return .ignored
            }
            if isSending { return .handled }
            onSend()
            return .handled
        }
        return .ignored
    }

    private func insertNewline() {
        if let editor = NSApp.keyWindow?.firstResponder as? NSTextView {
            editor.insertText("\n", replacementRange: editor.selectedRange())
            return
        }
        draft.append("\n")
    }
}
