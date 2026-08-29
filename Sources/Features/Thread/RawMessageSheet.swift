import SwiftUI

enum RawMessageSection: String, CaseIterable, Identifiable {
    case headers
    case plain
    case mime

    var id: String { rawValue }

    var title: String {
        switch self {
        case .headers: "Headers"
        case .plain: "Plain body"
        case .mime: "Full MIME"
        }
    }
}

struct RawMessageSheet: View {
    @Environment(AppState.self) private var appState
    @Environment(\.dismiss) private var dismiss
    let message: Message
    var initial: RawMessageSection = .headers
    @State private var expanded: Set<RawMessageSection>

    init(message: Message, initial: RawMessageSection = .headers) {
        self.message = message
        self.initial = initial
        _expanded = State(initialValue: [initial])
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text("View Raw")
                    .font(.headline)
                Spacer()
                Button("Close") { dismiss() }
                    .keyboardShortcut(.cancelAction)
            }
            .padding(.horizontal, 20)
            .padding(.vertical, 14)
            Divider()
            ScrollView {
                VStack(alignment: .leading, spacing: 10) {
                    DisclosureGroup(isExpanded: expandedBinding(.headers)) {
                        VStack(alignment: .leading, spacing: 4) {
                            ForEach(headerRows, id: \.0) { row in
                                HStack(alignment: .top, spacing: 8) {
                                    Text(row.0)
                                        .font(.caption.weight(.semibold))
                                        .foregroundStyle(.secondary)
                                        .frame(width: 92, alignment: .leading)
                                    Text(row.1)
                                        .font(.system(.caption, design: .monospaced))
                                        .textSelection(.enabled)
                                        .frame(maxWidth: .infinity, alignment: .leading)
                                }
                            }
                        }
                        .padding(.top, 8)
                    } label: {
                        Text(RawMessageSection.headers.title)
                            .font(.subheadline.weight(.semibold))
                    }
                    DisclosureGroup(isExpanded: expandedBinding(.plain)) {
                        Text(plainBody)
                            .font(.system(.callout, design: .monospaced))
                            .textSelection(.enabled)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.top, 8)
                    } label: {
                        Text(RawMessageSection.plain.title)
                            .font(.subheadline.weight(.semibold))
                    }
                    DisclosureGroup(isExpanded: expandedBinding(.mime)) {
                        Text(message.rawBody ?? message.body)
                            .font(.system(.caption, design: .monospaced))
                            .textSelection(.enabled)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.top, 8)
                    } label: {
                        Text(RawMessageSection.mime.title)
                            .font(.subheadline.weight(.semibold))
                    }
                }
                .padding(20)
            }
        }
        .frame(minWidth: 620, idealWidth: 760, minHeight: 440, idealHeight: 600)
        .background(.background)
    }

    private var headerRows: [(String, String)] {
        let name = appState.store.person(for: message.from).name
        let date = message.sentAt.formatted(date: .long, time: .standard)
        return [
            ("From", "\(name) <\(message.from)>"),
            ("To", message.recipientEmails.joined(separator: ", ")),
            ("Date", date),
            ("Message-ID", message.rfcMessageID ?? ""),
            ("References", message.rfcReferences ?? ""),
        ].filter { !$0.1.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    }

    private var plainBody: String {
        var parts = [message.body]
        if let quoted = message.quotedBody?.trimmingCharacters(in: .whitespacesAndNewlines), !quoted.isEmpty {
            parts.append(quoted)
        }
        return parts.joined(separator: "\n\n")
    }

    private func expandedBinding(_ section: RawMessageSection) -> Binding<Bool> {
        Binding(
            get: { expanded.contains(section) },
            set: { open in
                if open {
                    expanded.insert(section)
                } else {
                    expanded.remove(section)
                }
            }
        )
    }
}
