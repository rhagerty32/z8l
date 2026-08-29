import AppKit
import QuickLookUI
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
    var fillsAvailableWidth: Bool = true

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
        .frame(maxWidth: fillsAvailableWidth ? .infinity : nil, alignment: .leading)
    }
}

struct InspectorAttachmentRow: View {
    @Environment(AppState.self) private var appState
    let attachment: Attachment
    let conversation: Conversation
    @State private var hovering = false
    @State private var busyAction: HoverAction?

    private enum HoverAction: Hashable {
        case preview
        case download
        case attach
        case forward
    }

    var body: some View {
        FileChip(attachment: attachment)
            .overlay(alignment: .trailing) {
                if hovering || busyAction != nil {
                    hoverBar
                        .padding(.trailing, 4)
                }
            }
            .onHover { hovering = $0 }
    }

    private var hoverBar: some View {
        HStack(spacing: 2) {
            hoverButton("eye", help: "Quick Look", action: .preview) {
                guard let url = await appState.localFileURL(for: attachment) else { return }
                AttachmentQuickLook.shared.preview(url)
            }
            hoverButton("arrow.down", help: "Download", action: .download) {
                await appState.saveAttachmentToDisk(attachment)
            }
            hoverButton("paperclip", help: "Attach to message", action: .attach) {
                await appState.attachToOpenComposer(attachment)
            }
            hoverButton("arrowshape.turn.up.right", help: "Forward in a new thread", action: .forward) {
                await appState.forwardAttachmentInNewThread(attachment, from: conversation)
            }
        }
        .padding(.horizontal, 4)
        .padding(.vertical, 3)
        .background(.ultraThinMaterial, in: Capsule())
        .overlay {
            Capsule().strokeBorder(Color.primary.opacity(0.08))
        }
    }

    private func hoverButton(
        _ symbol: String,
        help: String,
        action: HoverAction,
        run: @escaping () async -> Void
    ) -> some View {
        Button {
            Task {
                busyAction = action
                await run()
                busyAction = nil
            }
        } label: {
            Group {
                if busyAction == action {
                    ProgressView()
                        .controlSize(.mini)
                } else {
                    Image(systemName: symbol)
                }
            }
            .font(.system(size: 11, weight: .semibold))
            .frame(width: 22, height: 22)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .help(help)
        .disabled(busyAction != nil)
    }
}

private final class AttachmentQuickLook: NSObject, QLPreviewPanelDataSource, @unchecked Sendable {
    static let shared = AttachmentQuickLook()
    private var url: URL?

    func preview(_ url: URL) {
        self.url = url
        guard let panel = QLPreviewPanel.shared() else { return }
        panel.dataSource = self
        panel.reloadData()
        panel.makeKeyAndOrderFront(nil)
    }

    func numberOfPreviewItems(in panel: QLPreviewPanel!) -> Int {
        url == nil ? 0 : 1
    }

    func previewPanel(_ panel: QLPreviewPanel!, previewItemAt index: Int) -> (any QLPreviewItem)! {
        url as NSURL?
    }
}
