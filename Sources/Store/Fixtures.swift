import Foundation

enum Fixtures {
    static let personal = Account(
        email: "ryan@z8l.app",
        displayName: "Ryan",
        color: .green
    )

    static let pickerAccounts: [Account] = [personal]

    static var people: [String: Person] {
        [personal.email: personal.asPerson]
    }

    static func seed(for account: Account) -> (conversations: [Conversation], messages: [UUID: [Message]]) {
        _ = account
        return ([], [:])
    }
}
