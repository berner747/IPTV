import Foundation
import SwiftUI

@MainActor
final class IPTVSession: ObservableObject {
    @Published private(set) var isAuthenticated = false
    @Published private(set) var credentials: IPTVCredentials?
    @Published private(set) var userInfo: UserInfo?
    @Published private(set) var serverInfo: ServerInfo?
    @Published var isBusy = false
    @Published var lastError: String?
    @Published var playbackItem: PlaybackItem?

    private var client: XtreamAPIClient?

    func restoreIfNeeded() async {
        guard !isAuthenticated else { return }
        do {
            if let saved = try CredentialStore.load() {
                try await login(with: saved, persist: false)
            }
        } catch {
            lastError = error.localizedDescription
            CredentialStore.clear()
        }
    }

    func login(with credentials: IPTVCredentials, persist: Bool = true) async throws {
        guard credentials.isComplete else {
            throw APIError.missingCredentials
        }

        isBusy = true
        lastError = nil
        defer { isBusy = false }

        let api = XtreamAPIClient(credentials: credentials)
        let auth = try await api.authenticate()

        guard let user = auth.userInfo else {
            throw APIError.authenticationFailed
        }
        if let status = user.status, !status.isEmpty, !user.isActive {
            throw APIError.authenticationFailed
        }

        if persist {
            try CredentialStore.save(credentials)
        }

        self.credentials = credentials
        self.client = api
        self.userInfo = auth.userInfo
        self.serverInfo = auth.serverInfo
        self.isAuthenticated = true
    }

    func logout() {
        CredentialStore.clear()
        credentials = nil
        client = nil
        userInfo = nil
        serverInfo = nil
        playbackItem = nil
        isAuthenticated = false
    }

    func requireClient() throws -> XtreamAPIClient {
        guard let client else { throw APIError.missingCredentials }
        return client
    }

    func playLive(_ channel: LiveChannel) {
        guard let client else { return }
        playbackItem = PlaybackItem(
            title: channel.name,
            subtitle: "Live TV",
            streamURL: client.liveStreamURL(streamId: channel.streamId),
            artworkURL: URL(string: channel.streamIcon ?? "")
        )
    }

    func playMovie(_ movie: VODItem) {
        guard let client else { return }
        playbackItem = PlaybackItem(
            title: movie.name,
            subtitle: movie.genre,
            streamURL: client.movieStreamURL(streamId: movie.streamId, extension: movie.containerExtension),
            artworkURL: URL(string: movie.streamIcon ?? "")
        )
    }

    func playEpisode(seriesName: String, episode: SeriesEpisode) {
        guard let client else { return }
        playbackItem = PlaybackItem(
            title: seriesName,
            subtitle: episode.displayTitle,
            streamURL: client.seriesStreamURL(episodeId: episode.id, extension: episode.containerExtension),
            artworkURL: URL(string: episode.info?.movieImage ?? "")
        )
    }

    func dismissPlayer() {
        playbackItem = nil
    }
}
