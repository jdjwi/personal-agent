import XCTest

/// 시뮬레이터에서 처음부터 끝까지: 주소 연결(실행 인자) → 허용 → 건강 앱 권한 '모두 켜기' → 30일 치 보내기 → '알아서 보내는 중'
/// 주소는 환경변수 HEALTHLINK_TEST_ADDRESS (실제 에이전트의 시험용 주소)
final class HealthLinkUITests: XCTestCase {
    func testFirstRun() throws {
        let address = try XCTUnwrap(ProcessInfo.processInfo.environment["HEALTHLINK_TEST_ADDRESS"], "HEALTHLINK_TEST_ADDRESS 필요")
        let app = XCUIApplication()
        app.launchArguments = ["-seedHealth", "-address", address]
        app.launch()

        let start = app.buttons["허용하고 시작"]
        XCTAssertTrue(start.waitForExistence(timeout: 10))
        attach(app, "1-허용 전")
        start.tap()

        // 건강 앱 권한 시트 (iOS 27: 쓰기·읽기 두 장. 장마다 '모두 선택' → 맨 아래 '계속'/'허용')
        let any = app.descendants(matching: .any)
        let selectAll = any.matching(NSPredicate(format: "identifier == 'UIA.Health.AuthSheet.AllCategoryButton' OR label IN %@ OR label ENDSWITH '모두 선택'", ["Turn On All", "모두 켜기"])).firstMatch
        XCTAssertTrue(selectAll.waitForExistence(timeout: 15), "건강 권한 시트가 안 뜸")
        attach(app, "2-권한 시트")
        for page in 0..<3 {
            guard selectAll.waitForExistence(timeout: 5) else { break }
            selectAll.tap()
            let next = any.matching(NSPredicate(format: "label IN %@", ["허용", "계속", "Allow", "Continue"])).firstMatch
            XCTAssertTrue(next.waitForExistence(timeout: 5))
            for _ in 0..<12 where !next.isHittable { app.swipeUp() }
            attach(app, "2-권한 \(page + 1)장")
            next.tap()
            sleep(1)
        }
        // iOS 27: 마지막 장 '얼마나 공유할지' → '최근 30일 및 향후 데이터' → '허용'
        let range = any.matching(NSPredicate(format: "label BEGINSWITH '최근 30일' OR label BEGINSWITH 'Last 30'")).firstMatch
        if range.waitForExistence(timeout: 5) {
            range.tap()
            attach(app, "2-권한 범위")
            any.matching(NSPredicate(format: "label IN %@", ["허용", "Allow"])).firstMatch.tap()
        }

        let done = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", "알아서 보내는 중")).firstMatch
        XCTAssertTrue(done.waitForExistence(timeout: 90), "보내기가 끝나지 않음: \(app.debugDescription.prefix(1500))")
        attach(app, "3-완료")
        XCTAssertFalse(app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", "보내기 멈춤")).firstMatch.exists)
    }

    private func attach(_ app: XCUIApplication, _ name: String) {
        let a = XCTAttachment(screenshot: app.screenshot())
        a.name = name
        a.lifetime = .keepAlways
        add(a)
    }
}
