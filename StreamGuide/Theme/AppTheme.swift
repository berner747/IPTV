import SwiftUI

enum AppTheme {
    static let background = Color(red: 0.06, green: 0.07, blue: 0.09)
    static let surface = Color(red: 0.11, green: 0.13, blue: 0.16)
    static let surfaceElevated = Color(red: 0.15, green: 0.17, blue: 0.21)
    static let accent = Color(red: 0.18, green: 0.78, blue: 0.72)
    static let accentMuted = Color(red: 0.18, green: 0.78, blue: 0.72).opacity(0.18)
    static let textPrimary = Color(red: 0.96, green: 0.97, blue: 0.98)
    static let textSecondary = Color(red: 0.62, green: 0.66, blue: 0.72)
    static let danger = Color(red: 0.92, green: 0.35, blue: 0.35)
    static let live = Color(red: 0.95, green: 0.28, blue: 0.32)

    static let titleFont = Font.system(.largeTitle, design: .rounded).weight(.bold)
    static let headlineFont = Font.system(.title2, design: .rounded).weight(.semibold)
    static let bodyFont = Font.system(.body, design: .default)
    static let captionFont = Font.system(.caption, design: .rounded)
}

struct ScreenBackground: View {
    var body: some View {
        ZStack {
            AppTheme.background
            RadialGradient(
                colors: [
                    AppTheme.accent.opacity(0.12),
                    .clear
                ],
                center: .topTrailing,
                startRadius: 20,
                endRadius: 420
            )
            LinearGradient(
                colors: [
                    Color(red: 0.08, green: 0.12, blue: 0.16).opacity(0.9),
                    AppTheme.background
                ],
                startPoint: .top,
                endPoint: .bottom
            )
        }
        .ignoresSafeArea()
    }
}
