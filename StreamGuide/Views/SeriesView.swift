import SwiftUI

struct SeriesView: View {
    @EnvironmentObject private var session: IPTVSession

    @State private var categories: [Category] = []
    @State private var series: [SeriesItem] = []
    @State private var selectedCategoryId = "all"
    @State private var searchText = ""
    @State private var isLoading = true
    @State private var errorMessage: String?
    @State private var selectedSeries: SeriesItem?

    private let columns = [
        GridItem(.adaptive(minimum: 110), spacing: 14)
    ]

    private var filteredSeries: [SeriesItem] {
        let query = searchText.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !query.isEmpty else { return series }
        return series.filter {
            $0.name.lowercased().contains(query)
                || ($0.genre?.lowercased().contains(query) ?? false)
        }
    }

    var body: some View {
        NavigationStack {
            ZStack {
                ScreenBackground()

                VStack(spacing: 0) {
                    SearchField(text: $searchText, placeholder: "Search series")
                        .padding(.horizontal)
                        .padding(.top, 8)

                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            CategoryChip(title: "All", isSelected: selectedCategoryId == "all") {
                                selectedCategoryId = "all"
                                Task { await loadSeries() }
                            }
                            ForEach(categories) { category in
                                CategoryChip(
                                    title: category.categoryName,
                                    isSelected: selectedCategoryId == category.categoryId
                                ) {
                                    selectedCategoryId = category.categoryId
                                    Task { await loadSeries() }
                                }
                            }
                        }
                        .padding(.horizontal)
                    }
                    .padding(.top, 12)

                    if isLoading {
                        LoadingStateView(message: "Loading series…")
                    } else if let errorMessage {
                        EmptyStateView(title: "Couldn’t load series", message: errorMessage, systemImage: "rectangle.stack")
                    } else if filteredSeries.isEmpty {
                        EmptyStateView(title: "No series", message: "Nothing matched this category or search.")
                    } else {
                        ScrollView {
                            LazyVGrid(columns: columns, spacing: 18) {
                                ForEach(filteredSeries) { item in
                                    Button {
                                        selectedSeries = item
                                    } label: {
                                        PosterCard(
                                            title: item.name,
                                            subtitle: item.rating.map { "★ \($0)" },
                                            imageURL: item.cover
                                        )
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                            .padding()
                        }
                    }
                }
            }
            .navigationTitle("Series")
            .navigationDestination(item: $selectedSeries) { item in
                SeriesDetailView(series: item)
            }
            .task {
                await loadInitial()
            }
        }
    }

    private func loadInitial() async {
        isLoading = true
        errorMessage = nil
        do {
            let client = try session.requireClient()
            async let cats = client.seriesCategories()
            async let items = client.seriesList()
            categories = try await cats
            series = try await items
            isLoading = false
        } catch {
            errorMessage = error.localizedDescription
            isLoading = false
        }
    }

    private func loadSeries() async {
        isLoading = true
        errorMessage = nil
        do {
            let client = try session.requireClient()
            series = try await client.seriesList(categoryId: selectedCategoryId)
            isLoading = false
        } catch {
            errorMessage = error.localizedDescription
            isLoading = false
        }
    }
}

struct SeriesDetailView: View {
    @EnvironmentObject private var session: IPTVSession
    let series: SeriesItem

    @State private var details: SeriesInfoResponse?
    @State private var selectedSeason: String = "1"
    @State private var isLoading = true
    @State private var errorMessage: String?

    private var seasonKeys: [String] {
        guard let episodes = details?.episodes else { return [] }
        return episodes.keys.sorted { (Int($0) ?? 0) < (Int($1) ?? 0) }
    }

    private var episodesForSeason: [SeriesEpisode] {
        details?.episodes?[selectedSeason] ?? []
    }

    var body: some View {
        ZStack {
            ScreenBackground()

            if isLoading {
                LoadingStateView(message: "Loading episodes…")
            } else if let errorMessage {
                EmptyStateView(title: "Couldn’t load series", message: errorMessage)
            } else {
                ScrollView {
                    VStack(alignment: .leading, spacing: 18) {
                        HStack(alignment: .top, spacing: 16) {
                            RemoteImage(urlString: details?.info?.cover ?? series.cover, cornerRadius: 14)
                                .frame(width: 140, height: 210)

                            VStack(alignment: .leading, spacing: 8) {
                                Text(details?.info?.name ?? series.name)
                                    .font(AppTheme.headlineFont)
                                    .foregroundStyle(AppTheme.textPrimary)
                                if let genre = details?.info?.genre ?? series.genre {
                                    Text(genre)
                                        .font(.subheadline)
                                        .foregroundStyle(AppTheme.textSecondary)
                                }
                                if let rating = details?.info?.rating ?? series.rating {
                                    Text("Rating \(rating)")
                                        .font(.subheadline.weight(.semibold))
                                        .foregroundStyle(AppTheme.accent)
                                }
                            }
                        }

                        if let plot = details?.info?.plot ?? series.plot, !plot.isEmpty {
                            Text(plot)
                                .font(.body)
                                .foregroundStyle(AppTheme.textSecondary)
                        }

                        if !seasonKeys.isEmpty {
                            ScrollView(.horizontal, showsIndicators: false) {
                                HStack(spacing: 8) {
                                    ForEach(seasonKeys, id: \.self) { key in
                                        CategoryChip(
                                            title: "Season \(key)",
                                            isSelected: selectedSeason == key
                                        ) {
                                            selectedSeason = key
                                        }
                                    }
                                }
                            }

                            LazyVStack(spacing: 10) {
                                ForEach(episodesForSeason) { episode in
                                    Button {
                                        session.playEpisode(
                                            seriesName: details?.info?.name ?? series.name,
                                            episode: episode
                                        )
                                    } label: {
                                        HStack {
                                            VStack(alignment: .leading, spacing: 4) {
                                                Text(episode.displayTitle)
                                                    .font(.body.weight(.semibold))
                                                    .foregroundStyle(AppTheme.textPrimary)
                                                    .multilineTextAlignment(.leading)
                                                if let plot = episode.info?.plot, !plot.isEmpty {
                                                    Text(plot)
                                                        .font(.caption)
                                                        .foregroundStyle(AppTheme.textSecondary)
                                                        .lineLimit(2)
                                                }
                                            }
                                            Spacer()
                                            Image(systemName: "play.circle.fill")
                                                .font(.title2)
                                                .foregroundStyle(AppTheme.accent)
                                        }
                                        .padding(12)
                                        .background(AppTheme.surface)
                                        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                        } else {
                            EmptyStateView(title: "No episodes", message: "This series has no playable episodes yet.")
                                .frame(height: 180)
                        }
                    }
                    .padding()
                }
            }
        }
        .navigationBarTitleDisplayMode(.inline)
        .task {
            await loadDetails()
        }
    }

    private func loadDetails() async {
        isLoading = true
        errorMessage = nil
        do {
            let client = try session.requireClient()
            let info = try await client.seriesInfo(seriesId: series.seriesId)
            details = info
            if let first = info.episodes?.keys.sorted(by: { (Int($0) ?? 0) < (Int($1) ?? 0) }).first {
                selectedSeason = first
            }
            isLoading = false
        } catch {
            errorMessage = error.localizedDescription
            isLoading = false
        }
    }
}
