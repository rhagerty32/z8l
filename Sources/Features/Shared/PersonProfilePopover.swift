import AppKit
import SwiftUI

struct PersonProfilePopover: View {
    let person: Person
    var isSelf: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .center, spacing: 10) {
                PersonAvatar(person: person, size: 40)
                VStack(alignment: .leading, spacing: 2) {
                    Text(isSelf ? "You" : person.name)
                        .font(.headline)
                    if !person.title.isEmpty {
                        Text(person.title)
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                    }
                }
            }
            Divider()
            profileRow(symbol: "envelope", text: person.email, action: openMail)
            if !person.phone.isEmpty {
                profileRow(symbol: "phone", text: person.phone, action: copyPhone)
            }
            if !person.company.isEmpty {
                profileRow(symbol: "building.2", text: person.company)
            }
            if !person.website.isEmpty {
                profileRow(symbol: "globe", text: person.website, action: openWebsite)
            }
            if !person.address.isEmpty {
                profileRow(symbol: "mappin.and.ellipse", text: person.address, action: copyAddress)
            }
            if !person.hasSignatureDetails {
                Text("No signature details yet")
                    .font(.caption)
                    .foregroundStyle(.tertiary)
            }
        }
        .padding(14)
        .frame(minWidth: 260, alignment: .leading)
    }

    @ViewBuilder
    private func profileRow(symbol: String, text: String, action: (() -> Void)? = nil) -> some View {
        let content = HStack(alignment: .top, spacing: 8) {
            Image(systemName: symbol)
                .font(.caption)
                .foregroundStyle(.secondary)
                .frame(width: 16)
                .padding(.top, 2)
            Text(text)
                .font(.callout)
                .textSelection(.enabled)
                .multilineTextAlignment(.leading)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .contentShape(Rectangle())

        if let action {
            Button(action: action) {
                content
            }
            .buttonStyle(.plain)
            .pointerStyle(.link)
        } else {
            content
        }
    }

    private func copyPhone() {
        copy(person.phone)
    }

    private func copyAddress() {
        copy(person.address)
    }

    private func copy(_ string: String) {
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(string, forType: .string)
    }

    private func openMail() {
        guard let url = URL(string: "mailto:\(person.email)") else { return }
        NSWorkspace.shared.open(url)
    }

    private func openWebsite() {
        var value = person.website.trimmingCharacters(in: .whitespacesAndNewlines)
        if !value.contains("://") {
            value = "https://\(value)"
        }
        guard let url = URL(string: value) else { return }
        NSWorkspace.shared.open(url)
    }
}
