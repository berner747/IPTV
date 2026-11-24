import Foundation

struct IPTVCredentials: Codable, Equatable {
    var serverURL: String
    var username: String
    var password: String

    var normalizedServerURL: String {
        var value = serverURL.trimmingCharacters(in: .whitespacesAndNewlines)
        while value.hasSuffix("/") {
            value.removeLast()
        }
        if !value.lowercased().hasPrefix("http://"), !value.lowercased().hasPrefix("https://") {
            value = "http://\(value)"
        }
        return value
    }

    var isComplete: Bool {
        !normalizedServerURL.isEmpty && !username.isEmpty && !password.isEmpty
    }
}
