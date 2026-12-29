import SwiftUI

/// Player on top, channel list with now and next below. Turned sideways, only the video shows.
struct LiveScreen: View {
    @Environment(AppModel.self) private var model
    @Environment(\.verticalSizeClass) private var vertical
    private var fullscreen: Bool { vertical == .compact }

    var body: some View {
        Group {
            switch model.live {
            case .idle where model.source == nil: Notice("Add your IPTV service in Settings to start watching.")
            case .idle, .loading: LoadingView(label: "Loading channels…")
            case .failed(let message): ErrorView(title: "Couldn't load channels", message: message) { model.loadLive(refresh: true) }
            case .ready: content
            }
        }
        .background(Theme.bg.ignoresSafeArea())
        .toolbar(fullscreen && model.live.value != nil ? .hidden : .visible, for: .tabBar)
        .statusBarHidden(fullscreen)
        .persistentSystemOverlays(fullscreen ? .hidden : .automatic)
    }

    private var content: some View {
        GeometryReader { g in
            VStack(spacing: 0) {
                PlayerStage(fullscreen: fullscreen)
                    .frame(height: fullscreen ? g.size.height : g.size.width * 9 / 16)
                if !fullscreen {
                    LiveToolbar()
                    ChannelList()
                }
            }
        }
        .ignoresSafeArea(edges: fullscreen ? .all : [])
    }
}

// MARK: - Player
private struct PlayerStage: View {
    @Environment(AppModel.self) private var model
    let fullscreen: Bool
    @State private var controls = false
    @State private var banner = false
    @State private var overlayGuide = false
    @State private var touched = 0

    var body: some View {
        ZStack {
            Color.black
            VideoSurface(playback: model.playback, active: model.vod == nil)
            Color.clear
                .contentShape(Rectangle())
                .onTapGesture {
                    if overlayGuide { overlayGuide = false } else { controls.toggle() }
                    touched += 1
                }
                .accessibilityElement()
                .accessibilityLabel("Video")
                .accessibilityIdentifier("stage")
                .accessibilityValue(model.playback.state == .playing ? "Playing" : "Not playing")
                .accessibilityAddTraits(.isButton)

            switch model.playback.state {
            case .loading(let label): LoadingView(label: label).background(.black.opacity(0.55)).allowsHitTesting(false)
            case .failed(let message):
                ErrorView(title: "Couldn't play \(model.current?.name ?? "this channel")", message: message) { model.playback.retry() }
                    .background(.black.opacity(0.7))
            case .idle where model.unlock.status == .notStarted || model.unlock.status == .expired:
                Button(model.unlock.status == .expired ? "Your free trial has ended. Unlock" : "Start your 7-day free trial") { model.paywall = true }
                    .buttonStyle(Pill(primary: true))
            case .idle where model.current == nil: Notice("Pick a channel to start watching.").allowsHitTesting(false)
            default: EmptyView()
            }

            if let ch = model.current, banner || controls, !overlayGuide {
                Banner(channel: ch)
                    .padding(fullscreen ? 28 : 10)
                    .frame(maxHeight: .infinity, alignment: .bottom)
                    .allowsHitTesting(false)
            }
            if controls, !overlayGuide { buttons }
            if overlayGuide, fullscreen {
                OverlayGuide(close: { overlayGuide = false }, touched: $touched)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .transition(.move(edge: .leading))
            }
        }
        .clipped()
        .animation(.easeOut(duration: 0.2), value: controls)
        .animation(.easeOut(duration: 0.2), value: overlayGuide)
        .onChange(of: fullscreen) { overlayGuide = false }
        .task(id: model.current?.id) {
            banner = true
            try? await Task.sleep(for: .seconds(4.5))
            if !Task.isCancelled { banner = false }
        }
        .task(id: "\(touched)-\(controls)-\(overlayGuide)") {
            try? await Task.sleep(for: .seconds(overlayGuide ? 20 : 4))
            guard !Task.isCancelled else { return }
            controls = false
            overlayGuide = false
        }
    }

    private var buttons: some View {
        HStack(spacing: 8) {
            round("chevron.up", "Previous channel") { model.channelStep(-1) }
            round("chevron.down", "Next channel") { model.channelStep(1) }
            if fullscreen { round("list.bullet", "Channel guide") { overlayGuide = true } }
            round(fullscreen ? "arrow.down.right.and.arrow.up.left" : "arrow.up.left.and.arrow.down.right",
                  fullscreen ? "Exit full screen" : "Full screen") { rotate(to: !fullscreen) }
        }
        .padding(.horizontal, fullscreen ? 50 : 8)
        .padding(.vertical, fullscreen ? 20 : 8)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topTrailing)
    }

    private func round(_ icon: String, _ label: String, _ action: @escaping () -> Void) -> some View {
        Button {
            touched += 1
            action()
        } label: {
            Image(systemName: icon)
                .font(.body.weight(.semibold))
                .frame(width: 44, height: 44)
                .background(.black.opacity(0.6), in: Circle())
        }
        .foregroundStyle(.white)
        .accessibilityLabel(label)
    }
}

private struct Banner: View {
    @Environment(AppModel.self) private var model
    let channel: Channel
    var body: some View {
        let now = Date(), p = model.nowNext(channel, at: now).now
        HStack(spacing: 12) {
            Text("\(channel.num)").font(.title2.bold()).foregroundStyle(Theme.accent)
            Logo(channel: channel)
            VStack(alignment: .leading, spacing: 3) {
                Text(channel.name).font(.subheadline.bold())
                Text(p.map { "\($0.title) · \($0.start.clock)–\($0.stop.clock)" } ?? "No guide information")
                    .font(.caption)
                    .foregroundStyle(Theme.muted)
                if let p { Bar(fraction: p.progress(at: now)) }
            }
            .lineLimit(1)
        }
        .padding(12)
        .frame(maxWidth: 560)
        .background(Color(hex: 0x0A0D12).opacity(0.85), in: RoundedRectangle(cornerRadius: 12))
    }
}

/// Browse channels over the video while in full screen.
private struct OverlayGuide: View {
    @Environment(AppModel.self) private var model
    let close: () -> Void
    @Binding var touched: Int

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                step("chevron.left", "Previous category", -1)
                Text(model.liveOptions.first { $0.id == model.liveCat }?.label ?? "").font(.subheadline.bold()).lineLimit(1).frame(maxWidth: .infinity)
                step("chevron.right", "Next category", 1)
                Button(action: close) { Image(systemName: "xmark").frame(width: 40, height: 40) }.accessibilityLabel("Close guide")
            }
            .foregroundStyle(Theme.text)
            .padding(.horizontal, 8)
            .padding(.top, 10)
            ChannelList(compact: true).simultaneousGesture(DragGesture().onChanged { _ in touched += 1 })
        }
        .padding(.leading, 44)
        .frame(width: 430)
        .background(Color(hex: 0x080A0F).opacity(0.93))
    }

    private func step(_ icon: String, _ label: String, _ d: Int) -> some View {
        Button {
            touched += 1
            model.cycleLiveCat(d)
        } label: { Image(systemName: icon).frame(width: 40, height: 40) }
            .accessibilityLabel(label)
    }
}

// MARK: - Toolbar
private struct LiveToolbar: View {
    @Environment(AppModel.self) private var model
    @State private var picking = false
    @State private var searching = false
    @FocusState private var focused: Bool

    var body: some View {
        @Bindable var model = model
        HStack(spacing: 8) {
            if searching {
                SearchField(prompt: "Search channels", text: $model.liveQuery).focused($focused)
                Button("Cancel") {
                    model.liveQuery = ""
                    searching = false
                }
            } else {
                Button { picking = true } label: {
                    HStack(spacing: 6) {
                        Text(model.liveOptions.first { $0.id == model.liveCat }?.label ?? "Category")
                        Image(systemName: "chevron.down").font(.caption2)
                    }
                }
                .buttonStyle(Pill())
                .accessibilityIdentifier("categoryPicker")
                Spacer(minLength: 0)
                if !model.guideStatus.isEmpty { Text(model.guideStatus).font(.caption2).foregroundStyle(Theme.muted).lineLimit(1) }
                Button {
                    searching = true
                    focused = true
                } label: { Image(systemName: "magnifyingglass") }
                    .buttonStyle(Pill())
                    .accessibilityLabel("Search channels")
            }
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 7)
        .background(Theme.panel)
        .sheet(isPresented: $picking) {
            OptionPicker(title: "Category", options: model.liveOptions, selected: model.liveCat, pick: model.setLiveCat)
        }
    }
}

struct SearchField: View {
    let prompt: String
    @Binding var text: String
    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass").foregroundStyle(Theme.muted)
            TextField(prompt, text: $text)
                .autocorrectionDisabled()
                .textInputAutocapitalization(.never)
                .submitLabel(.search)
            if !text.isEmpty {
                Button { text = "" } label: { Image(systemName: "xmark.circle.fill") }
                    .foregroundStyle(Theme.muted)
                    .accessibilityLabel("Clear search")
            }
        }
        .padding(.horizontal, 12)
        .frame(height: 40)
        .background(Theme.panel2, in: Capsule())
    }
}

// MARK: - Channel list
private struct ChannelList: View {
    @Environment(AppModel.self) private var model
    var compact = false
    @State private var schedule: Channel?

    var body: some View {
        if model.channels.isEmpty {
            Notice(!model.liveQuery.isEmpty ? "No channels match your search."
                : model.liveCat == catFav ? "No favorites yet. Touch and hold a channel to add it."
                : "No channels in this category.")
        } else {
            TimelineView(.periodic(from: .now, by: 30)) { timeline in
                ScrollViewReader { proxy in
                    ScrollView {
                        LazyVStack(spacing: 3) {
                            ForEach(model.channels) { ch in row(ch, timeline.date) }
                        }
                        .padding(.horizontal, 6)
                        .padding(.vertical, 4)
                    }
                    .scrollDismissesKeyboard(.immediately)
                    .onAppear { proxy.scrollTo(model.current?.id, anchor: .center) }
                    .onChange(of: model.liveCat) { proxy.scrollTo(model.channels.first?.id, anchor: .top) }
                    .onChange(of: model.current?.id) { _, id in withAnimation { proxy.scrollTo(id) } }
                }
            }
            .sheet(item: $schedule) { ScheduleSheet(channel: $0) }
        }
    }

    private func row(_ ch: Channel, _ now: Date) -> some View {
        let (on, next) = model.nowNext(ch, at: now)
        let playing = ch.id == model.current?.id, favorite = model.favorites.contains(ch.id)
        return Button { model.tune(ch) } label: {
            HStack(spacing: 10) {
                Text("\(ch.num)").font(.caption).foregroundStyle(Theme.muted).frame(width: 34, alignment: .leading)
                Logo(channel: ch)
                VStack(alignment: .leading, spacing: 3) {
                    HStack(spacing: 5) {
                        Text(ch.name).font(.subheadline.weight(.semibold))
                        if favorite { Image(systemName: "star.fill").font(.caption2).foregroundStyle(Theme.gold).accessibilityLabel("Favorite") }
                    }
                    Text(on?.title ?? "No guide information").font(.footnote).foregroundStyle(on == nil ? Theme.muted : Theme.text)
                    if let on { Bar(fraction: on.progress(at: now)) }
                    if !compact, let next { Text("Next \(next.start.clock)  \(next.title)").font(.caption).foregroundStyle(Theme.muted) }
                }
                .lineLimit(1)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(10)
            .background(playing ? Theme.now : .clear, in: RoundedRectangle(cornerRadius: 10))
            .overlay(RoundedRectangle(cornerRadius: 10).stroke(playing ? Theme.accent.opacity(0.7) : .clear))
            .contentShape(RoundedRectangle(cornerRadius: 10))
        }
        .buttonStyle(.plain)
        .id(ch.id)
        .accessibilityIdentifier("channel-\(ch.num)")
        .accessibilityAddTraits(playing ? .isSelected : [])
        .contextMenu {
            Button { model.toggleFavorite(ch) } label: {
                Label(favorite ? "Remove from favorites" : "Add to favorites", systemImage: favorite ? "star.slash" : "star")
            }
            Button {
                model.fillShortGuide(ch)
                schedule = ch
            } label: { Label("Full schedule", systemImage: "calendar") }
        }
    }
}

/// Everything the guide knows about one channel.
private struct ScheduleSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let channel: Channel

    var body: some View {
        let now = Date(), list = model.programmes(channel).filter { $0.stop > now }
        NavigationStack {
            Group {
                if list.isEmpty { Notice("No guide information for this channel.") } else {
                    List(list, id: \.self) { p in
                        VStack(alignment: .leading, spacing: 4) {
                            Text("\(Calendar.current.isDateInToday(p.start) ? "" : p.start.formatted(.dateTime.weekday()) + " ")\(p.start.clock) – \(p.stop.clock)")
                                .font(.caption)
                                .foregroundStyle(p.start <= now ? Theme.accent : Theme.muted)
                            Text(p.title).font(.subheadline.weight(.semibold))
                            if p.start <= now { Bar(fraction: p.progress(at: now)) }
                            if !p.desc.isEmpty { Text(p.desc).font(.footnote).foregroundStyle(Theme.muted) }
                        }
                        .listRowBackground(p.start <= now ? Theme.now : Theme.panel)
                    }
                    .scrollContentBackground(.hidden)
                }
            }
            .background(Theme.bg)
            .navigationTitle(channel.name)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Watch") {
                        dismiss()
                        Task {
                            // The trial screen can't open until this one has closed.
                            if !model.unlock.allowed { try? await Task.sleep(for: .seconds(0.7)) }
                            model.tune(channel)
                        }
                    }
                }
            }
        }
        .presentationDetents([.medium, .large])
    }
}
