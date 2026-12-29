import XCTest
@testable import LumenTV

/// Needs TestSupport/mock_xtream.py running on port 8790.
@MainActor
final class PlaybackTests: XCTestCase {
    private let base = "http://localhost:8790"

    private func play(_ urls: [String], live: Bool, startAt: Double = 0) async throws -> Playback {
        let p = Playback()
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 320, height: 180))
        p.surface.frame = window.bounds
        window.addSubview(p.surface)
        window.isHidden = false
        addTeardownBlock { @MainActor in
            p.stop()
            window.isHidden = true
        }
        p.play(urls, live: live, label: "Test", startAt: startAt)
        return p
    }

    private func wait(_ seconds: Double = 30, _ what: String, until done: () -> Bool) async throws {
        let end = Date().addingTimeInterval(seconds)
        while !done() {
            if Date() > end { return XCTFail("Timed out: \(what)") }
            try await Task.sleep(for: .milliseconds(200))
        }
    }

    func testLiveMpegTs() async throws {
        let p = try await play(["\(base)/live/demo/demo/101.ts"], live: true)
        try await wait("picture and sound") { p.state == .playing && p.decoded.video > 10 && p.decoded.audio > 10 }
    }

    func testDolbySoundInMkv() async throws {
        let p = try await play(["\(base)/series/demo/demo/902.mkv"], live: false)
        try await wait("picture and Dolby sound") { p.state == .playing && p.decoded.video > 10 && p.decoded.audio > 10 }
        XCTAssertEqual(p.duration, 40, accuracy: 1)
    }

    func testStartPositionAndSeek() async throws {
        let p = try await play(["\(base)/movie/demo/demo/501.mp4"], live: false, startAt: 20)
        try await wait("resume") { p.state == .playing && p.duration > 0 && p.time > 19 }
        XCTAssertLessThan(p.time, 30)
        p.seek(to: 5)
        try await wait("seek back") { p.time > 5.2 && p.time < 15 }
    }

    func testFallsBackToNextAddress() async throws {
        let p = try await play(["\(base)/missing.ts", "\(base)/live/demo/demo/101.ts"], live: true)
        try await wait("second address") { p.state == .playing }
    }

    func testReportsFailure() async throws {
        let p = try await play(["\(base)/missing.ts"], live: true)
        try await wait("failure") { if case .failed = p.state { true } else { false } }
    }

    func testEndIsReported() async throws {
        let p = try await play(["\(base)/movie/demo/demo/501.mp4"], live: false, startAt: 34)
        var ended = false
        p.onEnded = { ended = true }
        try await wait("end of video") { ended }
    }
}
