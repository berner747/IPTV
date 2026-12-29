import AVFoundation
import Observation
import SwiftUI
import VLCKitSPM

/// The one player the app uses: most IPTV accounts allow a single connection, so live TV and
/// movies/episodes share it. Tries each candidate address in turn (e.g. .ts then .m3u8) until one plays.
/// Built on VLC because iOS itself can't play MPEG-TS or MKV, or Dolby and DTS sound inside them.
@MainActor @Observable
final class Playback: NSObject {
    enum State: Equatable {
        case idle
        case loading(String)
        case playing
        case failed(String)
    }

    struct Track: Identifiable, Equatable {
        let id: Int32
        let name: String
    }

    private(set) var state: State = .idle { didSet { if state != oldValue { log.info("Player: \(String(describing: self.state), privacy: .public)") } } }
    private(set) var isPaused = false
    private(set) var isLive = false
    /// Position and duration in seconds; duration is 0 until known.
    private(set) var time = 0.0
    private(set) var duration = 0.0

    @ObservationIgnored var onEnded: () -> Void = {}
    /// The view VLC draws into. It moves between the live screen and the movie player.
    @ObservationIgnored let surface = UIView()

    @ObservationIgnored private let player = VLCMediaPlayer(options: ["--no-video-title-show"])
    @ObservationIgnored private var candidates: [URL] = []
    @ObservationIgnored private var index = 0
    @ObservationIgnored private var startAt = 0.0
    @ObservationIgnored private var label = ""
    @ObservationIgnored private var restarts = 0
    @ObservationIgnored private var watchdog: Task<Void, Never>?
    /// Bumped on every start and stop, so late events from a previous stream are ignored.
    @ObservationIgnored private var generation = 0

    override init() {
        super.init()
        surface.backgroundColor = .black
        player.drawable = surface
        player.delegate = self
    }

    func play(_ urls: [String], live: Bool, label: String, startAt: Double = 0) {
        candidates = urls.compactMap { URL(string: $0) }
        isLive = live
        self.label = label
        self.startAt = startAt
        retry()
    }

    func retry() {
        index = 0
        restarts = 0
        start()
    }

    private func start() {
        generation += 1
        watchdog?.cancel()
        isPaused = false
        time = startAt
        duration = 0
        guard candidates.indices.contains(index) else {
            state = .failed("Nothing to play.")
            return
        }
        state = .loading(label)
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .moviePlayback)
        try? AVAudioSession.sharedInstance().setActive(true)
        UIApplication.shared.isIdleTimerDisabled = true

        let media = VLCMedia(url: candidates[index])
        media.addOption(":http-user-agent=\(Net.userAgent)")
        media.addOption(":network-caching=\(isLive ? 1500 : 2000)")
        if !isLive, startAt > 0 { media.addOption(":start-time=\(Int(startAt))") }
        player.media = media
        player.play()

        let current = generation
        watchdog = Task { [weak self] in
            try? await Task.sleep(for: .seconds(25))
            guard !Task.isCancelled, let self, self.generation == current, case .loading = self.state else { return }
            self.tryNext()
        }
    }

    private func tryNext() {
        if index + 1 < candidates.count {
            index += 1
            start()
            return
        }
        generation += 1
        watchdog?.cancel()
        player.stop()
        UIApplication.shared.isIdleTimerDisabled = false
        state = .failed(isLive
            ? "The channel may be offline, or your account may already be in use on another device."
            : "The provider refused the video or its format isn't supported.")
    }

    func stop() {
        generation += 1
        watchdog?.cancel()
        candidates = []
        player.stop()
        state = .idle
        UIApplication.shared.isIdleTimerDisabled = false
    }

    // MARK: Movie and episode controls
    func togglePause() { isPaused ? resume() : pause() }

    func pause() {
        guard state == .playing, !isPaused else { return }
        player.pause()
        isPaused = true
        UIApplication.shared.isIdleTimerDisabled = false
    }

    func resume() {
        guard state == .playing, isPaused else { return }
        player.play()
        isPaused = false
        UIApplication.shared.isIdleTimerDisabled = true
    }

    func seek(to seconds: Double) {
        guard duration > 0 else { return }
        let t = min(max(0, seconds), max(0, duration - 2))
        player.time = VLCTime(int: Int32(t * 1000))
        time = t
    }

    // MARK: Sound and subtitle tracks
    private static func tracks(_ names: [Any]?, _ ids: [Any]?) -> [Track] {
        zip((ids ?? []).compactMap { ($0 as? NSNumber)?.int32Value }, (names ?? []).map { "\($0)" }).map(Track.init)
    }

    var audioTracks: [Track] { Self.tracks(player.audioTrackNames, player.audioTrackIndexes) }
    var subtitleTracks: [Track] { Self.tracks(player.videoSubTitlesNames, player.videoSubTitlesIndexes) }
    var audioTrack: Int32 {
        get { player.currentAudioTrackIndex }
        set { player.currentAudioTrackIndex = newValue }
    }
    var subtitleTrack: Int32 {
        get { player.currentVideoSubTitleIndex }
        set { player.currentVideoSubTitleIndex = newValue }
    }

    /// Decoded picture and sound counts, used by the tests to prove that a stream really plays.
    var decoded: (video: Int, audio: Int) {
        guard let s = player.media?.statistics else { return (0, 0) }
        return (Int(s.decodedVideo), Int(s.decodedAudio))
    }

    // MARK: VLC events
    fileprivate func timeChanged() {
        guard !candidates.isEmpty else { return }
        if case .loading = state { state = .playing }
        guard state == .playing else { return }
        watchdog?.cancel()
        time = Double(player.time.intValue) / 1000
        if let length = player.media?.length.value { duration = length.doubleValue / 1000 }
    }

    fileprivate func ended() {
        guard !candidates.isEmpty else { return }
        if case .failed = state { return }
        if !isLive {
            guard state == .playing else { return tryNext() }
            time = duration
            onEnded()
        } else if state == .playing, restarts < 5 {
            // Providers drop live connections now and then: reconnect to the same stream.
            restarts += 1
            start()
        } else {
            tryNext()
        }
    }
}

extension Playback: VLCMediaPlayerDelegate {
    nonisolated func mediaPlayerStateChanged(_ note: Notification) {
        guard let state = (note.object as? VLCMediaPlayer)?.state else { return }
        // Handled in a later turn: stopping VLC from inside its own callback can deadlock.
        Task { @MainActor in
            let current = self.generation
            await Task.yield()
            guard current == self.generation else { return }
            switch state {
            case .ended: self.ended()
            case .error: self.tryNext()
            default: break
            }
        }
    }

    nonisolated func mediaPlayerTimeChanged(_ note: Notification) {
        Task { @MainActor in self.timeChanged() }
    }
}

/// Shows the shared video surface. Only the active one holds it.
struct VideoSurface: UIViewRepresentable {
    let playback: Playback
    let active: Bool

    func makeUIView(context: Context) -> UIView {
        let v = UIView()
        v.backgroundColor = .black
        v.isUserInteractionEnabled = false
        return v
    }

    func updateUIView(_ view: UIView, context: Context) {
        guard active, playback.surface.superview !== view else { return }
        playback.surface.frame = view.bounds
        playback.surface.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(playback.surface)
    }
}
