import XCTest

/// Walks through the app the way a person would, against TestSupport/mock_xtream.py on port 8790.
final class FlowTests: XCTestCase {
    private let app = XCUIApplication()

    override func setUp() {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
        app.launchArguments = ["-resetForTests"]
        app.launch()
    }

    override func tearDown() { XCUIDevice.shared.orientation = .portrait }

    private func shot(_ name: String) {
        let a = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        a.name = name
        a.lifetime = .keepAlways
        add(a)
    }

    private func find(_ e: XCUIElement, _ timeout: TimeInterval = 20, line: UInt = #line) {
        if !e.waitForExistence(timeout: timeout) {
            shot("failure")
            XCTFail("Missing: \(e)", line: line)
        }
    }

    private func type(_ text: String, into field: XCUIElement) {
        find(field)
        field.tap()
        field.typeText(text)
    }

    private func text(_ containing: String) -> XCUIElement {
        app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", containing)).firstMatch
    }

    private func signIn(password: String = "demo") {
        find(text("Welcome to Lumen TV"))
        app.buttons["Add a service"].tap()
        type("localhost:8790", into: app.textFields["Server URL"])
        type("demo", into: app.textFields["Username"])
        type(password, into: app.secureTextFields["Password"])
    }

    private func connect() {
        signIn()
        shot("01-add-service")
        app.buttons["Connect"].tap()
        find(app.buttons["channel-1"])
    }

    private func waitForPlaying() {
        let playing = NSPredicate(format: "value == 'Playing'")
        let stage = app.descendants(matching: .any).matching(playing).firstMatch
        find(stage, 40)
    }

    func testWrongPassword() {
        signIn(password: "wrong")
        app.buttons["Connect"].tap()
        find(text("Login failed"))
    }

    func testLiveTV() {
        connect()
        find(text("All channels (30)")) // French and Arabic groups are hidden
        find(text("on 1"))
        app.buttons["channel-4"].tap()
        waitForPlaying()
        shot("02-live")

        app.buttons["channel-3"].press(forDuration: 1.2)
        find(app.buttons["Full schedule"])
        app.buttons["Full schedule"].tap()
        find(app.buttons["Watch"])
        shot("03-schedule")
        app.buttons["Close"].tap()

        app.buttons["categoryPicker"].tap()
        let sports = app.buttons["UK| SPORTS (15)"]
        find(sports)
        shot("04-categories")
        sports.tap()
        find(app.buttons["channel-16"])

        XCUIDevice.shared.orientation = .landscapeLeft
        find(app.buttons["stage"])
        Thread.sleep(forTimeInterval: 6)
        XCTAssertFalse(app.buttons["channel-16"].exists, "sideways shows only the video")
        shot("05-live-sideways")
        app.buttons["stage"].tap()
        find(app.buttons["Channel guide"])
        app.buttons["Channel guide"].tap()
        find(app.buttons["channel-16"])
        shot("06-guide-overlay")
        app.buttons["channel-17"].tap()
        XCUIDevice.shared.orientation = .portrait
        find(app.buttons["categoryPicker"])
        waitForPlaying()
    }

    func testChannelThatDoesNotPlay() {
        connect()
        app.buttons["channel-2"].tap()
        find(text("Couldn't play News 2"), 60)
        shot("07-channel-offline")
    }

    func testShowsAndMovies() {
        connect()
        app.tabBars.buttons["TV Shows"].tap()
        let show = app.buttons.containing(NSPredicate(format: "label CONTAINS 'Test Show'")).firstMatch
        find(show)
        XCTAssertFalse(text("Dizi").exists)
        show.tap()
        find(app.buttons["Play S1 E1"])
        shot("08-show")
        app.buttons.containing(NSPredicate(format: "label CONTAINS 'Dolby'")).firstMatch.tap()
        find(app.buttons["Pause"], 40)
        Thread.sleep(forTimeInterval: 1.5)
        shot("09-episode")
        find(app.buttons["Back"])
        app.buttons["Back"].tap()

        app.tabBars.buttons["Movies"].tap()
        let movie = app.buttons.containing(NSPredicate(format: "label CONTAINS 'Test Movie One'")).firstMatch
        find(movie)
        shot("10-movies")
        movie.tap()
        find(app.buttons["Play"])
        shot("11-movie")

        app.tabBars.buttons["Settings"].tap()
        find(text("In use"))
        find(text("Active"))
        shot("12-settings")
        app.buttons.containing(NSPredicate(format: "label CONTAINS 'Live TV categories'")).firstMatch.tap()
        find(text("2 of 4 shown"))
        shot("13-hide-categories")
        app.buttons.containing(NSPredicate(format: "label CONTAINS 'FILMS'")).firstMatch.tap()
        app.buttons["Save"].tap()
        app.tabBars.buttons["Live TV"].tap()
        find(text("All channels (35)"))
    }
}
