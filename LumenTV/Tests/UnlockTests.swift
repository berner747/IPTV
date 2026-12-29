import StoreKitTest
import XCTest
@testable import LumenTV

/// Uses Apple's pretend App Store with TestSupport/LumenTV.storekit. No real purchases are made.
@MainActor
final class UnlockTests: XCTestCase {
    private var session: SKTestSession!
    private let day = 86_400.0

    override func setUp() async throws {
        let file = URL(filePath: #filePath).deletingLastPathComponent().deletingLastPathComponent().appending(path: "TestSupport/LumenTV.storekit")
        session = try SKTestSession(contentsOf: file)
        session.resetToDefaultState()
        session.disableDialogs = true
        session.clearTransactions()
    }

    override func tearDown() async throws { session.clearTransactions() }

    private func fresh() async -> Unlock {
        let u = Unlock(open: false)
        await u.refresh()
        return u
    }

    func testTrialDays() {
        let start = Date(timeIntervalSince1970: 1_800_000_000)
        func at(_ days: Double) -> Unlock.Status { Unlock.trialStatus(started: start, now: start.addingTimeInterval(days * day)) }
        XCTAssertEqual(at(0), .trial(daysLeft: 7))
        XCTAssertEqual(at(6.9), .trial(daysLeft: 1))
        XCTAssertEqual(at(7), .expired)
        XCTAssertEqual(at(-2), .expired, "setting the clock back must not extend the trial")
    }

    func testTrialThenUnlock() async throws {
        let u = await fresh()
        XCTAssertEqual(u.status, .notStarted)
        XCTAssertFalse(u.allowed)
        await u.loadProducts()
        let trial = try XCTUnwrap(u.trial), full = try XCTUnwrap(u.full)
        XCTAssertEqual(trial.price, 0)
        XCTAssertEqual(full.displayPrice, "$9.99")

        let started = await u.buy(trial)
        XCTAssertTrue(started, u.message ?? "")
        XCTAssertEqual(u.status, .trial(daysLeft: 7))
        XCTAssertEqual(u.status(at: Date().addingTimeInterval(8 * day)), .expired)

        let bought = await u.buy(full)
        XCTAssertTrue(bought, u.message ?? "")
        XCTAssertEqual(u.status(at: Date().addingTimeInterval(400 * day)), .unlocked)

        let reinstalled = await fresh()
        XCTAssertEqual(reinstalled.status, .unlocked, "the App Store remembers the purchase")
    }

    func testReinstallingKeepsTheSameTrial() async throws {
        let u = await fresh()
        await u.loadProducts()
        let started = await u.buy(try XCTUnwrap(u.trial))
        XCTAssertTrue(started, u.message ?? "")

        // Nothing about the trial is stored by the app, so a new instance is what a reinstalled app sees.
        let reinstalled = await fresh()
        let later = Date().addingTimeInterval(8 * day)
        XCTAssertEqual(reinstalled.status, .trial(daysLeft: 7))
        XCTAssertEqual(reinstalled.status(at: later), .expired)

        try await Task.sleep(for: .seconds(2))
        let start = reinstalled.trialStart
        await reinstalled.loadProducts()
        _ = await reinstalled.buy(try XCTUnwrap(reinstalled.trial))
        XCTAssertEqual(reinstalled.trialStart, start, "accepting the trial again must keep the first date")
    }

    func testRefundLocksAgain() async throws {
        let u = await fresh()
        await u.loadProducts()
        let bought = await u.buy(try XCTUnwrap(u.full))
        XCTAssertTrue(bought, u.message ?? "")
        let t = try XCTUnwrap(session.allTransactions().first { $0.productIdentifier == Unlock.unlockID })
        try session.refundTransaction(identifier: t.identifier)
        for _ in 0..<25 where u.status == .unlocked {
            try await Task.sleep(for: .milliseconds(200))
            await u.refresh()
        }
        XCTAssertEqual(u.status, .notStarted)
    }
}
