import Foundation

/// Parses an M3U playlist into live channels, movies and series (episodes grouped by show).
enum M3u {
    struct Parsed {
        let epgUrl: String
        let live: LiveData
        let movies: Library<Movie>
        let series: Library<Series>
    }

    private struct Entry {
        let name, logo: String
        var group: String
        let epgId, tvgName: String
        let chno: Int
        var url = ""
    }

    private static let attr = Pattern("([\\w-]+)=\"([^\"]*)\"")
    private static let episode = Pattern("^(.*?)[\\s._\\-|]*S(\\d{1,2})\\s*[._-]?\\s*E(\\d{1,4})\\b", ignoreCase: true)
    private static let guideAttr = Pattern("(?:url-tvg|x-tvg-url)=\"([^\"]+)\"", ignoreCase: true)
    private static let year = Pattern("\\((\\d{4})\\)")
    private static let videoExt: Set<String> = ["mp4", "mkv", "webm", "mov", "m4v", "avi", "wmv", "mpg", "mpeg"]

    static func ext(of url: String) -> String {
        let full = url.prefix { $0 != "?" && $0 != "#" }
        let path = full.range(of: "://").map { full[$0.upperBound...] } ?? full // so a bare host has no extension
        guard let dot = path.lastIndex(of: "."), let slash = path.lastIndex(of: "/"), dot > slash else { return "" }
        let e = path[path.index(after: dot)...].lowercased()
        return (2...5).contains(e.count) && e.allSatisfy { $0.isLetter || $0.isNumber } ? e : ""
    }

    static func load(_ src: Source, refresh: Bool) async throws -> Parsed {
        let data = try Data(contentsOf: await Net.fetchFile(src.url, ttl: Xtream.listTTL, refresh: refresh))
        return try parse(String(decoding: data, as: UTF8.self))
    }

    static func parse(_ text: String) throws -> Parsed {
        var epgUrl = "", entries: [Entry] = [], current: Entry?, sawExtinf = false
        text.enumerateLines { raw, _ in
            let line = raw.trimmingCharacters(in: .whitespaces.union(CharacterSet(charactersIn: "\u{FEFF}")))
            if line.isEmpty { return }
            if line.hasPrefix("#EXTM3U") {
                if let g = guideAttr.groups(line) { epgUrl = g[1].split(separator: ",").first.map { $0.trimmingCharacters(in: .whitespaces) } ?? "" }
            } else if line.hasPrefix("#EXTINF") {
                sawExtinf = true
                let a = Dictionary(attr.allGroups(line).map { ($0[1].lowercased(), $0[2]) }) { $1 }
                let rest = attr.removing(from: line)
                let title = rest.firstIndex(of: ",").map { rest[rest.index(after: $0)...].trimmingCharacters(in: .whitespaces) } ?? ""
                current = Entry(name: title.isEmpty ? a["tvg-name"] ?? "Unknown" : title, logo: a["tvg-logo"] ?? "",
                                group: a["group-title"] ?? "", epgId: a["tvg-id"] ?? "", tvgName: a["tvg-name"] ?? "",
                                chno: a["tvg-chno"].flatMap { Int($0) } ?? 0)
            } else if line.hasPrefix("#EXTGRP:") {
                if current?.group.isEmpty == true { current?.group = line.dropFirst(8).trimmingCharacters(in: .whitespaces) }
            } else if !line.hasPrefix("#"), var e = current {
                e.url = line
                entries.append(e)
                current = nil
            }
        }
        guard sawExtinf else { throw LumenError("That link did not return an M3U playlist.") }

        var live: [Entry] = [], movies: [Entry] = []
        var shows: [(name: String, first: Entry, episodes: [M3uEpisode])] = [], showIndex: [String: Int] = [:]
        for e in entries {
            let u = e.url.lowercased(), ep = episode.groups(e.name)
            let isVideo = videoExt.contains(ext(of: e.url))
            if u.contains("/series/") || (isVideo && !u.contains("/movie/")), let ep {
                let trimmed = ep[1].trimmingCharacters(in: CharacterSet(charactersIn: " ._-|"))
                let show = trimmed.isEmpty ? e.name : trimmed
                let key = "\(e.group)|\(show)".lowercased()
                let item = M3uEpisode(name: e.name, url: e.url, logo: e.logo, season: Int(ep[2]) ?? 1, episode: Int(ep[3]) ?? 0)
                if let i = showIndex[key] { shows[i].episodes.append(item) } else {
                    showIndex[key] = shows.count
                    shows.append((show, e, [item]))
                }
            } else if isVideo || u.contains("/movie/") || u.contains("/series/") {
                movies.append(e)
            } else {
                live.append(e)
            }
        }

        func group(_ e: Entry) -> String { e.group.isEmpty ? "Uncategorized" : e.group }
        func cats(_ list: [Entry]) -> [Category] {
            var seen = Set<String>()
            return list.map(group).filter { seen.insert($0).inserted }.map { Category(id: $0, name: $0) }
        }
        return Parsed(
            epgUrl: epgUrl,
            live: LiveData(categories: cats(live), channels: live.enumerated().map { i, e in
                Channel(id: "c\(i):\(e.name)", num: e.chno > 0 ? e.chno : i + 1, name: e.name, logo: e.logo, epgId: e.epgId,
                        tvgName: e.tvgName, cat: group(e), url: e.url)
            }),
            movies: Library(categories: cats(movies), items: movies.enumerated().map { i, e in
                Movie(id: "m\(i)", name: e.name, poster: e.logo, cat: group(e), year: year.groups(e.name)?[1] ?? "", ext: ext(of: e.url), url: e.url)
            }),
            series: Library(categories: cats(shows.map(\.first)), items: shows.enumerated().map { i, s in
                Series(id: "s\(i):\(s.name)", name: s.name, poster: s.first.logo, cat: group(s.first), m3uEpisodes: s.episodes)
            }))
    }

    static func seriesDetails(_ s: Series) -> Details {
        let bySeason = Dictionary(grouping: Array(s.m3uEpisodes.enumerated()), by: \.element.season)
        return Details(poster: s.poster, seasons: bySeason.keys.sorted().map { n in
            Season(num: n, episodes: bySeason[n]!.map { i, e in
                Episode(id: "e\(s.id):\(i)", season: n, num: e.episode, title: e.name, image: e.logo == s.poster ? "" : e.logo, url: e.url)
            }.sorted { $0.num < $1.num })
        })
    }
}
