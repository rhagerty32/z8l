import SwiftUI

struct ThreadBranchClusterView: View {
    let cluster: BranchCluster
    var expandedBranchIDs: Set<String>
    var conversation: Conversation
    var findQuery: String
    var findHit: ThreadFindHit?
    var onToggle: (BranchRun) -> Void
    var onReply: (Message) -> Void
    var onReplyAll: (Message) -> Void
    var onFork: ((BranchRun) -> Void)? = nil

    @Environment(AppState.self) private var appState

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Color.clear
                .frame(width: 14)
            VStack(alignment: .leading, spacing: 14) {
                ForEach(cluster.runs) { run in
                    runColumn(run)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .background(alignment: .leading) {
            ThreadClusterRail()
                .frame(width: 14)
        }
        .padding(.leading, 2)
        .padding(.vertical, 4)
    }

    @ViewBuilder
    private func runColumn(_ run: BranchRun) -> some View {
        let collapsed = run.entries.count >= 3 && !expandedBranchIDs.contains(run.id)
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                Button {
                    onToggle(run)
                } label: {
                    HStack(spacing: 6) {
                        Text(title(for: run, collapsed: collapsed))
                            .font(.caption.weight(.medium))
                        if run.entries.count >= 3 {
                            Image(systemName: collapsed ? "chevron.right" : "chevron.down")
                                .font(.caption2.weight(.semibold))
                        }
                    }
                    .foregroundStyle(.secondary)
                }
                .buttonStyle(.plain)
                .disabled(run.entries.count < 3)
                .accessibilityLabel(title(for: run, collapsed: collapsed))
                .accessibilityHint(run.entries.count >= 3 ? "Shows or hides earlier side-thread messages" : "")
                if let onFork {
                    Button {
                        onFork(run)
                    } label: {
                        Image(systemName: "arrow.triangle.branch")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(.secondary)
                    }
                    .buttonStyle(.plain)
                    .help("Split into its own thread")
                    .accessibilityLabel("Split into its own thread")
                }
            }
            .overlay(alignment: .leading) {
                Capsule()
                    .fill(Color.secondary.opacity(0.4))
                    .frame(width: 12, height: 1.25)
                    .offset(x: -16)
            }

            ForEach(visibleContents(in: run, collapsed: collapsed)) { content in
                switch content {
                case .message(let entry):
                    MessageBubble(
                        message: entry.message,
                        grouped: entry.grouped,
                        outgoing: appState.isOutgoing(sender: entry.message.from, in: conversation),
                        findQuery: findQuery,
                        findHit: findHit,
                        compact: true,
                        onReply: { onReply(entry.message) },
                        onReplyAll: { onReplyAll(entry.message) }
                    )
                    .id(entry.message.id.uuidString)
                case .event(let event):
                    SystemEventRow(event: event, compact: true)
                }
            }
        }
    }

    private func visibleContents(in run: BranchRun, collapsed: Bool) -> [BranchContent] {
        let contents = run.contents.isEmpty ? run.entries.map { BranchContent.message($0) } : run.contents
        guard collapsed, let last = run.entries.last else { return contents }
        return [.message(BranchEntry(message: last.message, grouped: false))]
    }

    private func title(for run: BranchRun, collapsed: Bool) -> String {
        if collapsed, run.entries.count >= 3 {
            return "\(run.label) · \(run.entries.count) replies"
        }
        return run.label
    }
}

private struct ThreadClusterRail: View {
    var body: some View {
        GeometryReader { geo in
            let railX: CGFloat = 10
            Path { path in
                path.move(to: CGPoint(x: 3, y: 2))
                path.addQuadCurve(
                    to: CGPoint(x: railX, y: 16),
                    control: CGPoint(x: 3, y: 12)
                )
                path.addLine(to: CGPoint(x: railX, y: max(16, geo.size.height - 10)))
                path.addQuadCurve(
                    to: CGPoint(x: railX + 5, y: geo.size.height - 2),
                    control: CGPoint(x: railX, y: geo.size.height - 4)
                )
            }
            .stroke(
                Color.secondary.opacity(0.4),
                style: StrokeStyle(lineWidth: 1.25, lineCap: .round, lineJoin: .round)
            )
        }
        .accessibilityHidden(true)
    }
}
