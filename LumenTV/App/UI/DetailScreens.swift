import SwiftUI

private struct Hero<Actions: View>: View {
    let title: String
    let poster: String
    let details: Details?
    @ViewBuilder let actions: () -> Actions

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .top, spacing: 16) {
                Poster(url: details.map { $0.poster.isEmpty ? poster : $0.poster } ?? poster, name: title).frame(width: 116)
                VStack(alignment: .leading, spacing: 7) {
                    Text(title).font(.title3.bold())
                    if let d = details {
                        let meta = [d.year, d.genre, d.duration, d.rating > 0 ? String(format: "★ %.1f", d.rating) : ""].filter { !$0.isEmpty }
                        Text(meta.joined(separator: "  ·  ")).font(.footnote).foregroundStyle(Theme.muted)
                    } else {
                        Text("Loading details…").font(.footnote).foregroundStyle(Theme.muted)
                    }
                }
            }
            VStack(spacing: 10) { actions() }
            if let d = details {
                if !d.plot.isEmpty { Text(d.plot).font(.subheadline).foregroundStyle(Theme.soft) }
                if !d.cast.isEmpty { fact("Cast", d.cast) }
                if !d.director.isEmpty { fact("Director", d.director) }
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(alignment: .top) {
            if let b = details?.backdrop, !b.isEmpty {
                Color.clear
                    .frame(height: 260)
                    .overlay { RemoteImage(url: b, fill: true) { Color.clear } }
                    .overlay { LinearGradient(colors: [Theme.bg.opacity(0.6), Theme.bg], startPoint: .top, endPoint: .bottom) }
                    .clipped()
            }
        }
    }

    private func fact(_ label: String, _ value: String) -> some View {
        (Text(label + "  ").foregroundStyle(Theme.muted) + Text(value).foregroundStyle(Theme.soft)).font(.footnote)
    }
}

private struct WideButton: View {
    let title: String
    let icon: String
    var primary = true
    let action: () -> Void
    var body: some View {
        Button(action: action) { Label(title, systemImage: icon).frame(maxWidth: .infinity) }.buttonStyle(Pill(primary: primary))
    }
}

struct MovieDetail: View {
    @Environment(AppModel.self) private var model
    let movie: Movie
    @State private var details: Details?

    var body: some View {
        ScrollView {
            Hero(title: movie.name, poster: movie.poster, details: details) {
                if let d = details {
                    if let p = model.progress["m:\(movie.id)"], p.partial {
                        WideButton(title: "Resume from \(clockText(p.t))", icon: "play.fill") { model.play(movie, d, resume: true) }
                        WideButton(title: "Start over", icon: "arrow.counterclockwise", primary: false) { model.play(movie, d, resume: false) }
                    } else {
                        WideButton(title: "Play", icon: "play.fill") { model.play(movie, d, resume: false) }
                    }
                }
            }
        }
        .background(Theme.bg.ignoresSafeArea())
        .navigationBarTitleDisplayMode(.inline)
        .task { if details == nil { details = await model.details(movie) } }
    }
}

struct SeriesDetail: View {
    @Environment(AppModel.self) private var model
    let series: Series
    @State private var details: Details?
    @State private var error: String?
    @State private var season: Int?

    private var episodes: [Episode] { details?.seasons.flatMap(\.episodes) ?? [] }

    /// Resume the last partly watched episode, otherwise the one after the last finished.
    static func upNext(_ episodes: [Episode], _ progress: [String: Store.Progress]) -> Int? {
        guard !episodes.isEmpty else { return nil }
        let watched = episodes.indices.compactMap { i in progress["e:\(episodes[i].id)"].map { (i, $0) } }
        guard let last = watched.max(by: { $0.1.ts < $1.1.ts }) else { return 0 }
        return last.1.finished ? min(last.0 + 1, episodes.count - 1) : last.0
    }

    var body: some View {
        let list = episodes, next = Self.upNext(list, model.progress)
        let shownSeason = season ?? next.map { list[$0].season }
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 8) {
                Hero(title: series.name, poster: series.poster, details: details ?? (error == nil ? nil : Details(plot: series.plot))) {
                    if let next {
                        let ep = list[next], p = model.progress["e:\(ep.id)"]
                        WideButton(title: "\(p?.partial == true ? "Resume" : "Play") S\(ep.season) E\(ep.num)", icon: "play.fill") { model.play(series, list, next) }
                    }
                }
                if let error {
                    ErrorView(title: "Couldn't load episodes", message: error) { Task { await load() } }
                } else if details != nil, list.isEmpty {
                    Notice("No episodes available.")
                } else if let details {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            ForEach(details.seasons) { s in
                                Button("Season \(s.num)") { season = s.num }.buttonStyle(Pill(selected: s.num == shownSeason))
                            }
                        }
                        .padding(.horizontal, 16)
                        .padding(.vertical, 1)
                    }
                    ForEach(Array(list.enumerated()).filter { $0.element.season == shownSeason }, id: \.element.id) { i, ep in
                        Button { model.play(series, list, i) } label: { row(ep) }.buttonStyle(.plain)
                    }
                }
            }
            .padding(.bottom, 24)
        }
        .background(Theme.bg.ignoresSafeArea())
        .navigationBarTitleDisplayMode(.inline)
        .task { if details == nil { await load() } }
    }

    private func load() async {
        error = nil
        do { details = try await model.details(series) } catch { self.error = error.localizedDescription }
    }

    private func row(_ ep: Episode) -> some View {
        let p = model.progress["e:\(ep.id)"]
        return HStack(spacing: 12) {
            Color.black.opacity(0.3)
                .frame(width: 116, height: 65)
                .overlay { RemoteImage(url: ep.image, fill: true) { Image(systemName: "play.fill").foregroundStyle(Theme.muted) } }
                .overlay(alignment: .bottom) { if let p { Bar(fraction: p.fraction, height: 4) } }
                .clipShape(RoundedRectangle(cornerRadius: 6))
            VStack(alignment: .leading, spacing: 3) {
                Text("\(ep.num). \(ep.title)").font(.subheadline.weight(.semibold)).lineLimit(2)
                if !ep.plot.isEmpty { Text(ep.plot).font(.caption).foregroundStyle(Theme.muted).lineLimit(2) }
                let meta = [ep.duration, p?.finished == true ? "Watched" : ""].filter { !$0.isEmpty }
                if !meta.isEmpty { Text(meta.joined(separator: " · ")).font(.caption2).foregroundStyle(Theme.muted) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(10)
        .background(Theme.panel2, in: RoundedRectangle(cornerRadius: 10))
        .padding(.horizontal, 16)
        .contentShape(Rectangle())
    }
}
