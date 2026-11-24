import SwiftUI

struct SettingsView: View {
    @EnvironmentObject private var session: IPTVSession
    @State private var showLogoutConfirm = false

    var body: some View {
        NavigationStack {
            ZStack {
                ScreenBackground()

                List {
                    Section("Account") {
                        row("Server", session.credentials?.normalizedServerURL ?? "—")
                        row("Username", session.credentials?.username ?? "—")
                        if let status = session.userInfo?.status {
                            row("Status", status.capitalized)
                        }
                        if let exp = session.userInfo?.expDate, let seconds = Double(exp) {
                            row("Expires", formatted(date: Date(timeIntervalSince1970: seconds)))
                        }
                        if let connections = session.userInfo?.maxConnections {
                            row("Max connections", connections)
                        }
                    }
                    .listRowBackground(AppTheme.surface.opacity(0.6))

                    Section("About") {
                        Text("StreamGuide connects to Xtream Codes–compatible IPTV services. Enter the portal URL your provider gave you, plus username and password.")
                            .font(.footnote)
                            .foregroundStyle(AppTheme.textSecondary)
                        Text("Use only services you are authorized to access.")
                            .font(.footnote)
                            .foregroundStyle(AppTheme.textSecondary)
                    }
                    .listRowBackground(AppTheme.surface.opacity(0.6))

                    Section {
                        Button(role: .destructive) {
                            showLogoutConfirm = true
                        } label: {
                            Label("Sign Out", systemImage: "rectangle.portrait.and.arrow.right")
                        }
                    }
                    .listRowBackground(AppTheme.surface.opacity(0.6))
                }
                .scrollContentBackground(.hidden)
            }
            .navigationTitle("Account")
            .confirmationDialog("Sign out of StreamGuide?", isPresented: $showLogoutConfirm, titleVisibility: .visible) {
                Button("Sign Out", role: .destructive) {
                    session.logout()
                }
                Button("Cancel", role: .cancel) {}
            }
        }
    }

    private func row(_ title: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title)
                .font(.caption.weight(.semibold))
                .foregroundStyle(AppTheme.textSecondary)
            Text(value)
                .font(.body)
                .foregroundStyle(AppTheme.textPrimary)
                .textSelection(.enabled)
        }
        .padding(.vertical, 2)
    }

    private func formatted(date: Date) -> String {
        let formatter = DateFormatter()
        formatter.dateStyle = .medium
        formatter.timeStyle = .short
        return formatter.string(from: date)
    }
}
