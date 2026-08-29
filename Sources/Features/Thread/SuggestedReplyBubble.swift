import SwiftUI

struct SuggestedReplyBubble: View {
    var html: String?
    var isLoading: Bool
    var onAccept: () -> Void
    var onDismiss: () -> Void

    var body: some View {
        HStack(alignment: .top, spacing: 8) {
            Spacer(minLength: 12)
            VStack(alignment: .trailing, spacing: 4) {
                HStack(spacing: 6) {
                    Text("Suggested reply")
                    Button(action: onDismiss) {
                        Image(systemName: "xmark")
                            .font(.system(size: 9, weight: .bold))
                    }
                    .buttonStyle(.plain)
                    .help("Dismiss suggestion")
                }
                .font(.caption)
                .foregroundStyle(.tertiary)

                Group {
                    if isLoading && html == nil {
                        HStack(spacing: 8) {
                            ProgressView()
                                .controlSize(.small)
                            Text("Writing a reply…")
                                .foregroundStyle(.secondary)
                        }
                        .padding(.horizontal, 12)
                        .padding(.vertical, 10)
                    } else if let html {
                        Button(action: onAccept) {
                            Text(preview(from: html))
                                .font(.body)
                                .foregroundStyle(.secondary)
                                .multilineTextAlignment(.leading)
                                .lineLimit(10)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
                        .buttonStyle(.plain)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 10)
                        .help("Click to edit this draft in the composer")
                    }
                }
                .background(
                    RoundedRectangle(cornerRadius: 10, style: .continuous)
                        .fill(Color.accentColor.opacity(0.07))
                )
                .overlay {
                    RoundedRectangle(cornerRadius: 10, style: .continuous)
                        .strokeBorder(
                            Color.accentColor.opacity(0.55),
                            style: StrokeStyle(lineWidth: 1.5, dash: [5, 4])
                        )
                }
            }
            .frame(minWidth: 0, maxWidth: 560, alignment: .trailing)
            Image(systemName: "apple.intelligence")
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(.tertiary)
                .frame(width: 28, height: 28)
        }
        .frame(minWidth: 0, maxWidth: .infinity)
        .opacity(isLoading && html == nil ? 0.9 : 1)
    }

    private func preview(from html: String) -> String {
        QuoteClipper.htmlToText(html)
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }
}
