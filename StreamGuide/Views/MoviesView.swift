import SwiftUI

struct MoviesView: View {
    @EnvironmentObject private var session: IPTVSession

    @State private var categories: [Category] = []
    @State private var movies: [VODItem] = []
    @State private var selectedCategoryId = "all"
    @State private var searchText = ""
    @State private var isLoading = true
    @State private var errorMessage: String?
    @State private var selectedMovie: VODItem?

    private let columns = [
        GridItem(.adaptive(minimum: 110), spacing: 14)
    ]

    private var filteredMovies: [VODItem] {
        let query = searchText.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !query.isEmpty else { return movies }
        return movies.filter {
            $0.name.lowercased().contains(query)
                || ($0.genre?.lowercased().contains(query) ?? false)
        }
    }

    var body: some View {
        NavigationStack {
            ZStack {
                ScreenBackground()

                VStack(spacing: 0) {
                    SearchField(text: $searchText, placeholder: "Search movies")
                        .padding(.horizontal)
                        .padding(.top, 8)

                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            CategoryChip(title: "All", isSelected: selectedCategoryId == "all") {
                                selectedCategoryId = "all"
                                Task { await loadMovies() }
                            }
                            ForEach(categories) { category in
                                CategoryChip(
                                    title: category.categoryName,
                                    isSelected: selectedCategoryId == category.categoryId
                                ) {
                                    selectedCategoryId = category.categoryId
                                    Task { await loadMovies() }
                                }
                            }
                        }
                        .padding(.horizontal)
                    }
                    .padding(.top, 12)

                    if isLoading {
                        LoadingStateView(message: "Loading movies…")
                    } else if let errorMessage {
                        EmptyStateView(title: "Couldn’t load movies", message: errorMessage, systemImage: "film")
                    } else if filteredMovies.isEmpty {
                        EmptyStateView(title: "No movies", message: "Nothing matched this category or search.")
                    } else {
                        ScrollView {
                            LazyVGrid(columns: columns, spacing: 18) {
                                ForEach(filteredMovies) { movie in
                                    Button {
                                        selectedMovie = movie
                                    } label: {
                                        PosterCard(
                                            title: movie.name,
                                            subtitle: movie.rating.map { "★ \($0)" },
                                            imageURL: movie.streamIcon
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
            .navigationTitle("Movies")
            .navigationDestination(item: $selectedMovie) { movie in
                MovieDetailView(movie: movie)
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
            async let cats = client.vodCategories()
            async let items = client.vodStreams()
            categories = try await cats
            movies = try await items
            isLoading = false
        } catch {
            errorMessage = error.localizedDescription
            isLoading = false
        }
    }

    private func loadMovies() async {
        isLoading = true
        errorMessage = nil
        do {
            let client = try session.requireClient()
            movies = try await client.vodStreams(categoryId: selectedCategoryId)
            isLoading = false
        } catch {
            errorMessage = error.localizedDescription
            isLoading = false
        }
    }
}

struct MovieDetailView: View {
    @EnvironmentObject private var session: IPTVSession
    let movie: VODItem

    var body: some View {
        ZStack {
            ScreenBackground()

            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    HStack(alignment: .top, spacing: 16) {
                        RemoteImage(urlString: movie.streamIcon, cornerRadius: 14)
                            .frame(width: 140, height: 210)

                        VStack(alignment: .leading, spacing: 8) {
                            Text(movie.name)
                                .font(AppTheme.headlineFont)
                                .foregroundStyle(AppTheme.textPrimary)
                            if let genre = movie.genre, !genre.isEmpty {
                                Text(genre)
                                    .font(.subheadline)
                                    .foregroundStyle(AppTheme.textSecondary)
                            }
                            if let rating = movie.rating, !rating.isEmpty {
                                Text("Rating \(rating)")
                                    .font(.subheadline.weight(.semibold))
                                    .foregroundStyle(AppTheme.accent)
                            }
                            if let releaseDate = movie.releaseDate, !releaseDate.isEmpty {
                                Text(releaseDate)
                                    .font(.caption)
                                    .foregroundStyle(AppTheme.textSecondary)
                            }
                            if let duration = movie.duration, !duration.isEmpty {
                                Text(duration)
                                    .font(.caption)
                                    .foregroundStyle(AppTheme.textSecondary)
                            }
                        }
                    }

                    Button {
                        session.playMovie(movie)
                    } label: {
                        Label("Play Movie", systemImage: "play.fill")
                            .font(.headline)
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 14)
                            .foregroundStyle(AppTheme.background)
                            .background(AppTheme.accent)
                            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                    }

                    if let plot = movie.plot, !plot.isEmpty {
                        Text("Overview")
                            .font(.headline)
                            .foregroundStyle(AppTheme.textPrimary)
                        Text(plot)
                            .font(.body)
                            .foregroundStyle(AppTheme.textSecondary)
                    }

                    metaRow("Cast", movie.cast)
                    metaRow("Director", movie.director)
                }
                .padding()
            }
        }
        .navigationBarTitleDisplayMode(.inline)
    }

    @ViewBuilder
    private func metaRow(_ title: String, _ value: String?) -> some View {
        if let value, !value.isEmpty {
            VStack(alignment: .leading, spacing: 4) {
                Text(title)
                    .font(.headline)
                    .foregroundStyle(AppTheme.textPrimary)
                Text(value)
                    .font(.body)
                    .foregroundStyle(AppTheme.textSecondary)
            }
        }
    }
}
