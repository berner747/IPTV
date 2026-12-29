import SwiftUI

/// Full-screen player for movies and episodes.
struct VodScreen: View {
    @Environment(AppModel.self) private var model
    @State private var controls = true
    @State private var scrub: Double?
    @State private var touched = 0

    private var player: Playback { model.playback }

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            VideoSurface(playback: player, active: model.vod != nil).ignoresSafeArea()
            Color.clear
                .contentShape(Rectangle())
                .ignoresSafeArea()
                .onTapGesture { controls.toggle() }
                .accessibilityElement()
                .accessibilityLabel("Video")
                .accessibilityIdentifier("vodStage")
                .accessibilityAddTraits(.isButton)

            switch player.state {
            case .loading(let label): LoadingView(label: label).allowsHitTesting(false)
            case .failed(let message): ErrorView(title: "Couldn't play this video", message: message) { player.retry() }
            default: EmptyView()
            }
            if controls || player.state != .playing { overlay }
        }
        .foregroundStyle(.white)
        .preferredColorScheme(.dark)
        .statusBarHidden(!controls)
        .persistentSystemOverlays(.hidden)
        .animation(.easeOut(duration: 0.2), value: controls)
        .onAppear { rotate(to: true) }
        .onDisappear { rotate(to: false) }
        .onChange(of: player.time) { model.saveProgress(throttled: true) }
        .onChange(of: model.vod?.key) { scrub = nil }
        .task(id: "\(touched)-\(controls)-\(player.isPaused)-\(player.state == .playing)-\(scrub != nil)") {
            guard controls, !player.isPaused, player.state == .playing, scrub == nil else { return }
            try? await Task.sleep(for: .seconds(4))
            if !Task.isCancelled { controls = false }
        }
    }

    private var overlay: some View {
        VStack {
            HStack(spacing: 14) {
                icon("chevron.left", "Back") { model.closeVod() }
                Text(model.vod?.title ?? "").font(.subheadline.bold()).lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
                if player.state == .playing { tracks }
                if let next = model.vod?.next {
                    Button("Next episode") {
                        touched += 1
                        next()
                    }
                    .buttonStyle(Pill())
                }
            }
            Spacer()
            if player.state == .playing {
                HStack(spacing: 44) {
                    icon("gobackward.10", "Back 10 seconds", size: 28) { player.seek(to: player.time - 10) }
                    icon(player.isPaused ? "play.fill" : "pause.fill", player.isPaused ? "Play" : "Pause", size: 38) { player.togglePause() }
                    icon("goforward.10", "Forward 10 seconds", size: 28) { player.seek(to: player.time + 10) }
                }
                Spacer()
                if player.duration > 0 { seekBar }
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .background {
            LinearGradient(stops: [.init(color: .black.opacity(0.7), location: 0), .init(color: .clear, location: 0.35),
                                   .init(color: .clear, location: 0.65), .init(color: .black.opacity(0.75), location: 1)],
                           startPoint: .top, endPoint: .bottom)
                .ignoresSafeArea()
                .allowsHitTesting(false)
        }
    }

    private var seekBar: some View {
        HStack(spacing: 12) {
            Text(clockText(scrub ?? player.time)).accessibilityIdentifier("position")
            Slider(value: Binding(get: { min(scrub ?? player.time, player.duration) }, set: { scrub = $0 }), in: 0...player.duration) { editing in
                if !editing, let s = scrub {
                    player.seek(to: s)
                    scrub = nil
                }
            }
            .accessibilityLabel("Position")
            Text(clockText(player.duration))
        }
        .font(.footnote.monospacedDigit())
    }

    private var tracks: some View {
        Menu {
            let audio = player.audioTracks, subs = player.subtitleTracks
            if audio.count > 1 {
                Picker("Sound", selection: Binding(get: { player.audioTrack }, set: { player.audioTrack = $0 })) {
                    ForEach(audio) { Text($0.name).tag($0.id) }
                }
                .pickerStyle(.inline)
            }
            if subs.count > 1 {
                Picker("Subtitles", selection: Binding(get: { player.subtitleTrack }, set: { player.subtitleTrack = $0 })) {
                    ForEach(subs) { Text($0.name).tag($0.id) }
                }
                .pickerStyle(.inline)
            } else {
                Text("No subtitles in this video")
            }
        } label: { Image(systemName: "captions.bubble").font(.system(size: 18, weight: .semibold)).frame(width: 44, height: 44) }
            .accessibilityLabel("Sound and subtitles")
    }

    private func icon(_ name: String, _ label: String, size: CGFloat = 18, _ action: @escaping () -> Void) -> some View {
        Button {
            touched += 1
            action()
        } label: {
            Image(systemName: name).font(.system(size: size, weight: .semibold)).frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
        }
        .accessibilityLabel(label)
    }
}
