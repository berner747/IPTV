import CryptoKit
import Foundation

enum Net {
    static let defaultUserAgent = "VLC/3.0.20 LibVLC/3.0.20"
    static var userAgent: String { Store.userAgent.isEmpty ? defaultUserAgent : Store.userAgent }

    private static let session: URLSession = {
        let c = URLSessionConfiguration.ephemeral
        c.timeoutIntervalForRequest = 60
        c.timeoutIntervalForResource = 600
        return URLSession(configuration: c)
    }()

    static let cacheDir: URL = {
        let dir = URL.cachesDirectory.appending(path: "lumen")
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }()

    static func cacheName(_ url: String) -> String {
        SHA256.hash(data: Data(url.utf8)).prefix(12).map { String(format: "%02x", $0) }.joined()
    }

    static func isFresh(_ file: URL, ttl: TimeInterval) -> Bool {
        guard let modified = try? FileManager.default.attributesOfItem(atPath: file.path)[.modificationDate] as? Date else { return false }
        return Date().timeIntervalSince(modified) < ttl
    }

    private static func request(_ url: String) throws -> URLRequest {
        guard let u = URL(string: url) else { throw LumenError("That address isn't valid.") }
        var r = URLRequest(url: u)
        r.setValue(userAgent, forHTTPHeaderField: "User-Agent")
        return r
    }

    private static func check(_ response: URLResponse) throws {
        if let h = response as? HTTPURLResponse, !(200..<300).contains(h.statusCode) {
            throw LumenError("The provider returned HTTP \(h.statusCode)")
        }
    }

    /// Downloads to a cache file. A cached copy younger than `ttl` is reused; if the download
    /// fails, an older cached copy is returned instead of failing.
    static func fetchFile(_ url: String, ttl: TimeInterval, refresh: Bool = false) async throws -> URL {
        let file = cacheDir.appending(path: cacheName(url))
        if !refresh, isFresh(file, ttl: ttl) { return file }
        do {
            let (tmp, response) = try await session.download(for: request(url))
            defer { try? FileManager.default.removeItem(at: tmp) }
            try check(response)
            try? FileManager.default.removeItem(at: file)
            try FileManager.default.moveItem(at: tmp, to: file)
            return file
        } catch {
            if FileManager.default.fileExists(atPath: file.path) { return file }
            throw friendly(error)
        }
    }

    static func fetch(_ url: String) async throws -> Data {
        do {
            let (data, response) = try await session.data(for: request(url))
            try check(response)
            return data
        } catch { throw friendly(error) }
    }

    static func clearCache() {
        for f in (try? FileManager.default.contentsOfDirectory(at: cacheDir, includingPropertiesForKeys: nil)) ?? [] {
            try? FileManager.default.removeItem(at: f)
        }
    }

    private static func friendly(_ error: Error) -> Error {
        guard let e = error as? URLError else { return error }
        switch e.code {
        case .cannotFindHost, .dnsLookupFailed: return LumenError("Can't reach the server. Check the address and your internet connection.")
        case .timedOut: return LumenError("The server took too long to answer.")
        case .cannotConnectToHost: return LumenError("Couldn't connect to the server.")
        case .notConnectedToInternet: return LumenError("You're not connected to the internet.")
        case .badURL, .unsupportedURL: return LumenError("That address isn't valid.")
        default: return LumenError(e.localizedDescription)
        }
    }
}
