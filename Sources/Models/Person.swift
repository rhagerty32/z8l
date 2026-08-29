import SwiftUI

enum PersonColor: String, Hashable, CaseIterable, Sendable {
    case gray, purple, green, yellow, cyan, pink, blue, orange, red

    var color: Color {
        switch self {
        case .gray: .gray
        case .purple: .purple
        case .green: .green
        case .yellow: .yellow
        case .cyan: .cyan
        case .pink: .pink
        case .blue: .blue
        case .orange: .orange
        case .red: .red
        }
    }

    var onColor: Color {
        switch self {
        case .yellow, .green, .cyan, .gray:
            .primary
        default:
            .white
        }
    }

    static func hashed(from string: String) -> PersonColor {
        let palette = PersonColor.allCases.filter { $0 != .gray }
        let sum = string.utf8.reduce(0) { $0 &+ Int($1) }
        return palette[sum % palette.count]
    }
}

struct PersonProfile: Hashable, Sendable, Equatable {
    var inferredName: String = ""
    var title: String = ""
    var company: String = ""
    var phone: String = ""
    var website: String = ""
    var address: String = ""

    var hasContent: Bool {
        !inferredName.isEmpty || !title.isEmpty || !company.isEmpty
            || !phone.isEmpty || !website.isEmpty || !address.isEmpty
    }

    func merging(_ other: PersonProfile) -> PersonProfile {
        PersonProfile(
            inferredName: pick(inferredName, other.inferredName),
            title: pick(title, other.title),
            company: pick(company, other.company),
            phone: pick(phone, other.phone),
            website: pick(website, other.website),
            address: pick(address, other.address)
        )
    }

    private func pick(_ current: String, _ incoming: String) -> String {
        incoming.isEmpty ? current : incoming
    }
}

struct Person: Identifiable, Hashable, Sendable {
    var name: String
    var email: String
    var initials: String
    var color: PersonColor
    var title: String = ""
    var company: String = ""
    var phone: String = ""
    var website: String = ""
    var address: String = ""
    var photoURL: URL? = nil
    var photoFetchedAt: Date? = nil
    var signatureText: String = ""
    /// User set this name in z8l; Gmail/signature sync must not replace it.
    var nameLocked: Bool = false

    var id: String { email }

    /// First name for greetings — ignores titles and credentials after a comma.
    var givenName: String { Person.givenName(from: name) }

    static func givenName(from name: String) -> String {
        let junk = Set(["regards", "thanks", "thank", "best", "cheers", "sent", "from", "hello", "hi"])
        let parts = name.split(separator: ",").map {
            $0.trimmingCharacters(in: .whitespacesAndNewlines)
        }
        for part in parts {
            let token = part.split(whereSeparator: \.isWhitespace).first.map(String.init) ?? part
            if token.contains("@") { continue }
            let folded = token.lowercased().trimmingCharacters(in: CharacterSet.punctuationCharacters)
            if junk.contains(folded) { continue }
            if token.count >= 2 { return token }
        }
        return name.split(whereSeparator: \.isWhitespace).first.map(String.init) ?? name
    }

    var hasSignatureDetails: Bool {
        !title.isEmpty || !company.isEmpty || !phone.isEmpty || !website.isEmpty || !address.isEmpty
    }

    func applying(_ profile: PersonProfile) -> Person {
        var copy = self
        if !nameLocked, !profile.inferredName.isEmpty {
            copy.name = Person.richerName(copy.name, profile.inferredName, email: email)
            copy.initials = Person.initials(from: copy.name)
        }
        if copy.title.isEmpty { copy.title = profile.title }
        if copy.company.isEmpty { copy.company = profile.company }
        if copy.phone.isEmpty { copy.phone = profile.phone }
        if copy.website.isEmpty { copy.website = profile.website }
        if copy.address.isEmpty { copy.address = profile.address }
        return copy
    }

    func merging(_ other: Person) -> Person {
        var copy = self
        if nameLocked {
            copy.nameLocked = true
        } else if other.nameLocked {
            copy.name = other.name
            copy.nameLocked = true
            copy.initials = Person.initials(from: copy.name)
        } else {
            copy.name = Person.richerName(name, other.name, email: email)
            copy.initials = Person.initials(from: copy.name)
        }
        if !other.title.isEmpty { copy.title = other.title }
        if !other.company.isEmpty { copy.company = other.company }
        if !other.phone.isEmpty { copy.phone = other.phone }
        if !other.website.isEmpty { copy.website = other.website }
        if !other.address.isEmpty { copy.address = other.address }
        if copy.photoURL == nil {
            copy.photoURL = other.photoURL
            copy.photoFetchedAt = other.photoFetchedAt
        }
        if copy.signatureText.isEmpty {
            copy.signatureText = other.signatureText
        }
        return copy
    }

    func correcting(from profile: PersonProfile, signature: String) -> Person {
        var copy = self
        if !nameLocked, !profile.inferredName.isEmpty {
            copy.name = Person.richerName(copy.name, profile.inferredName, email: email)
            copy.initials = Person.initials(from: copy.name)
        }
        if !profile.title.isEmpty { copy.title = profile.title }
        if !profile.company.isEmpty { copy.company = profile.company }
        if !profile.phone.isEmpty { copy.phone = profile.phone }
        if !profile.website.isEmpty { copy.website = profile.website }
        if !profile.address.isEmpty { copy.address = profile.address }
        copy.signatureText = signature
        return copy
    }

    static func richerName(_ first: String, _ second: String, email: String) -> String {
        func score(_ name: String) -> Int {
            let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmed.isEmpty else { return -10 }
            let local = email.split(separator: "@").first.map(String.init) ?? ""
            var value = min(trimmed.count, 48)
            if trimmed.localizedCaseInsensitiveCompare(local) != .orderedSame { value += 4 }
            if trimmed.contains(" ") { value += 8 }
            if trimmed.contains("@") { value -= 12 }
            if trimmed.contains(",") { value -= 18 }
            if trimmed.count > 36 { value -= 10 }
            return value
        }
        return score(second) > score(first) ? second : first
    }

    static func initials(from name: String) -> String {
        let parts = name.split(separator: " ")
        let letters = parts.prefix(2).compactMap(\.first)
        if letters.isEmpty {
            return "?"
        }
        return String(letters).uppercased()
    }

    static func unknown(_ email: String) -> Person {
        let local = email.split(separator: "@").first.map(String.init) ?? email
        return Person(
            name: local,
            email: email,
            initials: initials(from: local),
            color: .gray
        )
    }
}

struct Account: Identifiable, Hashable, Sendable {
    var email: String
    var displayName: String
    var color: PersonColor

    var id: String { email }

    var initials: String {
        Person.initials(from: displayName)
    }

    var asPerson: Person {
        Person(
            name: displayName,
            email: email,
            initials: initials,
            color: color
        )
    }

    static func google(email: String, displayName: String) -> Account {
        Account(email: email, displayName: displayName, color: .hashed(from: email))
    }
}
