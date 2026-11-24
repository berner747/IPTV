import AVKit
import SwiftUI

struct PlayerView: View {
    let item: PlaybackItem
    let onClose: () -> Void

    @State private var player: AVPlayer?
    @State private var statusMessage: String?
    @State private var appeared = false

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()

            if let player {
                VideoPlayer(player: player)
                    .ignoresSafeArea()
            } else {
                ProgressView("Preparing stream…")
                    .tint(AppTheme.accent)
                    .foregroundStyle(.white)
            }

            VStack {
                HStack {
                    Button(action: onClose) {
                        Image(systemName: "xmark")
                            .font(.headline.weight(.bold))
                            .foregroundStyle(.white)
                            .padding(12)
                            .background(.black.opacity(0.45))
                            .clipShape(Circle())
                    }

                    VStack(alignment: .leading, spacing: 2) {
                        Text(item.title)
                            .font(.headline)
                            .foregroundStyle(.white)
                            .lineLimit(1)
                        if let subtitle = item.subtitle, !subtitle.isEmpty {
                            Text(subtitle)
                                .font(.caption)
                                .foregroundStyle(.white.opacity(0.75))
                                .lineLimit(1)
                        }
                    }

                    Spacer()
                }
                .padding(.horizontal, 16)
                .padding(.top, 12)
                .opacity(appeared ? 1 : 0)

                Spacer()

                if let statusMessage {
                    Text(statusMessage)
                        .font(.footnote)
                        .foregroundStyle(.white)
                        .padding(.horizontal, 14)
                        .padding(.vertical, 8)
                        .background(.black.opacity(0.55))
                        .clipShape(Capsule())
                        .padding(.bottom, 28)
                }
            }
        }
        .statusBarHidden(true)
        .onAppear {
            withAnimation(.easeOut(duration: 0.35)) {
                appeared = true
            }
            startPlayback()
        }
        .onDisappear {
            player?.pause()
            player?.replaceCurrentItem(with: nil)
            player = nil
        }
    }

    private func startPlayback() {
        let avPlayer = AVPlayer(url: item.streamURL)
        avPlayer.automaticallyWaitsToMinimizeStalling = true
        player = avPlayer
        avPlayer.play()

        Task { @MainActor in
            try? await Task.sleep(nanoseconds: 4_000_000_000)
            if avPlayer.timeControlStatus != .playing, avPlayer.currentItem?.status != .readyToPlay {
                statusMessage = "If playback stalls, your provider may require .ts instead of HLS."
            }
        }
    }
}
