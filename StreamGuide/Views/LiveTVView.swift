import SwiftUI

struct LiveTVView: View {
    @EnvironmentObject private var session: IPTVSession

    @State private var categories: [Category] = []
    @State private var channels: [LiveChannel] = []
    @State private var selectedCategoryId = "all"
    @State private var searchText = ""
    @State private var isLoading = true
    @State private var errorMessage: String?
    @State private var nowPlaying: [Int: String] = [:]

    private var filteredChannels: [LiveChannel] {
        let query = searchText.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !query.isEmpty else { return channels }
        return channels.filter { $0.name.lowercased().contains(query) }
    }

    var body: some View {
        NavigationStack {
            ZStack {
                ScreenBackground()

                VStack(spacing: 0) {
                    SearchField(text: $searchText, placeholder: "Search channels")
                        .padding(.horizontal)
                        .padding(.top, 8)

                    categoryBar
                        .padding(.top, 12)

                    content
                }
            }
            .navigationTitle("Live TV")
            .toolbarBackground(AppTheme.background, for: .navigationBar)
            .task {
                await loadInitial()
            }
        }
    }

    private var categoryBar: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                CategoryChip(title: "All", isSelected: selectedCategoryId == "all") {
                    selectedCategoryId = "all"
                    Task { await loadChannels() }
                }
                ForEach(categories) { category in
                    CategoryChip(
                        title: category.categoryName,
                        isSelected: selectedCategoryId == category.categoryId
                    ) {
                        selectedCategoryId = category.categoryId
                        Task { await loadChannels() }
                    }
                }
            }
            .padding(.horizontal)
        }
    }

    @ViewBuilder
    private var content: some View {
        if isLoading {
            LoadingStateView(message: "Loading channels…")
        } else if let errorMessage {
            EmptyStateView(title: "Couldn’t load Live TV", message: errorMessage, systemImage: "wifi.exclamationmark")
                .overlay(alignment: .bottom) {
                    Button("Try Again") {
                        Task { await loadInitial() }
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(AppTheme.accent)
                    .padding(.bottom, 24)
                }
        } else if filteredChannels.isEmpty {
            EmptyStateView(title: "No channels", message: "Nothing matched this category or search.")
        } else {
            List(filteredChannels) { channel in
                Button {
                    session.playLive(channel)
                } label: {
                    ChannelRow(channel: channel, nowPlaying: nowPlaying[channel.streamId])
                }
                .listRowBackground(AppTheme.surface.opacity(0.55))
                .listRowSeparatorTint(AppTheme.surfaceElevated)
                .task {
                    await loadNowPlaying(for: channel)
                }
            }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
        }
    }

    private func loadInitial() async {
        isLoading = true
        errorMessage = nil
        do {
            let client = try session.requireClient()
            async let cats = client.liveCategories()
            async let streams = client.liveStreams()
            categories = try await cats
            channels = try await streams
            isLoading = false
        } catch {
            errorMessage = error.localizedDescription
            isLoading = false
        }
    }

    private func loadChannels() async {
        isLoading = true
        errorMessage = nil
        do {
            let client = try session.requireClient()
            channels = try await client.liveStreams(categoryId: selectedCategoryId)
            isLoading = false
        } catch {
            errorMessage = error.localizedDescription
            isLoading = false
        }
    }

    private func loadNowPlaying(for channel: LiveChannel) async {
        guard nowPlaying[channel.streamId] == nil else { return }
        do {
            let client = try session.requireClient()
            let listings = try await client.shortEPG(streamId: channel.streamId, limit: 1)
            if let current = listings.first(where: \.isNow) ?? listings.first {
                nowPlaying[channel.streamId] = current.title
            }
        } catch {
            // EPG is optional for the channel list.
        }
    }
}
