import Foundation
import zlib

/// A trimmed XMLTV guide (about 3 hours back to 36 hours ahead), matched to channels by id or name.
final class Guide: Codable, @unchecked Sendable {
    let programmes: [String: [Programme]]
    private let lower: [String: String]
    private let byName: [String: String]

    init(programmes: [String: [Programme]], names: [String: [String]]) {
        self.programmes = programmes
        lower = Dictionary(programmes.keys.map { ($0.lowercased(), $0) }) { a, _ in a }
        var map: [String: String] = [:]
        for id in programmes.keys.sorted() {
            for n in [id] + (names[id] ?? []) {
                let k = Self.norm(n)
                if !k.isEmpty, map[k] == nil { map[k] = id }
            }
        }
        byName = map
    }

    func programmes(for ch: Channel) -> [Programme] {
        if let p = programmes[ch.epgId] ?? lower[ch.epgId.lowercased()].flatMap({ programmes[$0] }) { return p }
        let id = byName[Self.norm(ch.tvgName.isEmpty ? ch.name : ch.tvgName)] ?? byName[Self.norm(ch.name)]
        return id.flatMap { programmes[$0] } ?? []
    }

    private static let prefix = Pattern("^\\w{2,4}\\s*[:|]\\s*")
    private static let quality = Pattern("\\b(fhd|uhd|hd|sd|4k|hevc|h265|backup|\\d{3,4}p)\\b")
    private static let nonAlnum = Pattern("[^\\p{L}\\p{N}]+")
    static func norm(_ s: String) -> String {
        nonAlnum.removing(from: quality.removing(from: prefix.removing(from: s.lowercased())))
    }
}

enum Epg {
    private static let ttl: TimeInterval = 12 * 3600

    static func load(_ url: String, refresh: Bool) async throws -> Guide {
        let cache = Net.cacheDir.appending(path: Net.cacheName(url) + ".guide")
        if !refresh, Net.isFresh(cache, ttl: ttl), let g = read(cache) { return g }
        do {
            let raw = try await Net.fetchFile(url, ttl: 0, refresh: true)
            defer { try? FileManager.default.removeItem(at: raw) }
            let g = try parse(raw)
            let encoder = PropertyListEncoder()
            encoder.outputFormat = .binary
            try? encoder.encode(g).write(to: cache, options: .atomic)
            return g
        } catch {
            if let g = read(cache) { return g }
            throw error
        }
    }

    private static func read(_ f: URL) -> Guide? {
        (try? Data(contentsOf: f)).flatMap { try? PropertyListDecoder().decode(Guide.self, from: $0) }
    }

    static func parse(_ file: URL, now: Date = Date()) throws -> Guide {
        var xml = file
        if isGzip(file) {
            xml = file.appendingPathExtension("xml")
            try gunzip(file, to: xml)
        }
        defer { if xml != file { try? FileManager.default.removeItem(at: xml) } }
        guard let stream = InputStream(url: xml) else { throw LumenError("The TV guide file couldn't be read.") }
        let reader = XmltvReader(from: now.addingTimeInterval(-3 * 3600), to: now.addingTimeInterval(36 * 3600))
        let parser = XMLParser(stream: stream)
        parser.delegate = reader
        // A damaged guide file: keep whatever was read before the error.
        if !parser.parse(), reader.programmes.isEmpty, reader.names.isEmpty { throw LumenError("The TV guide file couldn't be read.") }
        return Guide(programmes: reader.programmes.mapValues { $0.sorted { $0.start < $1.start } }, names: reader.names)
    }

    private static func isGzip(_ file: URL) -> Bool {
        guard let h = try? FileHandle(forReadingFrom: file) else { return false }
        defer { try? h.close() }
        return (try? h.read(upToCount: 2)) == Data([0x1f, 0x8b])
    }

    private static func gunzip(_ file: URL, to out: URL) throws {
        guard let gz = gzopen(file.path, "rb") else { throw LumenError("The TV guide file couldn't be read.") }
        defer { gzclose(gz) }
        FileManager.default.createFile(atPath: out.path, contents: nil)
        let handle = try FileHandle(forWritingTo: out)
        defer { try? handle.close() }
        var buffer = [UInt8](repeating: 0, count: 1 << 17)
        while true {
            let n = gzread(gz, &buffer, UInt32(buffer.count))
            if n <= 0 { break }
            try handle.write(contentsOf: buffer[0..<Int(n)])
        }
    }

    /// XMLTV time: "20261201153000 +0100". Hand-parsed because guides hold hundreds of thousands of these.
    static func time(_ s: String?) -> Date? {
        guard let u = s.map({ Array($0.utf8) }), u.count >= 12 else { return nil }
        func digit(_ i: Int) -> Int? { i < u.count && (48...57).contains(u[i]) ? Int(u[i]) - 48 : nil }
        func number(_ from: Int, _ len: Int) -> Int? {
            var v = 0
            for i in from..<(from + len) {
                guard let d = digit(i) else { return nil }
                v = v * 10 + d
            }
            return v
        }
        guard let y = number(0, 4), let mo = number(4, 2), let d = number(6, 2), let h = number(8, 2), let mi = number(10, 2),
              (1...12).contains(mo) else { return nil }
        let sec = number(12, 2) ?? 0
        // Days since 1970-01-01 in the proleptic Gregorian calendar.
        let yy = mo <= 2 ? y - 1 : y, era = yy / 400, yoe = yy - era * 400
        let doy = (153 * (mo + (mo > 2 ? -3 : 9)) + 2) / 5 + d - 1
        let days = era * 146_097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719_468
        var t = days * 86_400 + h * 3600 + mi * 60 + sec
        if let sign = u.indices.dropFirst(12).first(where: { u[$0] == 43 || u[$0] == 45 }), let oh = number(sign + 1, 2) {
            let om = number(sign + 3, 2) ?? number(sign + 4, 2) ?? 0
            t += (u[sign] == 43 ? -1 : 1) * (oh * 3600 + om * 60)
        }
        return Date(timeIntervalSince1970: TimeInterval(t))
    }
}

private final class XmltvReader: NSObject, XMLParserDelegate {
    var programmes: [String: [Programme]] = [:]
    var names: [String: [String]] = [:]
    private let from: Date, to: Date
    private var channel: String?
    private var programme: (channel: String, start: Date, stop: Date)?
    private var title = "", desc = "", field = "", text = ""

    init(from: Date, to: Date) {
        self.from = from
        self.to = to
    }

    func parser(_ p: XMLParser, didStartElement name: String, namespaceURI: String?, qualifiedName: String?, attributes a: [String: String]) {
        field = ""
        text = ""
        switch name {
        case "channel": channel = a["id"]
        case "display-name": if channel != nil { field = name }
        case "programme":
            title = ""
            desc = ""
            programme = nil
            if let ch = a["channel"], !ch.isEmpty, let start = Epg.time(a["start"]) {
                let stop = Epg.time(a["stop"]) ?? start.addingTimeInterval(3600)
                if stop >= from, start <= to { programme = (ch, start, stop) }
            }
        case "title": if programme != nil, title.isEmpty { field = name }
        case "desc": if programme != nil, desc.isEmpty { field = name }
        default: break
        }
    }

    func parser(_ p: XMLParser, foundCharacters s: String) { if !field.isEmpty { text += s } }

    func parser(_ p: XMLParser, didEndElement name: String, namespaceURI: String?, qualifiedName: String?) {
        let value = field.isEmpty ? "" : text.trimmingCharacters(in: .whitespacesAndNewlines)
        switch name {
        case "display-name": if let channel, !value.isEmpty { names[channel, default: []].append(value) }
        case "title": if field == name { title = value }
        case "desc": if field == name { desc = value.count > 400 ? value.prefix(397) + "…" : value }
        case "channel": channel = nil
        case "programme":
            if let x = programme { programmes[x.channel, default: []].append(Programme(start: x.start, stop: x.stop, title: title, desc: desc)) }
            programme = nil
        default: break
        }
        field = ""
    }
}
