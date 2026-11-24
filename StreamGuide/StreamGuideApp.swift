import SwiftUI

@main
struct StreamGuideApp: App {
    @StateObject private var session = IPTVSession()

    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(session)
                .preferredColorScheme(.dark)
        }
    }
}

struct RootView: View {
    @EnvironmentObject private var session: IPTVSession

    var body: some View {
        Group {
            if session.isAuthenticated {
                MainTabView()
            } else {
                LoginView()
            }
        }
        .animation(.easeInOut(duration: 0.25), value: session.isAuthenticated)
        .task {
            await session.restoreIfNeeded()
        }
    }
}
