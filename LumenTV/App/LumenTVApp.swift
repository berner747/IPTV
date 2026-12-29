import SwiftUI

@main
struct LumenTVApp: App {
    @State private var model: AppModel
    @Environment(\.scenePhase) private var phase

    init() {
        #if DEBUG
        if CommandLine.arguments.contains("-resetForTests") { Store.resetForTests() }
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
        .toast(model)
    }
}
