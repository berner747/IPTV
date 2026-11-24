import SwiftUI

struct MainTabView: View {
    @EnvironmentObject private var session: IPTVSession
    @State private var selectedTab = 0

    var body: some View {
        TabView(selection: $selectedTab) {
            LiveTVView()
                .tabItem {
                    Label("Live TV", systemImage: "tv")
                }
                .tag(0)

            MoviesView()
                .tabItem {
                    Label("Movies", systemImage: "film")
                }
                .tag(1)

            SeriesView()
                .tabItem {
                    Label("Series", systemImage: "rectangle.stack")
                }
                .tag(2)

            EPGGuideView()
                .tabItem {
                    Label("EPG", systemImage: "calendar")
                }
                .tag(3)

            SettingsView()
                .tabItem {
                    Label("Account", systemImage: "person.crop.circle")
                }
                .tag(4)
        }
        .tint(AppTheme.accent)
        .fullScreenCover(item: $session.playbackItem) { item in
            PlayerView(item: item) {
                session.dismissPlayer()
            }
        }
    }
}
