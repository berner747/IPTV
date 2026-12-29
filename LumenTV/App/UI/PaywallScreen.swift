import SwiftUI

/// Offers the free trial or the one-time unlock. Says what each costs before anything starts, as Apple requires.
struct PaywallScreen: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    private var unlock: Unlock { model.unlock }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 16) {
                    Image(systemName: "play.tv.fill").font(.system(size: 52)).foregroundStyle(Theme.accent).accessibilityHidden(true)
                    Text(title).font(.title2.bold())
                    if let full = unlock.full, let trial = unlock.trial {
                        Text(explanation(full.displayPrice)).font(.subheadline).foregroundStyle(Theme.soft)
                        if unlock.status == .notStarted {
                            button("Start 7-day free trial", primary: true) { await unlock.buy(trial) }
                        }
                        button("Unlock forever for \(full.displayPrice)", primary: unlock.status != .notStarted) {
                            let done = await unlock.buy(full)
                            if done { model.toast = "Thank you! Lumen TV is unlocked." }
                            return done
                        }
                    } else if unlock.loadingProducts {
                        ProgressView()
                    } else {
                        Text("Couldn't reach the App Store. Check your connection and try again.").font(.subheadline).foregroundStyle(Theme.soft)
                        Button("Try again") { Task { await unlock.loadProducts() } }.buttonStyle(Pill(primary: true))
                    }
                    button("Restore purchase", primary: false) { await unlock.restore() }
                    if let message = unlock.message { Text(message).font(.footnote).foregroundStyle(Theme.gold) }
                    Text("Lumen TV is a player. It doesn't include any channels, movies or shows.").font(.caption).foregroundStyle(Theme.muted)
                }
                .multilineTextAlignment(.center)
                .padding(24)
                .frame(maxWidth: 520)
                .frame(maxWidth: .infinity)
            }
            .background(Theme.bg)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } } }
        }
        .task {
            unlock.message = nil
            await unlock.loadProducts()
        }
    }

    private var title: String {
        switch unlock.status {
        case .checking, .notStarted: "Try Lumen TV free for 7 days"
        case .trial(let days): "\(days) \(days == 1 ? "day" : "days") left in your free trial"
        case .expired: "Your free trial has ended"
        case .unlocked: "Lumen TV is unlocked"
        }
    }

    private func explanation(_ price: String) -> String {
        switch unlock.status {
        case .expired: "Pay \(price) once to keep playing live TV, movies and shows. It's not a subscription."
        case .trial: "When the trial ends, live TV, movies and shows stop playing unless you unlock Lumen TV for \(price). You pay once, and it's not a subscription."
        default: "Everything works during the trial. After 7 days, live TV, movies and shows stop playing unless you unlock Lumen TV for \(price). You pay once, it's not a subscription, and you are never charged automatically."
        }
    }

    private func button(_ label: String, primary: Bool, _ action: @escaping () async -> Bool) -> some View {
        Button {
            Task { if await action() { dismiss() } }
        } label: { Text(label).frame(maxWidth: .infinity) }
            .buttonStyle(Pill(primary: primary))
            .disabled(unlock.busy)
    }
}
