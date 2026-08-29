import SwiftUI

struct LabelsSettingsView: View {
    @Environment(AppState.self) private var appState
    @State private var filter = ""
    @State private var draft = ""
    @State private var editingID: String?
    @State private var editingName = ""
    @State private var pendingDelete: GmailLabel?
    @State private var note = ""
    @State private var isBusy = false

    var body: some View {
        Form {
            Section {
                TextField("Filter", text: $filter, prompt: Text("Filter labels"))
            }
            Section {
                if visibleLabels.isEmpty {
                    Text(appState.gmailLabels.isEmpty ? "No labels yet." : "No labels match that filter.")
                        .foregroundStyle(.secondary)
                } else {
                    ForEach(visibleLabels) { label in
                        labelRow(label)
                    }
                }
            } header: {
                Text("Labels")
            } footer: {
                Text("These are your Gmail labels. /label in the composer uses this list. Nested names use a slash, like Work/Invoices.")
            }
            Section {
                HStack {
                    TextField("New label", text: $draft, prompt: Text("Invoices"))
                        .onSubmit(add)
                    Button("Add", action: add)
                        .disabled(!canAdd || isBusy)
                }
                if !note.isEmpty {
                    Text(note)
                        .foregroundStyle(.secondary)
                }
            }
        }
        .formStyle(.grouped)
        .disabled(isBusy)
        .padding()
        .task {
            await appState.refreshUserLabels()
        }
        .confirmationDialog(
            "Delete “\(pendingDelete?.name ?? "")”?",
            isPresented: Binding(
                get: { pendingDelete != nil },
                set: { if !$0 { pendingDelete = nil } }
            ),
            titleVisibility: .visible
        ) {
            Button("Delete Label", role: .destructive) {
                if let pendingDelete {
                    Task { await delete(pendingDelete) }
                }
            }
            Button("Cancel", role: .cancel) {
                pendingDelete = nil
            }
        } message: {
            Text("Gmail removes the label from every conversation that has it. The mail itself stays.")
        }
    }

    private var visibleLabels: [GmailLabel] {
        let query = filter.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if query.isEmpty { return appState.gmailLabels }
        return appState.gmailLabels.filter { $0.name.lowercased().contains(query) }
    }

    private var canAdd: Bool {
        !Self.normalized(draft).isEmpty
    }

    @ViewBuilder
    private func labelRow(_ label: GmailLabel) -> some View {
        if editingID == label.id {
            HStack {
                TextField("Name", text: $editingName)
                    .onSubmit { Task { await saveRename(label) } }
                Button("Save") {
                    Task { await saveRename(label) }
                }
                .disabled(Self.normalized(editingName).isEmpty)
                Button("Cancel") {
                    editingID = nil
                    editingName = ""
                }
            }
        } else {
            HStack {
                Image(systemName: "tag")
                    .foregroundStyle(.secondary)
                    .frame(width: 16)
                Text(label.name)
                Spacer()
                Button("Rename") {
                    editingID = label.id
                    editingName = label.name
                    note = ""
                }
                Button("Delete", role: .destructive) {
                    pendingDelete = label
                }
            }
            .contextMenu {
                Button("Rename") {
                    editingID = label.id
                    editingName = label.name
                }
                Button("Delete", role: .destructive) {
                    pendingDelete = label
                }
            }
        }
    }

    private func add() {
        let name = Self.normalized(draft)
        guard !name.isEmpty else { return }
        Task {
            isBusy = true
            defer { isBusy = false }
            do {
                try await appState.createUserLabel(named: name)
                draft = ""
                note = "Added “\(name)”."
            } catch {
                note = error.localizedDescription
            }
        }
    }

    private func saveRename(_ label: GmailLabel) async {
        let name = Self.normalized(editingName)
        guard !name.isEmpty else { return }
        if name == label.name {
            editingID = nil
            return
        }
        isBusy = true
        defer { isBusy = false }
        do {
            try await appState.renameUserLabel(id: label.id, to: name)
            editingID = nil
            editingName = ""
            note = "Renamed to “\(name)”."
        } catch {
            note = error.localizedDescription
        }
    }

    private func delete(_ label: GmailLabel) async {
        pendingDelete = nil
        isBusy = true
        defer { isBusy = false }
        do {
            try await appState.deleteUserLabel(id: label.id)
            if editingID == label.id {
                editingID = nil
                editingName = ""
            }
            note = "Deleted “\(label.name)”."
        } catch {
            note = error.localizedDescription
        }
    }

    private static func normalized(_ value: String) -> String {
        value.trimmingCharacters(in: .whitespacesAndNewlines)
    }
}