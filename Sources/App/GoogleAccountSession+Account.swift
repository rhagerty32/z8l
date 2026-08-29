import Foundation

extension GoogleAccountSession {
    var account: Account {
        Account.google(email: email, displayName: name)
    }
}
