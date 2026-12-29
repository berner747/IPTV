import Foundation

/// Loads data for one service, off the main thread.
actor Repo {
    let source: Source
    private var m3u: M3u.Parsed?
    private var xtream: Xtream? { source.type == .xtream ? Xtream(src: source) : nil }

    init(_ source: Source) { self.source = source }

    private func playlist(_ refresh: Bool) async throws -> M3u.Parsed {
        if !refresh, let m3u { return m3u }
        let p = try await M3u.load(source, refresh: refresh)
        m3u = p
        return p
    }

    func live(refresh: Bool) async throws -> LiveData {
        if let xtream { return try await xtream.live(refresh) }
        return try await playlist(refresh).live
    }

    func movies(refresh: Bool) async throws -> Library<Movie> {
        if let xtream { return try await xtream.movies(refresh) }
        return try await playlist(refresh).movies
    }

    func series(refresh: Bool) async throws -> Library<Series> {
        if let xtream { return try await xtream.series(refresh) }
        return try await playlist(refresh).series
    }

    nonisolated func liveUrls(_ ch: Channel) -> [String] {
        source.type == .xtream ? Xtream(src: source).liveUrls(ch) : [ch.url]
    }

    func details(_ m: Movie) async -> Details {
        guard let xtream else { return Details(year: m.year, poster: m.poster, playUrl: m.url) }
        return (try? await xtream.movieDetails(m)) ?? Details(rating: m.rating, poster: m.poster, playUrl: xtream.movieUrl(m))
    }

    func details(_ s: Series) async throws -> Details {
        if let xtream { return try await xtream.seriesDetails(s) }
        return M3u.seriesDetails(s)
    }

    func shortEpg(_ ch: Channel) async -> [Programme] { (try? await xtream?.shortEpg(ch)) ?? [] }

    func account() async -> AccountInfo? { try? await xtream?.auth() }

    func guide(refresh: Bool) async throws -> Guide? {
        var url = xtream?.epgUrl ?? source.epgUrl
        if url.isEmpty { url = (try? await playlist(false).epgUrl) ?? "" }
        return url.isEmpty ? nil : try await Epg.load(url, refresh: refresh)
    }

    /// Checks a new service before it is saved.
    static func validate(_ s: Source) async throws -> String {
        switch s.type {
        case .xtream:
            return "Connected. Account status: \(try await Xtream(src: s).auth().status.lowercased())."
        case .m3u:
            let p = try await M3u.load(s, refresh: true)
            return "Found \(p.live.channels.count) channels, \(p.movies.items.count) movies and \(p.series.items.count) shows."
        }
    }
}
