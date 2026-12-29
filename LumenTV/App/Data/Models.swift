import Foundation

enum SourceType: String, Codable { case xtream, m3u }

struct Source: Codable, Identifiable, Equatable {
    var id: String
    var type: SourceType
    var name: String
    var server = ""
    var username = ""
    var password = ""
    var url = ""
    var epgUrl = ""
}

struct Category: Identifiable, Hashable {
    let id: String
    let name: String
}

struct Channel: Identifiable, Hashable {
    let id: String
    let num: Int
    let name: String
    let logo: String
    let epgId: String
    var tvgName = ""
    let cat: String
    var streamId = ""
    var url = ""
}

/// What the library grid needs to know about a movie or a show.
protocol LibraryItem: Identifiable, Hashable {
    var id: String { get }
    var name: String { get }
    var poster: String { get }
    var cat: String { get }
    var rating: Double { get }
    var added: Int { get }
    var year: String { get }
}

struct Movie: LibraryItem {
    let id: String
    let name: String
    let poster: String
    let cat: String
    var rating = 0.0
    var added = 0
    var year = ""
    var streamId = ""
    var ext = "mp4"
    var url = ""
}

struct M3uEpisode: Hashable {
    let name: String
    let url: String
    let logo: String
    let season: Int
    let episode: Int
}

struct Series: LibraryItem {
    let id: String
    let name: String
    let poster: String
    let cat: String
    var rating = 0.0
    var added = 0
    var plot = ""
    var year = ""
    var genre = ""
    var seriesId = ""
    var m3uEpisodes: [M3uEpisode] = []
}

struct Episode: Identifiable, Hashable {
    let id: String
    let season: Int
    let num: Int
    let title: String
    var plot = ""
    var image = ""
    var duration = ""
    let url: String
}

struct Season: Identifiable, Hashable {
    let num: Int
    let episodes: [Episode]
    var id: Int { num }
}

/// Extra details for a movie or series, fetched when its page is opened.
struct Details {
    var plot = ""
    var genre = ""
    var cast = ""
    var director = ""
    var year = ""
    var duration = ""
    var rating = 0.0
    var backdrop = ""
    var poster = ""
    var playUrl = ""
    var seasons: [Season] = []
}

struct Programme: Codable, Hashable {
    let start: Date
    let stop: Date
    let title: String
    let desc: String

    func progress(at now: Date) -> Double {
        let length = stop.timeIntervalSince(start)
        return length > 0 ? min(1, max(0, now.timeIntervalSince(start) / length)) : 0
    }
}

struct LiveData {
    let categories: [Category]
    let channels: [Channel]
}

struct Library<Item: LibraryItem> {
    let categories: [Category]
    let items: [Item]
}

struct AccountInfo: Equatable {
    let status: String
    let expires: Date?
    let activeCons: Int
    let maxCons: Int
}

struct LumenError: LocalizedError {
    let message: String
    init(_ message: String) { self.message = message }
    var errorDescription: String? { message }
}
