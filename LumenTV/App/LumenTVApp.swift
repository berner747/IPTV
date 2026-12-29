import SwiftUI

@main
struct LumenTVApp: App {
    @State private var model: AppModel
    @Environment(\.scenePhase) private var phase

    init() {
        #if DEBUG
        if CommandLine.arguments.contains("-resetForTests") {
            Store.resetForTests()
            StallMonitor.start()
        }
        #endif
        _model = State(initialValue: AppModel())
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(model)
                .preferredColorScheme(.dark)
                .tint(Theme.accent)
        }
        .onChange(of: phase) { _, now in
            if now == .background { model.appHidden() }
            if now == .active { model.appVisible() }
        }
    }
}

#if DEBUG
/// Logs whenever the main thread is stuck, so a frozen screen shows up in the test logs.
enum StallMonitor {
    static func start() {
        Thread.detachNewThread {
            while true {
                let asked = Date(), answered = DispatchSemaphore(value: 0)
                DispatchQueue.main.async { answered.signal() }
                if answered.wait(timeout: .now() + 1) == .timedOut {
                    log.error("Main thread stuck")
                    answered.wait()
                    log.error("Main thread freed after \(Date().timeIntervalSince(asked), privacy: .public) s")
                }
                Thread.sleep(forTimeInterval: 0.5)
            }
        }
    }
}
#endif

struct RootView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        @Bindable var model = model
        TabView(selection: $model.tab) {
            LiveScreen()
                .tabItem { Label("Live TV", systemImage: "play.tv") }
                .tag(AppTab.live)
            LibraryScreen(kind: .shows)
                .tabItem { Label("TV Shows", systemImage: "tv") }
                .tag(AppTab.shows)
            LibraryScreen(kind: .movies)
                .tabItem { Label("Movies", systemImage: "film") }
                .tag(AppTab.movies)
            SettingsScreen()
                .tabItem { Label("Settings", systemImage: "gearshape") }
                .tag(AppTab.settings)
        }
        .fullScreenCover(isPresented: Binding(get: { model.vod != nil }, set: { if !$0 { model.closeVod() } })) {
            VodScreen().toast(model)
        }
        .sheet(isPresented: $model.paywall, onDismiss: model.paywallClosed) { PaywallScreen() }
        .toast(model)
    }
}
