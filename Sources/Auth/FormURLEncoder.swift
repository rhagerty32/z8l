import Foundation

enum FormURLEncoder {
    private static let allowed: CharacterSet = {
        var set = CharacterSet.alphanumerics
        set.insert(charactersIn: "-._~")
        return set
    }()

    static func encode(_ pairs: [String: String]) -> Data {
        let body = pairs.map { key, value in
            "\(encode(key))=\(encode(value))"
        }.joined(separator: "&")
        return Data(body.utf8)
    }

    private static func encode(_ string: String) -> String {
        string.addingPercentEncoding(withAllowedCharacters: allowed) ?? string
    }
}
