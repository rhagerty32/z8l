import SwiftUI

struct SelectionToolbar: View {
    var canTeachSignature: Bool
    var onCopy: () -> Void
    var onQuote: () -> Void
    var onTeachSignature: () -> Void

    var body: some View {
        HStack(spacing: 6) {
            chip("Copy", action: onCopy)
            chip("Quote", action: onQuote)
            chip("This is their signature", action: onTeachSignature, accent: true)
                .disabled(!canTeachSignature)
                .opacity(canTeachSignature ? 1 : 0.45)
        }
        .padding(4)
        .background {
            RoundedRectangle(cornerRadius: 8, style: .continuous)
                .fill(Color(nsColor: .windowBackgroundColor))
        }
        .overlay {
            RoundedRectangle(cornerRadius: 8, style: .continuous)
                .strokeBorder(Color.primary.opacity(0.08))
        }
        .shadow(color: .black.opacity(0.16), radius: 8, y: 2)
    }

    private func chip(_ title: String, action: @escaping () -> Void, accent: Bool = false) -> some View {
        Button(action: action) {
            Text(title)
                .font(.caption.weight(.medium))
                .padding(.horizontal, 8)
                .padding(.vertical, 4)
                .background(
                    accent ? Color.accentColor.opacity(0.16) : Color.primary.opacity(0.06),
                    in: RoundedRectangle(cornerRadius: 6, style: .continuous)
                )
        }
        .buttonStyle(.plain)
    }
}

struct MessageSelectionChrome: View {
    @Environment(AppState.self) private var appState
    let message: Message
    let selection: SelectionReport?
    var padding: CGSize = CGSize(width: 10, height: 8)
    var onClear: () -> Void

    var body: some View {
        if let selection {
            SelectionToolbar(
                canTeachSignature: selection.text.count >= 12 && !appState.store.isSelf(message.from),
                onCopy: {
                    appState.copyText(selection.text)
                    onClear()
                },
                onQuote: {
                    appState.quoteSelection(selection.text)
                    onClear()
                },
                onTeachSignature: {
                    appState.teachSignature(email: message.from, text: selection.text)
                    onClear()
                }
            )
            .fixedSize()
            .zIndex(1)
            .offset(
                x: max(4, selection.anchor.x + padding.width - 16),
                y: toolbarY(for: selection.anchor, padding: padding)
            )
        }
    }

    private func toolbarY(for anchor: CGPoint, padding: CGSize) -> CGFloat {
        let above = anchor.y + padding.height - 42
        return above < 2 ? anchor.y + padding.height + 16 : above
    }
}
