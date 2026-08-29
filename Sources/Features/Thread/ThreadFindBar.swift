import SwiftUI

struct ThreadFindBar: View {
    @Binding var query: String
    var currentIndex: Int
    var total: Int
    var focusNonce: Int
    var onNext: () -> Void
    var onPrevious: () -> Void
    var onClose: () -> Void
    @FocusState private var focused: Bool

    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass")
                .foregroundStyle(.secondary)
            TextField("Find in thread", text: $query)
                .textFieldStyle(.plain)
                .focused($focused)
                .onSubmit(onNext)
            Text(countLabel)
                .font(.caption.monospacedDigit())
                .foregroundStyle(.secondary)
                .frame(minWidth: 72, alignment: .trailing)
            Button(action: onPrevious) {
                Image(systemName: "chevron.up")
            }
            .buttonStyle(.borderless)
            .disabled(total == 0)
            .help("Find Previous")
            Button(action: onNext) {
                Image(systemName: "chevron.down")
            }
            .buttonStyle(.borderless)
            .disabled(total == 0)
            .help("Find Next")
            Button(action: onClose) {
                Image(systemName: "xmark")
            }
            .buttonStyle(.borderless)
            .help("Done")
        }
        .controlSize(.small)
        .padding(.horizontal, 12)
        .padding(.vertical, 5)
        .onAppear { focused = true }
        .onChange(of: focusNonce) { _, _ in
            focused = true
        }
        .onExitCommand(perform: onClose)
    }

    private var countLabel: String {
        if query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return ""
        }
        if total == 0 {
            return "No results"
        }
        return "\(currentIndex + 1) of \(total)"
    }
}
