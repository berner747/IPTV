import SwiftUI

struct LoginView: View {
    @EnvironmentObject private var session: IPTVSession

    @State private var serverURL = ""
    @State private var username = ""
    @State private var password = ""
    @State private var showPassword = false
    @State private var localError: String?
    @State private var appeared = false

    var body: some View {
        ZStack {
            ScreenBackground()

            ScrollView {
                VStack(alignment: .leading, spacing: 28) {
                    VStack(alignment: .leading, spacing: 10) {
                        Text("StreamGuide")
                            .font(.system(size: 42, weight: .bold, design: .rounded))
                            .foregroundStyle(AppTheme.textPrimary)
                            .opacity(appeared ? 1 : 0)
                            .offset(y: appeared ? 0 : 12)

                        Text("Add your IPTV server, username, and password to browse live TV, movies, series, and the EPG guide.")
                            .font(.body)
                            .foregroundStyle(AppTheme.textSecondary)
                            .opacity(appeared ? 1 : 0)
                            .offset(y: appeared ? 0 : 10)
                    }
                    .padding(.top, 48)

                    VStack(spacing: 14) {
                        field(
                            title: "IPTV Server / Link",
                            text: $serverURL,
                            prompt: "http://provider.example:8080",
                            icon: "link"
                        )
                        field(
                            title: "Username",
                            text: $username,
                            prompt: "Your username",
                            icon: "person"
                        )
                        passwordField
                    }
                    .opacity(appeared ? 1 : 0)
                    .offset(y: appeared ? 0 : 16)

                    if let localError {
                        Text(localError)
                            .font(.footnote)
                            .foregroundStyle(AppTheme.danger)
                    }

                    Button(action: submit) {
                        HStack {
                            if session.isBusy {
                                ProgressView()
                                    .tint(AppTheme.background)
                            } else {
                                Text("Connect")
                                    .font(.headline)
                            }
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 16)
                        .foregroundStyle(AppTheme.background)
                        .background(canSubmit ? AppTheme.accent : AppTheme.accent.opacity(0.35))
                        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                    }
                    .disabled(!canSubmit || session.isBusy)

                    Text("Works with Xtream Codes–compatible IPTV providers. Your password is stored in the iOS Keychain on this device.")
                        .font(.caption)
                        .foregroundStyle(AppTheme.textSecondary)
                }
                .padding(.horizontal, 22)
                .padding(.bottom, 40)
            }
        }
        .onAppear {
            withAnimation(.easeOut(duration: 0.55)) {
                appeared = true
            }
        }
    }

    private var canSubmit: Bool {
        !serverURL.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            && !username.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            && !password.isEmpty
    }

    private var passwordField: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Password")
                .font(.caption.weight(.semibold))
                .foregroundStyle(AppTheme.textSecondary)
            HStack {
                Image(systemName: "lock")
                    .foregroundStyle(AppTheme.textSecondary)
                Group {
                    if showPassword {
                        TextField("Your password", text: $password)
                    } else {
                        SecureField("Your password", text: $password)
                    }
                }
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                Button {
                    showPassword.toggle()
                } label: {
                    Image(systemName: showPassword ? "eye.slash" : "eye")
                        .foregroundStyle(AppTheme.textSecondary)
                }
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 13)
            .background(AppTheme.surface)
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        }
    }

    private func field(title: String, text: Binding<String>, prompt: String, icon: String) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title)
                .font(.caption.weight(.semibold))
                .foregroundStyle(AppTheme.textSecondary)
            HStack {
                Image(systemName: icon)
                    .foregroundStyle(AppTheme.textSecondary)
                TextField(prompt, text: text)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .keyboardType(title.contains("Server") ? .URL : .default)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 13)
            .background(AppTheme.surface)
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        }
    }

    private func submit() {
        localError = nil
        let credentials = IPTVCredentials(
            serverURL: serverURL,
            username: username.trimmingCharacters(in: .whitespacesAndNewlines),
            password: password
        )
        Task {
            do {
                try await session.login(with: credentials)
            } catch {
                localError = error.localizedDescription
            }
        }
    }
}
