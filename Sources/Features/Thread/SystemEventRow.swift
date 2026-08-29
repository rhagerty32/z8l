import SwiftUI

struct SystemEventRow: View {
    @Environment(AppState.self) private var appState
    let event: ParticipantEvent
    var compact = false

    var body: some View {
        Text(label)
            .font(.caption)
            .foregroundStyle(.tertiary)
            .frame(maxWidth: .infinity, alignment: compact ? .leading : .center)
            .padding(.vertical, compact ? 2 : 4)
    }

    private var label: String {
        let name = appState.store.person(for: event.personEmail).name
        switch event.kind {
        case .added:
            return "\(name) was added"
        }
    }
}

struct DateSeparator: View {
    let date: Date

    var body: some View {
        HStack {
            Spacer()
            Text(Formatters.dateSeparator(date))
                .font(.caption)
                .foregroundStyle(.tertiary)
                .padding(.horizontal, 8)
                .padding(.vertical, 2)
                .background(.quaternary, in: Capsule())
            Spacer()
        }
        .padding(.vertical, 6)
    }
}
