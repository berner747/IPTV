import SwiftUI

/// The TV Shows and Movies tabs.
struct LibraryScreen: View {
    enum Kind { case movies, shows }
    @Environment(AppModel.self) private var model
    let kind: Kind

    var body: some View {
        @Bindable var model = model
        NavigationStack {
            Group {
                if model.source == nil {
                    Notice("Add your IPTV service in Settings to start watching.")
                } else if kind == .movies {
                    loaded(model.movies, what: "movies", retry: { model.loadMovies(retry: true) }) {
                        LibraryGrid(section: .movies, library: $0, filter: $model.movieFilter, recent: model.continueMovies, recentLabel: "Continue watching")
                    }
                } else {
                    loaded(model.series, what: "TV shows", retry: { model.loadSeries(retry: true) }) {
                        LibraryGrid(section: .series, library: $0, filter: $model.seriesFilter, recent: model.continueSeries, recentLabel: "Recently watched")
                    }
                }
            }
            .background(Theme.bg.ignoresSafeArea())
            .navigationTitle(kind == .movies ? "Movies" : "TV Shows")
            .toolbarTitleDisplayMode(.inline)
            .navigationDestination(for: Movie.self) { MovieDetail(movie: $0) }
            .navigationDestination(for: Series.self) { SeriesDetail(series: $0) }
        }
        // Switching services starts the tab afresh.
        .id(model.source?.id)
    }

    @ViewBuilder
    private func loaded<T, V: View>(_ data: Loadable<T>, what: String, retry: @escaping () -> Void, @ViewBuilder view: (T) -> V) -> some View {
        switch data {
        case .ready(let v): view(v)
        case .failed(let message): ErrorView(title: "Couldn't load \(what)", message: message, retry: retry)
        default: LoadingView(label: "Loading \(what)…").onAppear { if model.tab == (kind == .movies ? .movies : .shows) { kind == .movies ? model.loadMovies() : model.loadSeries() } }
        }
    }
}

private struct LibraryGrid<Item: LibraryItem>: View {
    @Environment(AppModel.self) private var model
    let section: Section
    let library: Library<Item>
    @Binding var filter: LibraryFilter
    let recent: [Item]
    let recentLabel: String
    @State private var options: [Option] = []
    @State private var items: [Item]?
    @State private var picking = false
    @State private var managing = false

    private var hidden: Set<String> { model.hidden[section] ?? [] }
    private var showsRecent: Bool { filter.cat == catContinue && filter.query.isEmpty }
    private var shown: [Item]? { showsRecent ? recent : items }

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                Color.clear.frame(height: 0).id("top")
                if let shown {
                    if shown.isEmpty {
                        Notice(filter.query.isEmpty ? "Nothing here yet." : "Nothing matches your search.").padding(.top, 60)
                    } else {
                        LazyVGrid(columns: [GridItem(.adaptive(minimum: 104), spacing: 12, alignment: .top)], spacing: 16) {
                            ForEach(shown) { item in NavigationLink(value: item) { card(item) }.buttonStyle(.plain) }
                        }
                        .padding(12)
                    }
                } else { LoadingView(label: "Sorting…").padding(.top, 60) }
            }
            .scrollDismissesKeyboard(.immediately)
            .onChange(of: filter) { proxy.scrollTo("top") }
        }
        .safeAreaInset(edge: .top, spacing: 0) { toolbar }
        .task(id: Key(filter: filter, hidden: hidden)) {
            // Libraries can hold tens of thousands of titles, so filter off the main thread.
            if !filter.query.isEmpty { try? await Task.sleep(for: .milliseconds(200)) }
            if Task.isCancelled { return }
            let all = library.items, f = filter, h = hidden
            let result = await Task.detached { AppModel.filter(all, f, hidden: h) }.value
            if !Task.isCancelled { items = result }
        }
        .task(id: hidden) {
            options = [Option(id: catAll, label: "All (\(library.items.lazy.filter { !hidden.contains($0.cat) }.count))")]
                + model.categories(section).filter { !hidden.contains($0.category.id) }.map { Option(id: $0.category.id, label: "\($0.category.name) (\($0.count))") }
        }
        .sheet(isPresented: $picking) {
            OptionPicker(title: "Category", options: allOptions, selected: filter.cat) {
                filter.cat = $0
                filter.query = ""
            }
        }
        .sheet(isPresented: $managing) { CategoryManager(section: section) }
    }

    private struct Key: Equatable {
        let filter: LibraryFilter
        let hidden: Set<String>
    }

    private var allOptions: [Option] {
        (recent.isEmpty ? [] : [Option(id: catContinue, label: "\(recentLabel) (\(recent.count))")]) + options
    }

    private var toolbar: some View {
        VStack(spacing: 8) {
            SearchField(prompt: section == .movies ? "Search movies" : "Search TV shows", text: $filter.query)
            HStack(spacing: 8) {
                Button { picking = true } label: {
                    HStack(spacing: 6) {
                        Text(allOptions.first { $0.id == filter.cat }?.label ?? "All")
                        Image(systemName: "chevron.down").font(.caption2)
                    }
                }
                .buttonStyle(Pill())
                Spacer(minLength: 0)
                Menu {
                    Picker("Sort by", selection: $filter.sort) { ForEach(LibrarySort.allCases) { Text($0.rawValue).tag($0) } }
                } label: { Image(systemName: "arrow.up.arrow.down") }
                    .buttonStyle(Pill(selected: filter.sort != .provider))
                    .accessibilityLabel("Sort by")
                Button { managing = true } label: { Image(systemName: "slider.horizontal.3") }
                    .buttonStyle(Pill())
                    .accessibilityLabel("Hide or show categories")
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .background(Theme.bg)
    }

    private func card(_ item: Item) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Poster(url: item.poster, name: item.name)
                .overlay(alignment: .topTrailing) {
                    if item.rating > 0 {
                        Text("★ \(item.rating, specifier: "%.1f")")
                            .font(.caption2.bold())
                            .foregroundStyle(Theme.gold)
                            .padding(.horizontal, 6)
                            .padding(.vertical, 2)
                            .background(.black.opacity(0.7), in: RoundedRectangle(cornerRadius: 5))
                            .padding(5)
                    }
                }
                .overlay(alignment: .bottom) {
                    if let p = model.progress["m:\(item.id)"], section == .movies, p.partial { Bar(fraction: p.fraction, height: 4) }
                }
            Text(item.name).font(.footnote.weight(.semibold)).lineLimit(1).padding(.top, 3)
            if !item.year.isEmpty { Text(item.year).font(.caption).foregroundStyle(Theme.muted) }
        }
        .contentShape(Rectangle())
    }
}
