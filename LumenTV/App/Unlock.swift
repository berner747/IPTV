import Foundation
import Observation
import StoreKit

/// Seven days free, then one payment to keep using the app.
/// Apple's rule 3.1.1 wants the trial set up as a free "7-day Trial" purchase, so it starts when the person
/// accepts it. The App Store remembers that date, so deleting and reinstalling the app doesn't restart it.
@MainActor @Observable
final class Unlock {
    /// Both must exist in App Store Connect as non-consumable purchases: the trial at $0, the unlock at $9.99.
    static let trialID = "com.lumentv.app.trial7"
    static let unlockID = "com.lumentv.app.unlock"
    static let trialDays = 7
    private static let day = 86_400.0

    enum Status: Equatable {
        case checking, notStarted, trial(daysLeft: Int), expired, unlocked
    }

    private(set) var trial: Product?
    private(set) var full: Product?
    private(set) var loadingProducts = false
    private(set) var busy = false
    var message: String?

    private var checked = false
    private var owned = false
    private(set) var trialStart: Date?
    @ObservationIgnored var onChange: () -> Void = {}
    @ObservationIgnored private var updates: Task<Void, Never>?

    /// Builds run from Xcode have no App Store behind them, so they skip the trial unless a test asks for it.
    @ObservationIgnored let open: Bool
    @ObservationIgnored private var clockOffset = 0.0

    init(open: Bool? = nil) {
        #if DEBUG
        self.open = open ?? !CommandLine.arguments.contains("-testPurchases")
        clockOffset = UserDefaults.standard.double(forKey: "daysLater") * Self.day
        #else
        self.open = false
        #endif
        updates = Task { [weak self] in
            // Purchases approved later or made on another device, and refunds.
            for await update in Transaction.updates {
                if case .verified(let t) = update { await t.finish() }
                await self?.refresh()
            }
        }
    }

    deinit { updates?.cancel() }

    var status: Status { status(at: Date().addingTimeInterval(clockOffset)) }

    var allowed: Bool {
        switch status {
        case .unlocked, .trial: true
        default: false
        }
    }

    func status(at now: Date) -> Status {
        if open || owned { return .unlocked }
        guard checked else { return .checking }
        guard let trialStart else { return .notStarted }
        return Self.trialStatus(started: trialStart, now: now)
    }

    static func trialStatus(started: Date, now: Date) -> Status {
        let elapsed = now.timeIntervalSince(started)
        // A clock set backwards doesn't extend the trial.
        if elapsed < -day { return .expired }
        let left = trialDays - Int(max(0, elapsed) / day)
        return left > 0 ? .trial(daysLeft: left) : .expired
    }

    /// Reads what this Apple Account owns. Works offline from the App Store's copy on the phone.
    func refresh() async {
        var owned = false, start: Date?
        for await entitlement in Transaction.currentEntitlements {
            guard case .verified(let t) = entitlement, t.revocationDate == nil else { continue }
            if t.productID == Self.unlockID { owned = true }
            if t.productID == Self.trialID { start = min(t.originalPurchaseDate, t.purchaseDate) }
        }
        self.owned = owned
        trialStart = start
        checked = true
        onChange()
    }

    func loadProducts() async {
        guard full == nil || trial == nil, !loadingProducts else { return }
        loadingProducts = true
        defer { loadingProducts = false }
        let list = (try? await Product.products(for: [Self.trialID, Self.unlockID])) ?? []
        trial = list.first { $0.id == Self.trialID }
        full = list.first { $0.id == Self.unlockID }
    }

    /// Returns whether the app can be used afterwards.
    func buy(_ product: Product) async -> Bool {
        guard !busy else { return false }
        busy = true
        message = nil
        defer { busy = false }
        do {
            switch try await product.purchase() {
            case .success(.verified(let t)):
                await t.finish()
                await refresh()
                if !allowed { message = "Your free trial has already been used." }
                return allowed
            case .success(.unverified): message = "The App Store couldn't confirm this purchase. Try Restore purchase."
            case .pending: message = "Your purchase is waiting for approval. Lumen TV unlocks as soon as it goes through."
            case .userCancelled: break
            @unknown default: break
            }
        } catch { message = "The purchase didn't go through. \(error.localizedDescription)" }
        return false
    }

    /// Returns whether the paid unlock was found.
    func restore() async -> Bool {
        guard !busy else { return false }
        busy = true
        message = nil
        defer { busy = false }
        do { try await AppStore.sync() } catch StoreKitError.userCancelled { return false } catch {
            message = "Couldn't reach the App Store. \(error.localizedDescription)"
            return false
        }
        await refresh()
        if !owned { message = "No purchase was found for this Apple Account." }
        return owned
    }
}
