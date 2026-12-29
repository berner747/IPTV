import Observation
import SwiftUI

enum Loadable<T> {
    case idle, loading
    case ready(T)
    case failed(String)
    var value: T? { if case .ready(let v) = self { v } else { nil } }
    var needsLoad: Bool {
        switch self {
        case .idle, .failed: true
        default: false
        }
    }
}

enum AppTab: Hashable { case live, shows, movies, settings }

struct VodRequest: Identifiable {
    let key: String
    let title: String
    let url: String
    var startAt = 0.0
    var seriesId: String?
    var next: (@MainActor () -> Void)?
    var id: String { key }
}

let catAll = "__all", catFav = "__fav", catContinue = "__continue"

enum LibrarySort: String, CaseIterable, Identifiable {
    case provider = "Provider order", name = "A – Z", added = "Recently added", rating = "Top rated"
    var id: String { rawValue }
}

struct LibraryFilter: Equatable {
    var cat = catAll
    var query = ""
    var sort = LibrarySort.provider
}

struct Option: Identifiable, Hashable {
    let id: String
    let label: String
}

@MainActor @Observable
final class AppModel {
    let playback = Playback()
    let unlock = Unlock()
    var paywall = false
    /// A movie or episode chosen before the trial or unlock, opened once that's done.
    @ObservationIgnored private var waiting: VodRequest?

    var tab = AppTab.live {
        didSet { if tab != oldValue { tabChanged(from: oldValue) } }
    }
    var toast: String?
    private(set) var sources = Store.sources()
    private(set) var source: Source?
    private(set) var account: AccountInfo?
    @ObservationIgnored private var repo: Repo?
    private var srcId: String { source?.id ?? "none" }

    init() {
        let active = sources.first { $0.id == Store.activeId } ?? sources.first
        source = active
        repo = active.map(Repo.init)
        readPerSource()
        playback.onEnded = { [weak self] in self?.vodEnded() }
        unlock.onChange = { [weak self] in if self?.paywall == false { self?.resumeLive() } }
        Task { await unlock.refresh() }
        if active == nil { tab = .settings } else { loadLive() }
    }

    func paywallClosed() {
        let next = waiting
        waiting = nil
        guard unlock.allowed else { return }
        if let next { open(next) } else { resumeLive() }
    }

    private func readPerSource() {
        favorites = Store.set(srcId, "fav")
        hidden = Dictionary(uniqueKeysWithValues: Section.allCases.map { ($0, Categories.hidden(srcId, $0)) })
        progress = Store.progress(srcId)
    }

    private func tabChanged(from old: AppTab) {
        if old == .live { playback.stop() } // one stream at a time
        if tab == .live { resumeLive() }
        if tab == .movies { loadMovies() }
        if tab == .shows { loadSeries() }
    }

    private func resumeLive() {
        if tab == .live, vod == nil, unlock.allowed, playback.state == .idle, let current { tune(current) }
    }

    // MARK: Services
    func save(_ s: Source) throws {
        var list = sources
        if let i = list.firstIndex(where: { $0.id == s.id }) { list[i] = s } else { list.append(s) }
        try Store.saveSources(list)
        sources = list
        activate(s.id)
    }

    func remove(_ s: Source) {
        let list = sources.filter { $0.id != s.id }
        do { try Store.saveSources(list) } catch {
            toast = error.localizedDescription
            return
        }
        Store.forget(s.id)
        sources = list
        if source?.id == s.id { activate(list.first?.id) }
    }

    func activate(_ id: String?) {
        Store.activeId = id
        playback.stop()
        guideTask?.cancel()
        source = sources.first { $0.id == id }
        repo = source.map(Repo.init)
        account = nil
        live = .idle
        movies = .idle
        series = .idle
        current = nil
        guide = nil
        guideStatus = ""
        shortEpg = [:]
        movieFilter = LibraryFilter()
        seriesFilter = LibraryFilter()
        liveQuery = ""
        readPerSource()
        tab = source == nil ? .settings : .live
        if source != nil { loadLive() }
    }

    func loadAccount() async {
        guard let repo else { return }
        let a = await repo.account()
        if repo === self.repo { account = a }
    }

    func refreshEverything() {
        toast = "Refreshing channels, shows, movies and the TV guide…"
        loadLive(refresh: true)
        // Reloaded from the provider the next time their tabs open.
        refreshLibraries = [.movies, .series]
        movies = .idle
        series = .idle
    }
    @ObservationIgnored private var refreshLibraries: Set<Section> = []

    // MARK: Hidden categories
    private(set) var hidden: [Section: Set<String>] = [:]

    func setHidden(_ sec: Section, _ ids: Set<String>) {
        Categories.setHidden(srcId, sec, ids)
        hidden[sec] = ids
        dropHiddenSelections()
    }

    private func dropHiddenSelections() {
        if hidden[.live, default: []].contains(liveCat) { liveCat = catAll }
        if hidden[.movies, default: []].contains(movieFilter.cat) { movieFilter.cat = catAll }
        if hidden[.series, default: []].contains(seriesFilter.cat) { seriesFilter.cat = catAll }
        updateChannels()
    }

    /// Categories that have content, with how many items each holds.
    func categories(_ sec: Section) -> [(category: Category, count: Int)] {
        let cats: [Category], ids: [String]
        switch sec {
        case .live: (cats, ids) = (live.value?.categories ?? [], live.value?.channels.map(\.cat) ?? [])
        case .movies: (cats, ids) = (movies.value?.categories ?? [], movies.value?.items.map(\.cat) ?? [])
        case .series: (cats, ids) = (series.value?.categories ?? [], series.value?.items.map(\.cat) ?? [])
        }
        return Self.counted(cats, ids)
    }

    static func counted(_ cats: [Category], _ ids: [String]) -> [(category: Category, count: Int)] {
        let counts = Dictionary(ids.map { ($0, 1) }, uniquingKeysWith: +)
        var seen = Set<String>()
        return cats.compactMap { c in counts[c.id].flatMap { seen.insert(c.id).inserted ? (c, $0) : nil } }
    }

    func setHideNonEnglish(_ on: Bool) {
        guard on != Store.hideNonEnglish else { return }
        Store.hideNonEnglish = on
        if on { Categories.resetAuto(srcId) }
        var n = 0
        for sec in Section.allCases {
            n += Categories.applyAutoHide(srcId, sec, categories(sec).map(\.category))
            hidden[sec] = Categories.hidden(srcId, sec)
        }
        dropHiddenSelections()
        toast = on ? "Non-English categories will be hidden\(n > 0 ? " (\(n) hidden now)" : "")." : "Automatically hidden categories are visible again."
    }

    private func autoHide(_ sec: Section, _ cats: [Category]) {
        let n = Categories.applyAutoHide(srcId, sec, cats)
        hidden[sec] = Categories.hidden(srcId, sec)
        if n > 0 { toast = "Hid \(n) non-English \(sec.label) \(n == 1 ? "category" : "categories"). Change this in Settings." }
    }

    // MARK: Live TV
    private(set) var live: Loadable<LiveData> = .idle
    private(set) var liveCat = catAll
    var liveQuery = "" { didSet { if liveQuery != oldValue { updateChannels() } } }
    private(set) var channels: [Channel] = []
    private(set) var liveOptions: [Option] = []
    private(set) var current: Channel?
    private(set) var favorites: Set<String> = []

    func loadLive(refresh: Bool = false) {
        guard let repo else { return }
        live = .loading
        Task {
            do {
                let data = try await repo.live(refresh: refresh)
                guard repo === self.repo else { return }
                autoHide(.live, data.categories)
                live = .ready(data)
                let saved = Store.string(srcId, "livecat") ?? catAll
                let exists = data.categories.contains { $0.id == saved } && !hidden[.live, default: []].contains(saved)
                liveCat = saved == catFav || exists ? saved : catAll
                updateChannels()
                if current == nil, let last = Store.string(srcId, "last") {
                    current = data.channels.first { $0.id == last }
                    resumeLive()
                }
                loadGuide(refresh: refresh)
            } catch {
                if repo === self.repo { live = .failed(error.localizedDescription) }
            }
        }
    }

    private func updateChannels() {
        guard let data = live.value else {
            channels = []
            liveOptions = []
            return
        }
        let hide = hidden[.live, default: []]
        let q = liveQuery.trimmingCharacters(in: .whitespaces)
        let visible = data.channels.filter { !hide.contains($0.cat) }
        if !q.isEmpty {
            channels = visible.filter { $0.name.localizedCaseInsensitiveContains(q) }
        } else if liveCat == catFav {
            channels = data.channels.filter { favorites.contains($0.id) } // favorites stay visible even in hidden categories
        } else if liveCat == catAll {
            channels = visible
        } else {
            channels = data.channels.filter { $0.cat == liveCat }
        }
        liveOptions = [Option(id: catFav, label: "★ Favorites"), Option(id: catAll, label: "All channels (\(visible.count))")]
            + categories(.live).filter { !hide.contains($0.category.id) }.map { Option(id: $0.category.id, label: "\($0.category.name) (\($0.count))") }
    }

    func setLiveCat(_ id: String) {
        liveCat = id
        liveQuery = ""
        updateChannels()
        Store.putString(srcId, "livecat", id)
    }

    func cycleLiveCat(_ d: Int) {
        guard !liveOptions.isEmpty else { return }
        let i = liveOptions.firstIndex { $0.id == liveCat } ?? 0
        setLiveCat(liveOptions[(i + d + liveOptions.count) % liveOptions.count].id)
    }

    func toggleFavorite(_ ch: Channel) {
        if favorites.remove(ch.id) == nil {
            favorites.insert(ch.id)
            toast = "\(ch.name) added to favorites"
        } else {
            toast = "\(ch.name) removed from favorites"
        }
        Store.putSet(srcId, "fav", favorites)
        if liveCat == catFav { updateChannels() }
    }

    func tune(_ ch: Channel) {
        guard let repo else { return }
        current = ch
        Store.putString(srcId, "last", ch.id)
        guard unlock.allowed else {
            playback.stop()
            paywall = unlock.status != .checking
            return
        }
        playback.play(repo.liveUrls(ch), live: true, label: "Tuning to \(ch.name)…")
        fillShortGuide(ch)
    }

    func channelStep(_ d: Int) {
        guard !channels.isEmpty else { return }
        let i = channels.firstIndex { $0.id == current?.id }
        tune(channels[i.map { ($0 + d + channels.count) % channels.count } ?? 0])
    }

    // MARK: Guide
    private var guide: Guide?
    private(set) var guideStatus = ""
    private var shortEpg: [String: [Programme]] = [:]
    @ObservationIgnored private var guideTask: Task<Void, Never>?

    private func loadGuide(refresh: Bool) {
        guard let repo else { return }
        guideTask?.cancel()
        guideStatus = "Loading TV guide…"
        guideTask = Task {
            do {
                let g = try await repo.guide(refresh: refresh)
                guard !Task.isCancelled, repo === self.repo else { return }
                guide = g
                guideStatus = g == nil ? "No TV guide for this service" : g!.programmes.isEmpty ? "The TV guide is empty" : ""
            } catch {
                guard !Task.isCancelled, repo === self.repo else { return }
                guideStatus = "TV guide unavailable"
            }
            if let current { fillShortGuide(current) }
        }
    }

    /// Asks the provider about one channel when the full guide has nothing for it.
    func fillShortGuide(_ ch: Channel) {
        guard let repo, source?.type == .xtream, !guideStatus.hasPrefix("Loading"), programmes(ch).isEmpty else { return }
        Task {
            let list = await repo.shortEpg(ch)
            if repo === self.repo, !list.isEmpty { shortEpg[ch.id] = list }
        }
    }

    func programmes(_ ch: Channel) -> [Programme] {
        let p = guide?.programmes(for: ch) ?? []
        return p.isEmpty ? shortEpg[ch.id] ?? [] : p
    }

    func nowNext(_ ch: Channel, at now: Date) -> (now: Programme?, next: Programme?) {
        let p = programmes(ch)
        return (p.first { $0.start <= now && $0.stop > now }, p.first { $0.start > now })
    }

    // MARK: Libraries
    private(set) var movies: Loadable<Library<Movie>> = .idle
    private(set) var series: Loadable<Library<Series>> = .idle
    var movieFilter = LibraryFilter()
    var seriesFilter = LibraryFilter()
    private(set) var progress: [String: Store.Progress] = [:]

    func loadMovies(retry: Bool = false) {
        guard let repo, movies.needsLoad else { return }
        movies = .loading
        let refresh = refreshLibraries.remove(.movies) != nil || retry
        Task {
            do {
                let lib = try await repo.movies(refresh: refresh)
                guard repo === self.repo else { return }
                autoHide(.movies, lib.categories)
                movies = .ready(lib)
            } catch { if repo === self.repo { movies = .failed(error.localizedDescription) } }
        }
    }

    func loadSeries(retry: Bool = false) {
        guard let repo, series.needsLoad else { return }
        series = .loading
        let refresh = refreshLibraries.remove(.series) != nil || retry
        Task {
            do {
                let lib = try await repo.series(refresh: refresh)
                guard repo === self.repo else { return }
                autoHide(.series, lib.categories)
                series = .ready(lib)
            } catch { if repo === self.repo { series = .failed(error.localizedDescription) } }
        }
    }

    var continueMovies: [Movie] {
        let recent = progress.filter { $0.key.hasPrefix("m:") && $0.value.partial }.sorted { $0.value.ts > $1.value.ts }.map { String($0.key.dropFirst(2)) }
        return pick(recent, from: movies.value?.items ?? [])
    }

    var continueSeries: [Series] {
        let recent = progress.values.filter { $0.seriesId != nil }.sorted { $0.ts > $1.ts }.compactMap(\.seriesId)
        return pick(recent, from: series.value?.items ?? [])
    }

    private func pick<T: LibraryItem>(_ ids: [String], from items: [T]) -> [T] {
        guard !ids.isEmpty else { return [] }
        let wanted = Set(ids)
        let byId = Dictionary(items.lazy.filter { wanted.contains($0.id) }.map { ($0.id, $0) }) { a, _ in a }
        var seen = Set<String>()
        return ids.filter { seen.insert($0).inserted }.compactMap { byId[$0] }
    }

    nonisolated static func filter<T: LibraryItem>(_ items: [T], _ f: LibraryFilter, hidden: Set<String>) -> [T] {
        let q = f.query.trimmingCharacters(in: .whitespaces)
        let list = items.filter {
            if !q.isEmpty { return !hidden.contains($0.cat) && $0.name.localizedCaseInsensitiveContains(q) }
            return f.cat == catAll ? !hidden.contains($0.cat) : $0.cat == f.cat
        }
        switch f.sort {
        case .provider: return list
        case .name: return list.sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
        case .added: return list.sorted { $0.added > $1.added }
        case .rating: return list.sorted { $0.rating > $1.rating }
        }
    }

    func details(_ m: Movie) async -> Details { await repo?.details(m) ?? Details() }
    func details(_ s: Series) async throws -> Details {
        guard let repo else { throw LumenError("No service is selected.") }
        return try await repo.details(s)
    }

    // MARK: Movie and episode playback
    private(set) var vod: VodRequest?
    @ObservationIgnored private var lastSaved = Date.distantPast

    func play(_ m: Movie, _ d: Details, resume: Bool) {
        let p = progress["m:\(m.id)"]
        open(VodRequest(key: "m:\(m.id)", title: m.name, url: d.playUrl.isEmpty ? m.url : d.playUrl,
                        startAt: resume && p?.partial == true ? p!.t : 0))
    }

    func play(_ s: Series, _ episodes: [Episode], _ i: Int) {
        guard episodes.indices.contains(i) else { return }
        let ep = episodes[i], p = progress["e:\(ep.id)"]
        var req = VodRequest(key: "e:\(ep.id)", title: "\(s.name) · S\(ep.season) E\(ep.num) · \(ep.title)", url: ep.url, seriesId: s.id)
        if let p, p.partial { req.startAt = p.t }
        if i + 1 < episodes.count { req.next = { [weak self] in self?.play(s, episodes, i + 1) } }
        open(req)
    }

    private func open(_ req: VodRequest) {
        // The next episode of something already playing isn't cut off.
        guard unlock.allowed || vod != nil else {
            waiting = req
            paywall = unlock.status != .checking
            return
        }
        saveProgress()
        playback.stop()
        vod = req
        playback.play([req.url], live: false, label: "Loading…", startAt: req.startAt)
    }

    func closeVod() {
        guard vod != nil else { return }
        saveProgress()
        vod = nil
        playback.stop()
        resumeLive()
    }

    private func vodEnded() {
        saveProgress()
        if let next = vod?.next {
            toast = "Playing next episode…"
            next()
        } else {
            closeVod()
        }
    }

    func saveProgress(throttled: Bool = false) {
        guard let vod, playback.state == .playing, playback.duration > 0 else { return }
        if throttled, Date().timeIntervalSince(lastSaved) < 5 { return }
        lastSaved = Date()
        progress[vod.key] = Store.Progress(t: playback.time, d: playback.duration, ts: lastSaved, seriesId: vod.seriesId)
        Store.saveProgress(srcId, progress)
    }

    // MARK: App lifecycle
    func appHidden() {
        if vod != nil {
            saveProgress()
            playback.pause()
        } else {
            playback.stop() // free the provider connection while in the background
        }
    }

    func appVisible() { resumeLive() }
}
