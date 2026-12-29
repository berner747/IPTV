import XCTest
@testable import LumenTV

final class DataTests: XCTestCase {
    func testNonEnglishRule() {
        for name in ["FR| FILMS", "ARABIC", "|DE| Filme", "TURKISH SERIES", "[ES] Cine", "Кино", "EX-YU | Sport", "Movies (PL)", "Canal+ Sport"] {
            XCTAssertTrue(Categories.isNonEnglish(name), name)
        }
        for name in ["US| NEWS", "UK| SPORTS", "EN - Action", "Kids", "Indiana Sports", "24/7 Shows", "EN - Korean (Eng Sub)"] {
            XCTAssertFalse(Categories.isNonEnglish(name), name)
        }
    }

    func testXmltvTimes() {
        let expected = Date(timeIntervalSince1970: 1_796_135_400) // 2026-12-01 14:30:00 UTC
        XCTAssertEqual(Epg.time("20261201143000 +0000"), expected)
        XCTAssertEqual(Epg.time("20261201153000 +0100"), expected)
        XCTAssertEqual(Epg.time("20261201090000 -0530"), expected)
        XCTAssertEqual(Epg.time("202612011430"), expected)
        XCTAssertNil(Epg.time("soon"))
    }

    func testGuideMatching() throws {
        let xml = """
        <tv><channel id="bbc1.uk"><display-name>UK: BBC One FHD</display-name></channel>
        <programme channel="bbc1.uk" start="20261201143000 +0000" stop="20261201150000 +0000"><title>News &amp; Weather</title><desc>Today</desc></programme>
        <programme channel="bbc1.uk" start="20261101143000 +0000" stop="20261101150000 +0000"><title>Too old</title></programme></tv>
        """
        let file = URL.temporaryDirectory.appending(path: "guide.xml")
        try Data(xml.utf8).write(to: file)
        let g = try Epg.parse(file, now: Date(timeIntervalSince1970: 1_796_135_400))
        let byId = Channel(id: "1", num: 1, name: "x", logo: "", epgId: "BBC1.UK", cat: "")
        let byName = Channel(id: "2", num: 2, name: "BBC One HD", logo: "", epgId: "", cat: "")
        XCTAssertEqual(g.programmes(for: byId).map(\.title), ["News & Weather"])
        XCTAssertEqual(g.programmes(for: byName).map(\.desc), ["Today"])
        let copy = try PropertyListDecoder().decode(Guide.self, from: PropertyListEncoder().encode(g))
        XCTAssertEqual(copy.programmes(for: byName).count, 1, "name matching must survive the cache")
    }

    func testM3u() throws {
        let p = try M3u.parse("""
        #EXTM3U url-tvg="http://guide.example/x.xml"
        #EXTINF:-1 tvg-id="a.us" tvg-logo="http://l/a.png" group-title="News",Channel A, East
        http://s.example/live/1.ts
        #EXTINF:-1 group-title="Films",Some Movie (2021)
        http://s.example/movie/u/p/5.mkv
        #EXTINF:-1 group-title="Shows",My Show S01 E02
        http://s.example/series/u/p/8.mp4
        #EXTINF:-1 group-title="Shows",My Show S01 E01
        http://s.example/series/u/p/7.mp4
        """)
        XCTAssertEqual(p.epgUrl, "http://guide.example/x.xml")
        XCTAssertEqual(p.live.channels.map(\.name), ["Channel A, East"])
        XCTAssertEqual(p.movies.items.first?.year, "2021")
        XCTAssertEqual(p.series.items.map(\.name), ["My Show"])
        XCTAssertEqual(M3u.seriesDetails(p.series.items[0]).seasons.first?.episodes.map(\.num), [1, 2])
        XCTAssertThrowsError(try M3u.parse("<html>"))
        XCTAssertEqual(M3u.ext(of: "http://a.b/c.MP4?x=y.ts"), "mp4")
        XCTAssertEqual(M3u.ext(of: "http://a.tv"), "")
    }

    func testSeriesEpisodeShapes() {
        let x = Xtream(src: Source(id: "1", type: .xtream, name: "", server: "http://h", username: "a b", password: "p/w"))
        let s = Series(id: "s1", name: "S", poster: "", cat: "")
        let ep: [String: Any] = ["id": 7, "episode_num": "2", "title": "T", "container_extension": "mkv"]
        let keyed = x.parseSeries(s, ["episodes": ["3": [ep]], "info": [Any]()])
        XCTAssertEqual(keyed.seasons.first?.num, 3)
        XCTAssertEqual(keyed.seasons.first?.episodes.first?.url, "http://h/series/a%20b/p%2Fw/7.mkv")
        XCTAssertEqual(x.parseSeries(s, ["episodes": [[ep]]]).seasons.first?.num, 1)
    }

    func testServiceForm() throws {
        func make(_ type: SourceType, server: String = "", user: String = "", pass: String = "", url: String = "") throws -> Source {
            try Source.make(id: "1", type: type, name: "", server: server, username: user, password: pass, url: url, epgUrl: "")
        }
        let plain = try make(.xtream, server: " tv.example:8080/ ", user: "u", pass: "p")
        XCTAssertEqual(plain.server, "http://tv.example:8080")
        XCTAssertEqual(plain.name, "tv.example")
        let pasted = try make(.m3u, url: "http://tv.example:80/get.php?username=u&password=p%26q&type=m3u_plus")
        XCTAssertEqual(pasted.type, .xtream)
        XCTAssertEqual(pasted.password, "p&q")
        XCTAssertEqual(try make(.m3u, url: "list.example/a.m3u").url, "http://list.example/a.m3u")
        XCTAssertThrowsError(try make(.xtream, server: "x"))
    }

    func testUpNext() {
        let eps = (1...3).map { Episode(id: "\($0)", season: 1, num: $0, title: "", url: "") }
        func p(_ t: Double, _ ts: Double) -> Store.Progress { .init(t: t, d: 100, ts: Date(timeIntervalSince1970: ts), seriesId: "s") }
        XCTAssertEqual(SeriesDetail.upNext(eps, [:]), 0)
        XCTAssertEqual(SeriesDetail.upNext(eps, ["e:1": p(99, 1)]), 1)
        XCTAssertEqual(SeriesDetail.upNext(eps, ["e:1": p(99, 1), "e:2": p(50, 2)]), 1)
        XCTAssertEqual(SeriesDetail.upNext(eps, ["e:3": p(99, 3)]), 2)
        XCTAssertNil(SeriesDetail.upNext([], [:]))
    }

    func testLibraryFilter() {
        let items = [("B", "1", 5.0), ("a", "1", 9.0), ("C", "2", 7.0)].map { Movie(id: $0.0, name: $0.0, poster: "", cat: $0.1, rating: $0.2) }
        XCTAssertEqual(AppModel.filter(items, LibraryFilter(sort: .name), hidden: []).map(\.name), ["a", "B", "C"])
        XCTAssertEqual(AppModel.filter(items, LibraryFilter(sort: .rating), hidden: ["2"]).map(\.name), ["a", "B"])
        XCTAssertEqual(AppModel.filter(items, LibraryFilter(query: "c"), hidden: ["2"]).count, 0)
    }
}
