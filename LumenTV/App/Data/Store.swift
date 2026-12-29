import Foundation
import Security

/// Saved services (in the Keychain), settings, and per-service state such as favorites and watch progress.
enum Store {
    private static let defaults = UserDefaults.standard

    // MARK: Services
    private static let keychainQuery: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "com.lumentv.app.sources",
        kSecAttrAccount as String: "sources",
    ]

    static func sources() -> [Source] {
        var query = keychainQuery
        query[kSecReturnData as String] = true
        var item: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess, let data = item as? Data else { return [] }
        return (try? JSONDecoder().decode([Source].self, from: data)) ?? []
    }

    static func saveSources(_ list: [Source]) throws {
        let values: [String: Any] = [
            kSecValueData as String: try JSONEncoder().encode(list),
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
        ]
        var status = SecItemUpdate(keychainQuery as CFDictionary, values as CFDictionary)
        if status == errSecItemNotFound {
            status = SecItemAdd(keychainQuery.merging(values) { $1 } as CFDictionary, nil)
        }
        guard status == errSecSuccess else { throw LumenError("Couldn't save the service on this iPhone (Keychain error \(status)).") }
    }

    static var activeId: String? {
        get { defaults.string(forKey: "activeId") }
        set { defaults.set(newValue, forKey: "activeId") }
    }

    // MARK: Settings
    static var liveFormat: String {
        get { defaults.string(forKey: "liveFormat") ?? "ts" }
        set { defaults.set(newValue, forKey: "liveFormat") }
    }

    static var userAgent: String {
        get { defaults.string(forKey: "userAgent") ?? "" }
        set { defaults.set(newValue, forKey: "userAgent") }
    }

    static var hideNonEnglish: Bool {
        get { defaults.object(forKey: "hideNonEnglish") as? Bool ?? true }
        set { defaults.set(newValue, forKey: "hideNonEnglish") }
    }

    // MARK: Per-service values
    private static func key(_ src: String, _ name: String) -> String { "\(name):\(src)" }

    static func set(_ src: String, _ name: String) -> Set<String> { Set(defaults.stringArray(forKey: key(src, name)) ?? []) }
    static func putSet(_ src: String, _ name: String, _ v: Set<String>) { defaults.set(Array(v), forKey: key(src, name)) }
    static func string(_ src: String, _ name: String) -> String? { defaults.string(forKey: key(src, name)) }
    static func putString(_ src: String, _ name: String, _ v: String?) { defaults.set(v, forKey: key(src, name)) }

    // MARK: Watch progress
    struct Progress: Codable, Equatable {
        /// Position and duration in seconds.
        var t: Double
        var d: Double
        var ts: Date
        var seriesId: String?
        var fraction: Double { d > 0 ? min(1, max(0, t / d)) : 0 }
        var partial: Bool { d > 0 && t > 30 && t < d * 0.92 }
        var finished: Bool { d > 0 && t >= d * 0.92 }
    }

    static func progress(_ src: String) -> [String: Progress] {
        defaults.data(forKey: key(src, "prog")).flatMap { try? JSONDecoder().decode([String: Progress].self, from: $0) } ?? [:]
    }

    static func saveProgress(_ src: String, _ all: [String: Progress]) {
        // Keep the newest 600 entries.
        let kept = all.count <= 600 ? all : Dictionary(uniqueKeysWithValues: all.sorted { $0.value.ts > $1.value.ts }.prefix(600).map { ($0.key, $0.value) })
        defaults.set(try? JSONEncoder().encode(kept), forKey: key(src, "prog"))
    }

    /// Forgets everything that belongs to a removed service.
    static func forget(_ src: String) {
        for k in defaults.dictionaryRepresentation().keys where k.hasSuffix(":\(src)") { defaults.removeObject(forKey: k) }
    }

    #if DEBUG
    static func resetForTests() {
        SecItemDelete(keychainQuery as CFDictionary)
        if let id = Bundle.main.bundleIdentifier { defaults.removePersistentDomain(forName: id) }
        Net.clearCache()
    }
    #endif
}
