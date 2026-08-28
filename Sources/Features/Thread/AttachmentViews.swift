import AppKit
import SwiftUI

struct AttachmentView: View {
    let attachment: Attachment

    var body: some View {
        Group {
            if attachment.kind == .image {
                ImageAttachment(attachment: attachment)
            } else {
                FileChip(attachment: attachment)
            }
        }
        .onTapGesture {
            if let url = attachment.resolvedFileURL {
                NSWorkspace.shared.open(url)
            }
        }
        .accessibilityAddTraits(attachment.resolvedFileURL == nil ? [] : .isButton)
    }
}

struct ImageAttachment: View {
    @Environment(AppState.self) private var appState
    let attachment: Attachment
    @State private var image: NSImage?
    @State private var loading = false

    var body: some View {
        ZStack(alignment: .bottomLeading) {
            RoundedRectangle(cornerRadius: 8)
                .fill(Color.primary.opacity(0.06))
            if let image {
                Image(nsImage: image)
                    .resizable()
                    .scaledToFill()
                    .frame(maxWidth: 220, maxHeight: 140)
                    .clipped()
            } else if loading {
                ProgressView()
                    .controlSize(.small)
            } else {
                Text(attachment.placeholderLabel ?? attachment.filename)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .padding(8)
            }
        }
        .frame(maxWidth: 220, minHeight: 112, maxHeight: 112, alignment: .bottomLeading)
        .clipShape(RoundedRectangle(cornerRadius: 8))
        .overlay {
            RoundedRectangle(cornerRadius: 8)
                .strokeBorder(Color.primary.opacity(0.08))
        }
        .task(id: attachment.id) {
            await loadImage()
        }
    }

    private func loadImage() async {
        if let url = attachment.resolvedFileURL, let loaded = NSImage(contentsOf: url) {
            image = loaded
            return
        }
        loading = true
        defer { loading = false }
        guard let data = await appState.loadAttachmentData(attachment) else { return }
        image = NSImage(data: data)
    }
}

struct FileChip: View {
    let attachment: Attachment

    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: attachment.symbolName)
                .font(.body)
                .frame(width: 28, height: 28)
                .background(Color.primary.opacity(0.06), in: RoundedRectangle(cornerRadius: 6))
            VStack(alignment: .leading, spacing: 0) {
                Text(attachment.filename)
                    .font(.subheadline.weight(.medium))
                    .lineLimit(1)
                Text(attachment.byteCountLabel)
                    .font(.caption)
                    .foregroundStyle(.tertiary)
            }
        }
        .padding(6)
        .padding(.trailing, 6)
        .background(Color.primary.opacity(0.06), in: RoundedRectangle(cornerRadius: 8))
        .overlay {
            RoundedRectangle(cornerRadius: 8)
                .strokeBorder(Color.primary.opacity(0.08))
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}
