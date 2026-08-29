import SwiftUI

struct LabelTagIcon: View {
    var label: GmailLabel
    var size: CGFloat = 10

    var body: some View {
        Image(systemName: "tag.fill")
            .font(.system(size: size, weight: .semibold))
            .foregroundStyle(label.swatchColor)
            .help(label.name)
            .accessibilityLabel(label.name)
    }
}

struct ConversationLabelMarks: View {
    var labels: [GmailLabel]
    var size: CGFloat = 10
    var limit: Int = 4

    var body: some View {
        if !labels.isEmpty {
            HStack(spacing: 2) {
                ForEach(Array(labels.prefix(limit))) { label in
                    LabelTagIcon(label: label, size: size)
                }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(labels.map(\.name).joined(separator: ", "))
        }
    }
}

extension GmailLabel {
    var swatchColor: Color {
        if let hex = color?.backgroundColor, let ns = NSColor.fromMailHex(hex) {
            return Color(nsColor: ns)
        }
        return Color.secondary
    }
}
