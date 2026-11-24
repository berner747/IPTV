import SwiftUI

struct EPGGuideView: View {
    @EnvironmentObject private var session: IPTVSession

    @State private var channels: [LiveChannel] = []
    @State private var selectedChannel: LiveChannel?
    @State private var listings: [EPGListing] = []
    @State private var searchText = ""
    @State private var isLoadingChannels = true
    @State private var isLoadingEPG = false
    @State private var errorMessage: String?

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
                    SearchField(text: $searchText, placeholder: "Find a channel")
                        .padding(.horizontal)
                        .padding(.top, 8)

                    if isLoadingChannels {
                        LoadingStateView(message: "Loading guide…")
                    } else if let errorMessage, channels.isEmpty {
                        EmptyStateView(title: "EPG unavailable", message: errorMessage, systemImage: "calendar.badge.exclamationmark")
                    } else {
                        GeometryReader { geo in
                            HStack(spacing: 0) {
                                channelList
                                    .frame(width: min(170, geo.size.width * 0.38))

                                Divider()
                                    .background(AppTheme.surfaceElevated)

                                programList
                            }
                        }
                    }
                }
            }
            .navigationTitle("EPG Guide")
            .task {
                await loadChannels()
            }
        }
    }

    private var channelList: some View {
        List(filteredChannels, selection: $selectedChannel) { channel in
            Button {
                selectedChannel = channel
                Task { await loadEPG(for: channel) }
            } label: {
                HStack(spacing: 10) {
                    RemoteImage(urlString: channel.streamIcon, cornerRadius: 8)
                        .frame(width: 36, height: 36)
                    Text(channel.name)
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(
                            selectedChannel?.id == channel.id ? AppTheme.accent : AppTheme.textPrimary
                        )
                        .lineLimit(2)
                }
            }
            .listRowBackground(
                selectedChannel?.id == channel.id
                    ? AppTheme.accentMuted
                    : AppTheme.surface.opacity(0.4)
            )
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
    }

    @ViewBuilder
    private var programList: some View {
        if selectedChannel == nil {
            EmptyStateView(
                title: "Pick a channel",
                message: "Select a channel on the left to see today’s schedule.",
                systemImage: "calendar"
            )
        } else if isLoadingEPG {
            LoadingStateView(message: "Loading schedule…")
        } else if listings.isEmpty {
            EmptyStateView(
                title: "No EPG data",
                message: "This channel didn’t return program guide information.",
                systemImage: "calendar.badge.minus"
            )
        } else {
            List(listings) { listing in
                VStack(alignment: .leading, spacing: 8) {
                    HStack {
                        Text(timeRange(for: listing))
                            .font(.caption.monospacedDigit().weight(.semibold))
                            .foregroundStyle(listing.isNow ? AppTheme.live : AppTheme.accent)
                        if listing.isNow {
                            Text("NOW")
                                .font(.caption2.weight(.bold))
                                .padding(.horizontal, 7)
                                .padding(.vertical, 3)
                                .foregroundStyle(.white)
                                .background(AppTheme.live)
                                .clipShape(Capsule())
                        }
                        Spacer()
                        Button {
                            if let channel = selectedChannel {
                                session.playLive(channel)
                            }
                        } label: {
                            Image(systemName: "play.fill")
                                .font(.caption.weight(.bold))
                                .foregroundStyle(AppTheme.background)
                                .padding(8)
                                .background(AppTheme.accent)
                                .clipShape(Circle())
                        }
                        .buttonStyle(.plain)
                    }

                    Text(listing.title)
                        .font(.body.weight(.semibold))
                        .foregroundStyle(AppTheme.textPrimary)

                    if let description = listing.description, !description.isEmpty {
                        Text(description)
                            .font(.caption)
                            .foregroundStyle(AppTheme.textSecondary)
                            .lineLimit(4)
                    }
                }
                .padding(.vertical, 4)
                .listRowBackground(AppTheme.surface.opacity(0.55))
            }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
        }
    }

    private func loadChannels() async {
        isLoadingChannels = true
        errorMessage = nil
        do {
            let client = try session.requireClient()
            let loaded = try await client.liveStreams()
            channels = loaded
            isLoadingChannels = false
            if selectedChannel == nil, let first = loaded.first {
                selectedChannel = first
                await loadEPG(for: first)
            }
        } catch {
            errorMessage = error.localizedDescription
            isLoadingChannels = false
        }
    }

    private func loadEPG(for channel: LiveChannel) async {
        isLoadingEPG = true
        do {
            let client = try session.requireClient()
            var programs = try await client.fullEPG(streamId: channel.streamId)
            if programs.isEmpty {
                programs = try await client.shortEPG(streamId: channel.streamId, limit: 24)
            }
            listings = programs.sorted { lhs, rhs in
                (lhs.startDate ?? .distantPast) < (rhs.startDate ?? .distantPast)
            }
            isLoadingEPG = false
        } catch {
            listings = []
            errorMessage = error.localizedDescription
            isLoadingEPG = false
        }
    }

    private func timeRange(for listing: EPGListing) -> String {
        let formatter = DateFormatter()
        formatter.timeStyle = .short
        formatter.dateStyle = .none

        if let start = listing.startDate, let end = listing.endDate {
            return "\(formatter.string(from: start)) – \(formatter.string(from: end))"
        }
        if let start = listing.start, let end = listing.end {
            return "\(start) – \(end)"
        }
        return "Schedule"
    }
}
