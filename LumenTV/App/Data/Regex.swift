import Foundation

/// Small wrapper so patterns shared with the Android app stay readable.
struct Pattern {
    private let regex: NSRegularExpression

    init(_ pattern: String, ignoreCase: Bool = false) {
        // Patterns are compile-time constants, covered by the unit tests.
        regex = try! NSRegularExpression(pattern: pattern, options: ignoreCase ? [.caseInsensitive] : [])
    }

    func matches(_ s: String) -> Bool {
        regex.firstMatch(in: s, range: NSRange(s.startIndex..., in: s)) != nil
    }

    /// Capture groups of the first match (index 0 is the whole match).
    func groups(_ s: String) -> [String]? {
        regex.firstMatch(in: s, range: NSRange(s.startIndex..., in: s)).map { Self.groups($0, s) }
    }

    func allGroups(_ s: String) -> [[String]] {
        regex.matches(in: s, range: NSRange(s.startIndex..., in: s)).map { Self.groups($0, s) }
    }

    func removing(from s: String) -> String {
        regex.stringByReplacingMatches(in: s, range: NSRange(s.startIndex..., in: s), withTemplate: "")
    }

    private static func groups(_ m: NSTextCheckingResult, _ s: String) -> [String] {
        (0..<m.numberOfRanges).map { i in Range(m.range(at: i), in: s).map { String(s[$0]) } ?? "" }
    }
}
