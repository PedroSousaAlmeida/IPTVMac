@testable import IPTVMac
import XCTest

/// Iniciais do substituto do logo do canal.
final class LiveViewHelpersTests: XCTestCase {
    func testInitialsTwoWords() {
        XCTAssertEqual(LiveTime.initials("Globo News HD"), "GN")
    }

    func testInitialsSingleWordAndQualityTags() {
        XCTAssertEqual(LiveTime.initials("ESPN FHD"), "ES")
        XCTAssertEqual(LiveTime.initials("[BR] sportv 2 H265"), "BS")
    }

    func testInitialsFallback() {
        XCTAssertEqual(LiveTime.initials(""), "TV")
        XCTAssertEqual(LiveTime.initials("24 | 4K"), "TV")
    }
}
