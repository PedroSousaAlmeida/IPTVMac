import Foundation
import XCTest
@testable import IPTVMac

final class LiveFavoritesTests: XCTestCase {
    func testFavoritesAndLastPlayedPersistPerKind() async throws {
        let dir = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: dir) }
        let history = WatchHistory(accountKey: "t", directory: dir)
        await history.setFavorite(kind: "live", id: 5, true)
        await history.setFavorite(kind: "live", id: 6, true)
        await history.setFavorite(kind: "live", id: 6, true) // repetido não duplica
        await history.setFavorite(kind: "live", id: 5, false)
        await history.setFavorite(kind: "outro", id: 9, true)
        await history.setLastPlayed(kind: "live", id: 6)
        await history.setLastPlayed(kind: "live", id: 7)
        await history.clear() // limpar o histórico não apaga favoritos

        let reopened = WatchHistory(accountKey: "t", directory: dir)
        let favorites = await reopened.favoriteIDs(kind: "live")
        let last = await reopened.lastPlayed(kind: "live")
        XCTAssertEqual(favorites, [6])
        XCTAssertEqual(last, 7)
        await reopened.setLastPlayed(kind: "live", id: nil)
        let cleared = await reopened.lastPlayed(kind: "live")
        XCTAssertNil(cleared)
    }
}
