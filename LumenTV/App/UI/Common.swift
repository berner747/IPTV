import os
import SwiftUI

enum Theme {
    static let bg = Color(hex: 0x0C0F14)
    static let panel = Color(hex: 0x141922)
    static let panel2 = Color(hex: 0x1B2230)
    static let line = Color(hex: 0x262F3F)
    static let text = Color(hex: 0xE8ECF3)
    static let soft = Color(hex: 0xCFD5E0)
    static let muted = Color(hex: 0x8B95A7)
    static let accent = Color(hex: 0x7C8CFF)
    static let accent2 = Color(hex: 0x5563E0)
    static let now = Color(hex: 0x23304D)
    static let red = Color(hex: 0xFF6B6B)
    static let gold = Color(hex: 0xFFCC4D)
}

extension Color {
    init(hex: UInt32) {
        self.init(red: Double(hex >> 16 & 0xFF) / 255, green: Double(hex >> 8 & 0xFF) / 255, blue: Double(hex & 0xFF) / 255)
    }
}

extension Date {
    var clock: String { formatted(date: .omitted, time: .shortened) }
}

func clockText(_ seconds: Double) -> String {
    let s = Int(max(0, seconds))
    return s >= 3600 ? String(format: "%d:%02d:%02d", s / 3600, s / 60 % 60, s % 60) : String(format: "%d:%02d", s / 60, s % 60)
}

/// The rounded button used across the app.
struct Pill: ButtonStyle {
    var primary = false
    var selected = false

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.subheadline.weight(.semibold))
            .lineLimit(1)
            .padding(.horizontal, 15)
            .padding(.vertical, 10)
            .foregroundStyle(primary ? .white : Theme.text)
            .background(primary ? Theme.accent2 : selected ? Theme.now : Theme.panel2, in: Capsule())
            .overlay(Capsule().stroke(selected ? Theme.accent : .clear))
            .opacity(configuration.isPressed ? 0.6 : 1)
            .contentShape(Capsule())
    }
}

struct Bar: View {
    let fraction: Double
    var height: CGFloat = 3
    var body: some View {
        GeometryReader { g in
            ZStack(alignment: .leading) {
                Theme.line
                Theme.accent.frame(width: g.size.width * min(1, max(0, fraction)))
            }
        }
        .frame(height: height)
        .clipShape(Capsule())
        .accessibilityHidden(true)
    }
}

struct RemoteImage<Fallback: View>: View {
    let url: String
    var fill = false
    @ViewBuilder let fallback: () -> Fallback

    var body: some View {
        if let u = URL(string: url), u.scheme != nil {
            AsyncImage(url: u) { phase in
                if let image = phase.image {
                    image.resizable().aspectRatio(contentMode: fill ? .fill : .fit)
                } else { fallback() }
            }
        } else { fallback() }
    }
}

struct Logo: View {
    let channel: Channel
    var body: some View {
        RemoteImage(url: channel.logo) {
            Text(String(channel.name.split(separator: " ").compactMap(\.first).prefix(3)))
                .font(.caption2.weight(.bold))
                .foregroundStyle(Theme.muted)
        }
        .padding(3)
        .frame(width: 50, height: 34)
        .background(Theme.panel2, in: RoundedRectangle(cornerRadius: 6))
        .accessibilityHidden(true)
    }
}

struct Poster: View {
    let url: String
    let name: String
    var body: some View {
        Color.clear
            .aspectRatio(2 / 3, contentMode: .fit)
            .overlay {
                RemoteImage(url: url, fill: true) {
                    Text(name)
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(Theme.muted)
                        .multilineTextAlignment(.center)
                        .padding(8)
                }
            }
            .background(Theme.panel2)
            .clipShape(RoundedRectangle(cornerRadius: 9))
            .accessibilityHidden(true)
    }
}

struct LoadingView: View {
    let label: String
    var body: some View {
        VStack(spacing: 12) {
            ProgressView().tint(Theme.accent)
            Text(label).font(.subheadline).foregroundStyle(Theme.muted)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

struct ErrorView: View {
    let title: String
    let message: String
    let retry: () -> Void
    var body: some View {
        VStack(spacing: 8) {
            Text(title).font(.headline)
            Text(message).font(.footnote).foregroundStyle(Theme.soft).multilineTextAlignment(.center)
            Button("Try again", action: retry).buttonStyle(Pill(primary: true)).padding(.top, 4)
        }
        .padding(.horizontal, 24)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

struct Notice: View {
    let text: String
    init(_ text: String) { self.text = text }
    var body: some View {
        Text(text)
            .foregroundStyle(Theme.muted)
            .multilineTextAlignment(.center)
            .padding(24)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

/// A searchable list used to choose a category: providers can have hundreds.
struct OptionPicker: View {
    let title: String
    let options: [Option]
    let selected: String
    let pick: (String) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""

    var body: some View {
        NavigationStack {
            ScrollViewReader { proxy in
                List(options.filter { query.isEmpty || $0.label.localizedCaseInsensitiveContains(query) }) { o in
                    Button {
                        pick(o.id)
                        dismiss()
                    } label: {
                        HStack {
                            Text(o.label).foregroundStyle(Theme.text)
                            Spacer()
                            if o.id == selected { Image(systemName: "checkmark").foregroundStyle(Theme.accent) }
                        }
                    }
                    .listRowBackground(o.id == selected ? Theme.now : Theme.panel)
                }
                .scrollContentBackground(.hidden)
                .background(Theme.bg)
                .onAppear { proxy.scrollTo(selected, anchor: .center) }
            }
            .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always))
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } } }
        }
        .presentationDetents([.medium, .large])
    }
}

extension View {
    func toast(_ model: AppModel) -> some View {
        overlay(alignment: .top) {
            if let text = model.toast {
                Text(text)
                    .font(.footnote.weight(.semibold))
                    .padding(.horizontal, 16)
                    .padding(.vertical, 11)
                    .background(Theme.panel2, in: RoundedRectangle(cornerRadius: 14))
                    .overlay(RoundedRectangle(cornerRadius: 14).stroke(Theme.line))
                    .padding(.horizontal, 20)
                    .padding(.top, 6)
                    .allowsHitTesting(false)
                    .transition(.move(edge: .top).combined(with: .opacity))
                    .task(id: text) {
                        try? await Task.sleep(for: .seconds(3.5))
                        if !Task.isCancelled { model.toast = nil }
                    }
            }
        }
        .animation(.easeOut(duration: 0.2), value: model.toast)
    }
}

/// Asks iOS to turn the screen, for the full-screen buttons.
@MainActor
@MainActor func rotate(to landscape: Bool) {
    rotation?.cancel()
    // iOS ignores the request while a screen is still sliding in or out, so ask again until it takes.
    rotation = Task {
        for _ in 0..<8 {
            guard let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).first else { return }
            if scene.interfaceOrientation.isLandscape == landscape { return }
            scene.requestGeometryUpdate(.iOS(interfaceOrientations: landscape ? .landscape : .portrait)) { log.error("Rotation refused: \($0)") }
            try? await Task.sleep(for: .milliseconds(400))
            if Task.isCancelled { return }
        }
    }
}
@MainActor private var rotation: Task<Void, Never>?

let log = Logger(subsystem: "com.lumentv.app", category: "app")
