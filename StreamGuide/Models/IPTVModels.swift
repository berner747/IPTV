import Foundation

struct AuthResponse: Decodable {
    let userInfo: UserInfo?
    let serverInfo: ServerInfo?

    enum CodingKeys: String, CodingKey {
        case userInfo = "user_info"
        case serverInfo = "server_info"
    }
}

struct UserInfo: Decodable {
    let username: String?
    let status: String?
    let expDate: String?
    let isTrial: String?
    let activeCons: String?
    let maxConnections: String?
    let message: String?
    let auth: Int?

    enum CodingKeys: String, CodingKey {
        case username, status, message, auth
        case expDate = "exp_date"
        case isTrial = "is_trial"
        case activeCons = "active_cons"
        case maxConnections = "max_connections"
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        username = try? container.decode(String.self, forKey: .username)
        status = try? container.decode(String.self, forKey: .status)
        expDate = try? container.decodeFlexibleString(forKey: .expDate)
        isTrial = try? container.decodeFlexibleString(forKey: .isTrial)
        activeCons = try? container.decodeFlexibleString(forKey: .activeCons)
        maxConnections = try? container.decodeFlexibleString(forKey: .maxConnections)
        message = try? container.decode(String.self, forKey: .message)
        if let intAuth = try? container.decode(Int.self, forKey: .auth) {
            auth = intAuth
        } else if let stringAuth = try? container.decode(String.self, forKey: .auth), let value = Int(stringAuth) {
            auth = value
        } else {
            auth = nil
        }
    }

    var isActive: Bool {
        if let auth, auth == 0 {
            return false
        }
        if let status, !status.isEmpty {
            return status.lowercased() == "active"
        }
        return auth == 1 || username != nil
    }
}

struct ServerInfo: Decodable {
    let url: String?
    let port: String?
    let httpsPort: String?
    let serverProtocol: String?
    let timezone: String?

    enum CodingKeys: String, CodingKey {
        case url, port, timezone
        case httpsPort = "https_port"
        case serverProtocol = "server_protocol"
    }
}

struct Category: Identifiable, Decodable, Hashable {
    let categoryId: String
    let categoryName: String
    let parentId: Int?

    var id: String { categoryId }

    enum CodingKeys: String, CodingKey {
        case categoryId = "category_id"
        case categoryName = "category_name"
        case parentId = "parent_id"
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        if let stringId = try? container.decode(String.self, forKey: .categoryId) {
            categoryId = stringId
        } else if let intId = try? container.decode(Int.self, forKey: .categoryId) {
            categoryId = String(intId)
        } else {
            categoryId = UUID().uuidString
        }
        categoryName = (try? container.decode(String.self, forKey: .categoryName)) ?? "Unknown"
        parentId = try? container.decode(Int.self, forKey: .parentId)
    }

    init(categoryId: String, categoryName: String, parentId: Int? = nil) {
        self.categoryId = categoryId
        self.categoryName = categoryName
        self.parentId = parentId
    }
}

struct LiveChannel: Identifiable, Decodable, Hashable {
    let num: Int?
    let name: String
    let streamType: String?
    let streamId: Int
    let streamIcon: String?
    let epgChannelId: String?
    let categoryId: String?
    let tvArchive: Int?
    let directSource: String?

    var id: Int { streamId }

    enum CodingKeys: String, CodingKey {
        case num, name
        case streamType = "stream_type"
        case streamId = "stream_id"
        case streamIcon = "stream_icon"
        case epgChannelId = "epg_channel_id"
        case categoryId = "category_id"
        case tvArchive = "tv_archive"
        case directSource = "direct_source"
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        num = try? container.decode(Int.self, forKey: .num)
        name = (try? container.decode(String.self, forKey: .name)) ?? "Channel"
        streamType = try? container.decode(String.self, forKey: .streamType)
        if let id = try? container.decode(Int.self, forKey: .streamId) {
            streamId = id
        } else if let idString = try? container.decode(String.self, forKey: .streamId), let id = Int(idString) {
            streamId = id
        } else {
            throw DecodingError.dataCorruptedError(forKey: .streamId, in: container, debugDescription: "Missing stream_id")
        }
        streamIcon = try? container.decode(String.self, forKey: .streamIcon)
        epgChannelId = try? container.decode(String.self, forKey: .epgChannelId)
        if let category = try? container.decode(String.self, forKey: .categoryId) {
            categoryId = category
        } else if let category = try? container.decode(Int.self, forKey: .categoryId) {
            categoryId = String(category)
        } else {
            categoryId = nil
        }
        tvArchive = try? container.decode(Int.self, forKey: .tvArchive)
        directSource = try? container.decode(String.self, forKey: .directSource)
    }
}

struct VODItem: Identifiable, Decodable, Hashable {
    let num: Int?
    let name: String
    let streamType: String?
    let streamId: Int
    let streamIcon: String?
    let rating: String?
    let rating5based: Double?
    let categoryId: String?
    let containerExtension: String?
    let plot: String?
    let cast: String?
    let director: String?
    let genre: String?
    let releaseDate: String?
    let duration: String?

    var id: Int { streamId }

    enum CodingKeys: String, CodingKey {
        case num, name, rating, plot, cast, director, genre, duration
        case streamType = "stream_type"
        case streamId = "stream_id"
        case streamIcon = "stream_icon"
        case rating5based = "rating_5based"
        case categoryId = "category_id"
        case containerExtension = "container_extension"
        case releaseDate = "releasedate"
        case altReleaseDate = "releaseDate"
        case info
    }

    private enum InfoKeys: String, CodingKey {
        case plot, cast, director, genre, duration
        case movieImage = "movie_image"
        case rating
        case releaseDate = "releasedate"
        case altReleaseDate = "release_date"
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        num = try? container.decode(Int.self, forKey: .num)
        name = (try? container.decode(String.self, forKey: .name)) ?? "Movie"
        streamType = try? container.decode(String.self, forKey: .streamType)
        if let id = try? container.decode(Int.self, forKey: .streamId) {
            streamId = id
        } else if let idString = try? container.decode(String.self, forKey: .streamId), let id = Int(idString) {
            streamId = id
        } else {
            throw DecodingError.dataCorruptedError(forKey: .streamId, in: container, debugDescription: "Missing stream_id")
        }
        streamIcon = try? container.decode(String.self, forKey: .streamIcon)
        rating = try? container.decode(String.self, forKey: .rating)
        rating5based = try? container.decode(Double.self, forKey: .rating5based)
        if let category = try? container.decode(String.self, forKey: .categoryId) {
            categoryId = category
        } else if let category = try? container.decode(Int.self, forKey: .categoryId) {
            categoryId = String(category)
        } else {
            categoryId = nil
        }
        containerExtension = try? container.decode(String.self, forKey: .containerExtension)

        if let info = try? container.nestedContainer(keyedBy: InfoKeys.self, forKey: .info) {
            plot = try? info.decode(String.self, forKey: .plot)
            cast = try? info.decode(String.self, forKey: .cast)
            director = try? info.decode(String.self, forKey: .director)
            genre = try? info.decode(String.self, forKey: .genre)
            duration = try? info.decode(String.self, forKey: .duration)
            releaseDate = (try? info.decode(String.self, forKey: .releaseDate))
                ?? (try? info.decode(String.self, forKey: .altReleaseDate))
        } else {
            plot = try? container.decode(String.self, forKey: .plot)
            cast = try? container.decode(String.self, forKey: .cast)
            director = try? container.decode(String.self, forKey: .director)
            genre = try? container.decode(String.self, forKey: .genre)
            duration = try? container.decode(String.self, forKey: .duration)
            releaseDate = (try? container.decode(String.self, forKey: .releaseDate))
                ?? (try? container.decode(String.self, forKey: .altReleaseDate))
        }
    }
}

struct SeriesItem: Identifiable, Decodable, Hashable {
    let num: Int?
    let name: String
    let seriesId: Int
    let cover: String?
    let plot: String?
    let cast: String?
    let director: String?
    let genre: String?
    let releaseDate: String?
    let rating: String?
    let rating5based: Double?
    let categoryId: String?

    var id: Int { seriesId }

    enum CodingKeys: String, CodingKey {
        case num, name, cover, plot, cast, director, genre, rating
        case seriesId = "series_id"
        case releaseDate = "releaseDate"
        case altReleaseDate = "releasedate"
        case rating5based = "rating_5based"
        case categoryId = "category_id"
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        num = try? container.decode(Int.self, forKey: .num)
        name = (try? container.decode(String.self, forKey: .name)) ?? "Series"
        if let id = try? container.decode(Int.self, forKey: .seriesId) {
            seriesId = id
        } else if let idString = try? container.decode(String.self, forKey: .seriesId), let id = Int(idString) {
            seriesId = id
        } else {
            throw DecodingError.dataCorruptedError(forKey: .seriesId, in: container, debugDescription: "Missing series_id")
        }
        cover = try? container.decode(String.self, forKey: .cover)
        plot = try? container.decode(String.self, forKey: .plot)
        cast = try? container.decode(String.self, forKey: .cast)
        director = try? container.decode(String.self, forKey: .director)
        genre = try? container.decode(String.self, forKey: .genre)
        releaseDate = (try? container.decode(String.self, forKey: .releaseDate))
            ?? (try? container.decode(String.self, forKey: .altReleaseDate))
        rating = try? container.decode(String.self, forKey: .rating)
        rating5based = try? container.decode(Double.self, forKey: .rating5based)
        if let category = try? container.decode(String.self, forKey: .categoryId) {
            categoryId = category
        } else if let category = try? container.decode(Int.self, forKey: .categoryId) {
            categoryId = String(category)
        } else {
            categoryId = nil
        }
    }
}

struct SeriesInfoResponse: Decodable {
    let seasons: [SeriesSeason]?
    let info: SeriesDetails?
    let episodes: [String: [SeriesEpisode]]?

    enum CodingKeys: String, CodingKey {
        case seasons, info, episodes
    }
}

struct SeriesDetails: Decodable {
    let name: String?
    let cover: String?
    let plot: String?
    let cast: String?
    let director: String?
    let genre: String?
    let releaseDate: String?
    let rating: String?

    enum CodingKeys: String, CodingKey {
        case name, cover, plot, cast, director, genre, rating
        case releaseDate = "releaseDate"
        case altReleaseDate = "releasedate"
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        name = try? container.decode(String.self, forKey: .name)
        cover = try? container.decode(String.self, forKey: .cover)
        plot = try? container.decode(String.self, forKey: .plot)
        cast = try? container.decode(String.self, forKey: .cast)
        director = try? container.decode(String.self, forKey: .director)
        genre = try? container.decode(String.self, forKey: .genre)
        rating = try? container.decode(String.self, forKey: .rating)
        releaseDate = (try? container.decode(String.self, forKey: .releaseDate))
            ?? (try? container.decode(String.self, forKey: .altReleaseDate))
    }
}

struct SeriesSeason: Identifiable, Decodable, Hashable {
    let airDate: String?
    let episodeCount: Int?
    let name: String?
    let overview: String?
    let seasonNumber: Int?
    let cover: String?

    var id: Int { seasonNumber ?? 0 }

    enum CodingKeys: String, CodingKey {
        case name, overview, cover
        case airDate = "air_date"
        case episodeCount = "episode_count"
        case seasonNumber = "season_number"
    }
}

struct SeriesEpisode: Identifiable, Decodable, Hashable {
    let id: String
    let episodeNum: Int?
    let title: String?
    let containerExtension: String?
    let info: EpisodeInfo?
    let customSid: String?
    let added: String?
    let season: Int?
    let directSource: String?

    enum CodingKeys: String, CodingKey {
        case id, title, info, added, season
        case episodeNum = "episode_num"
        case containerExtension = "container_extension"
        case customSid = "custom_sid"
        case directSource = "direct_source"
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        if let stringId = try? container.decode(String.self, forKey: .id) {
            id = stringId
        } else if let intId = try? container.decode(Int.self, forKey: .id) {
            id = String(intId)
        } else {
            id = UUID().uuidString
        }
        episodeNum = try? container.decode(Int.self, forKey: .episodeNum)
        title = try? container.decode(String.self, forKey: .title)
        containerExtension = try? container.decode(String.self, forKey: .containerExtension)
        info = try? container.decode(EpisodeInfo.self, forKey: .info)
        customSid = try? container.decode(String.self, forKey: .customSid)
        added = try? container.decode(String.self, forKey: .added)
        season = try? container.decode(Int.self, forKey: .season)
        directSource = try? container.decode(String.self, forKey: .directSource)
    }

    var displayTitle: String {
        let number = episodeNum.map { "E\($0)" } ?? "Episode"
        if let title, !title.isEmpty {
            return "\(number) · \(title)"
        }
        return number
    }
}

struct EpisodeInfo: Decodable, Hashable {
    let movieImage: String?
    let plot: String?
    let releaseDate: String?
    let durationSecs: Int?
    let duration: String?
    let rating: Double?

    enum CodingKeys: String, CodingKey {
        case plot, duration, rating
        case movieImage = "movie_image"
        case releaseDate = "releasedate"
        case durationSecs = "duration_secs"
    }
}

struct EPGListing: Identifiable, Decodable, Hashable {
    let id: String
    let epgId: String?
    let title: String
    let lang: String?
    let start: String?
    let end: String?
    let description: String?
    let channelId: String?
    let startTimestamp: String?
    let stopTimestamp: String?

    enum CodingKeys: String, CodingKey {
        case id, title, lang, start, end, description
        case epgId = "epg_id"
        case channelId = "channel_id"
        case startTimestamp = "start_timestamp"
        case stopTimestamp = "stop_timestamp"
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        if let stringId = try? container.decode(String.self, forKey: .id) {
            id = stringId
        } else if let intId = try? container.decode(Int.self, forKey: .id) {
            id = String(intId)
        } else {
            id = UUID().uuidString
        }
        epgId = try? container.decode(String.self, forKey: .epgId)
        title = decodeMaybeBase64((try? container.decode(String.self, forKey: .title)) ?? "Program")
        lang = try? container.decode(String.self, forKey: .lang)
        start = try? container.decode(String.self, forKey: .start)
        end = try? container.decode(String.self, forKey: .end)
        description = decodeMaybeBase64(try? container.decode(String.self, forKey: .description))
        channelId = try? container.decode(String.self, forKey: .channelId)
        startTimestamp = try? container.decodeFlexibleString(forKey: .startTimestamp)
        stopTimestamp = try? container.decodeFlexibleString(forKey: .stopTimestamp)
    }

    var startDate: Date? {
        Self.parseDate(startTimestamp: startTimestamp, fallback: start)
    }

    var endDate: Date? {
        Self.parseDate(startTimestamp: stopTimestamp, fallback: end)
    }

    var isNow: Bool {
        guard let startDate, let endDate else { return false }
        let now = Date()
        return now >= startDate && now <= endDate
    }

    private static func parseDate(startTimestamp: String?, fallback: String?) -> Date? {
        if let startTimestamp, let seconds = Double(startTimestamp) {
            return Date(timeIntervalSince1970: seconds)
        }
        if let fallback {
            let formats = [
                "yyyy-MM-dd HH:mm:ss",
                "yyyyMMddHHmmss Z",
                "yyyyMMddHHmmss"
            ]
            let formatter = DateFormatter()
            formatter.locale = Locale(identifier: "en_US_POSIX")
            for format in formats {
                formatter.dateFormat = format
                if let date = formatter.date(from: fallback) {
                    return date
                }
            }
        }
        return nil
    }
}

struct ShortEPGResponse: Decodable {
    let epgListings: [EPGListing]?

    enum CodingKeys: String, CodingKey {
        case epgListings = "epg_listings"
    }
}

struct PlaybackItem: Identifiable, Hashable {
    let id = UUID()
    let title: String
    let subtitle: String?
    let streamURL: URL
    let artworkURL: URL?
}

private func decodeMaybeBase64(_ value: String?) -> String? {
    guard let value else { return nil }
    if let data = Data(base64Encoded: value), let decoded = String(data: data, encoding: .utf8), !decoded.isEmpty {
        return decoded
    }
    return value
}

private extension KeyedDecodingContainer {
    func decodeFlexibleString(forKey key: Key) throws -> String {
        if let string = try? decode(String.self, forKey: key) {
            return string
        }
        if let intValue = try? decode(Int.self, forKey: key) {
            return String(intValue)
        }
        if let doubleValue = try? decode(Double.self, forKey: key) {
            return String(Int(doubleValue))
        }
        throw DecodingError.dataCorruptedError(forKey: key, in: self, debugDescription: "Expected string-compatible value")
    }
}
