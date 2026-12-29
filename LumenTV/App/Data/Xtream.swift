import Foundation

/// A loosely typed JSON object: providers mix strings, numbers and nulls freely.
struct Fields {
    let raw: [String: Any]
    init(_ any: Any?) { raw = any as? [String: Any] ?? [:] }

    subscript(_ key: String) -> String {
        switch raw[key] {
        case let s as String: s
        case let n as NSNumber: n.stringValue
        default: ""
        }
    }

    func first(_ keys: String...) -> String { keys.lazy.map { self[$0] }.first { !$0.isEmpty } ?? "" }
    func object(_ key: String) -> Fields { Fields(raw[key]) }

    /// A field that is either a string or a list of strings.
    func firstString(_ key: String) -> String { (raw[key] as? [Any])?.first as? String ?? self[key] }
}

/// Xtream Codes "player_api.php" client.
struct Xtream {
    let src: Source
    static let listTTL: TimeInterval = 6 * 3600

    static func encode(_ s: String) -> String {
        var allowed = CharacterSet.alphanumerics
        allowed.insert(charactersIn: "-._~")
        return s.addingPercentEncoding(withAllowedCharacters: allowed) ?? s
    }

    private var base: String { src.server.hasSuffix("/") ? String(src.server.dropLast()) : src.server }
    private var login: String { "username=\(Self.encode(src.username))&password=\(Self.encode(src.password))" }
    private var cred: String { "\(Self.encode(src.username))/\(Self.encode(src.password))" }
    private func api(_ action: String = "", _ extra: String = "") -> String {
        "\(base)/player_api.php?\(login)" + (action.isEmpty ? "" : "&action=\(action)") + extra
    }

    func auth() async throws -> AccountInfo {
        let data = try await Net.fetch(api())
        guard let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            throw LumenError("The server didn't answer like an Xtream Codes service. Check the server address.")
        }
        let user = Fields(json).object("user_info")
        guard !user.raw.isEmpty, user["auth"] != "0" else {
            throw LumenError("Login failed. Check the server address, username and password.")
        }
        return AccountInfo(
            status: user["status"].isEmpty ? "Active" : user["status"],
            expires: Double(user["exp_date"]).flatMap { $0 > 0 ? Date(timeIntervalSince1970: $0) : nil },
            activeCons: Int(user["active_cons"]) ?? 0,
            maxCons: Int(user["max_connections"]) ?? 0)
    }

    // MARK: Lists
    private func list(_ action: String, _ refresh: Bool) async throws -> [Fields] {
        let file = try await Net.fetchFile(api(action), ttl: Self.listTTL, refresh: refresh)
        return Self.objects(try Data(contentsOf: file))
    }

    /// Accepts an array of objects, or an object whose values are objects.
    static func objects(_ data: Data) -> [Fields] {
        switch try? JSONSerialization.jsonObject(with: data) {
        case let a as [Any]: a.compactMap { $0 as? [String: Any] }.map(Fields.init)
        case let d as [String: Any]: d.values.compactMap { $0 as? [String: Any] }.map(Fields.init)
        default: []
        }
    }

    private func categories(_ action: String, _ refresh: Bool) async throws -> [Category] {
        try await list(action, refresh).map { Category(id: $0["category_id"], name: $0["category_name"].isEmpty ? "Other" : $0["category_name"]) }
    }

    func live(_ refresh: Bool) async throws -> LiveData {
        let cats = try await categories("get_live_categories", refresh)
        var seen = Set<String>()
        let items = try await list("get_live_streams", refresh).filter { !$0["stream_id"].isEmpty && seen.insert($0["stream_id"]).inserted }
        return LiveData(categories: cats, channels: items.enumerated().map { i, m in
            Channel(id: "x" + m["stream_id"], num: Int(m["num"]) ?? i + 1, name: m["name"], logo: m["stream_icon"],
                    epgId: m["epg_channel_id"], cat: m["category_id"], streamId: m["stream_id"])
        })
    }

    func movies(_ refresh: Bool) async throws -> Library<Movie> {
        let cats = try await categories("get_vod_categories", refresh)
        var seen = Set<String>()
        let items = try await list("get_vod_streams", refresh).filter { !$0["stream_id"].isEmpty && seen.insert($0["stream_id"]).inserted }
        return Library(categories: cats, items: items.map { m in
            Movie(id: "m" + m["stream_id"], name: m["name"], poster: m["stream_icon"], cat: m["category_id"],
                  rating: Double(m["rating"]) ?? 0, added: Int(m["added"]) ?? 0, streamId: m["stream_id"],
                  ext: m["container_extension"].isEmpty ? "mp4" : m["container_extension"])
        })
    }

    func series(_ refresh: Bool) async throws -> Library<Series> {
        let cats = try await categories("get_series_categories", refresh)
        var seen = Set<String>()
        let items = try await list("get_series", refresh).filter { !$0["series_id"].isEmpty && seen.insert($0["series_id"]).inserted }
        return Library(categories: cats, items: items.map { m in
            Series(id: "s" + m["series_id"], name: m["name"], poster: m["cover"], cat: m["category_id"],
                   rating: Double(m["rating"]) ?? 0, added: Int(m["last_modified"]) ?? 0, plot: m["plot"],
                   year: String(m.first("releaseDate", "release_date").prefix(4)), genre: m["genre"], seriesId: m["series_id"])
        })
    }

    // MARK: Playback addresses
    func liveUrls(_ ch: Channel) -> [String] {
        (Store.liveFormat == "m3u8" ? ["m3u8", "ts"] : ["ts", "m3u8"]).map { "\(base)/live/\(cred)/\(ch.streamId).\($0)" }
    }

    func movieUrl(_ m: Movie, ext: String? = nil) -> String { "\(base)/movie/\(cred)/\(m.streamId).\(ext ?? m.ext)" }

    // MARK: Details
    func movieDetails(_ m: Movie) async throws -> Details {
        let file = try await Net.fetchFile(api("get_vod_info", "&vod_id=\(m.streamId)"), ttl: 24 * 3600)
        let o = Fields(try JSONSerialization.jsonObject(with: Data(contentsOf: file)))
        let i = o.object("info")
        let ext = o.object("movie_data")["container_extension"]
        return Details(
            plot: i.first("plot", "description"), genre: i["genre"], cast: i.first("cast", "actors"), director: i["director"],
            year: String(i.first("releasedate", "release_date").prefix(4)), duration: i["duration"],
            rating: Double(i["rating"]) ?? m.rating, backdrop: i.firstString("backdrop_path"),
            poster: i["movie_image"].isEmpty ? m.poster : i["movie_image"], playUrl: movieUrl(m, ext: ext.isEmpty ? nil : ext))
    }

    func seriesDetails(_ s: Series) async throws -> Details {
        let file = try await Net.fetchFile(api("get_series_info", "&series_id=\(s.seriesId)"), ttl: Self.listTTL)
        return parseSeries(s, try JSONSerialization.jsonObject(with: Data(contentsOf: file)))
    }

    func parseSeries(_ s: Series, _ json: Any) -> Details {
        let o = Fields(json)
        var bySeason: [Int: [Episode]] = [:]
        func add(_ any: Any, _ seasonKey: String?) {
            let e = Fields(any)
            guard !e["id"].isEmpty else { return }
            let season = Int(e["season"]) ?? seasonKey.flatMap { Int($0) } ?? 1
            let info = e.object("info"), num = Int(e["episode_num"]) ?? 0
            let ext = e["container_extension"].isEmpty ? "mp4" : e["container_extension"]
            bySeason[season, default: []].append(Episode(
                id: "e" + e["id"], season: season, num: num, title: e["title"].isEmpty ? "Episode \(num)" : e["title"],
                plot: info["plot"], image: info["movie_image"], duration: info["duration"],
                url: "\(base)/series/\(cred)/\(e["id"]).\(ext)"))
        }
        // Episodes come as {"1": [...]}, [[...], [...]] or a flat list.
        if let seasons = o.raw["episodes"] as? [String: Any] {
            for (k, v) in seasons { (v as? [Any])?.forEach { add($0, k) } }
        } else if let list = o.raw["episodes"] as? [Any] {
            for x in list {
                if let nested = x as? [Any] { nested.forEach { add($0, nil) } } else { add(x, nil) }
            }
        }
        let i = o.object("info")
        let year = i.first("releaseDate", "release_date")
        return Details(
            plot: i["plot"].isEmpty ? s.plot : i["plot"], genre: i["genre"].isEmpty ? s.genre : i["genre"],
            cast: i["cast"], director: i["director"], year: String((year.isEmpty ? s.year : year).prefix(4)),
            rating: Double(i["rating"]) ?? s.rating, backdrop: i.firstString("backdrop_path"),
            poster: i["cover"].isEmpty ? s.poster : i["cover"],
            seasons: bySeason.keys.sorted().map { n in Season(num: n, episodes: bySeason[n]!.sorted { $0.num < $1.num }) })
    }

    /// Short guide for one channel, used when the XMLTV guide has nothing for it.
    func shortEpg(_ ch: Channel) async throws -> [Programme] {
        let o = Fields(try JSONSerialization.jsonObject(with: await Net.fetch(api("get_short_epg", "&stream_id=\(ch.streamId)&limit=12"))))
        func text(_ s: String) -> String { Data(base64Encoded: s).flatMap { String(data: $0, encoding: .utf8) } ?? s }
        return (o.raw["epg_listings"] as? [Any] ?? []).map(Fields.init).compactMap { p in
            guard let start = Double(p["start_timestamp"]), let stop = Double(p["stop_timestamp"]) else { return nil }
            return Programme(start: Date(timeIntervalSince1970: start), stop: Date(timeIntervalSince1970: stop),
                             title: text(p["title"]), desc: text(p["description"]))
        }
    }

    var epgUrl: String { src.epgUrl.isEmpty ? "\(base)/xmltv.php?\(login)" : src.epgUrl }
}
