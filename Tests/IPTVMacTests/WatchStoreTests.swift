import Foundation
import XCTest
@testable import IPTVMac

@MainActor
final class WatchStoreTests: XCTestCase {
    func testReloadSeesQueuedWritesAndBuildsBadges() async throws {
        let dir = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: dir) }
        let store = WatchStore(accountKey: "t", directory: dir)
        let movie = WatchContext(key: .init(kind: .movie, id: 1), title: "Filme", posterURL: nil, seriesID: nil, startAt: nil)
        let e1 = WatchContext(key: .init(kind: .episode, id: 11), title: "S · T1E1 · A", posterURL: nil, seriesID: 9, startAt: nil)
        let e2 = WatchContext(key: .init(kind: .episode, id: 12), title: "S · T1E2 · B", posterURL: nil, seriesID: 9, startAt: nil)
        store.record(movie, position: 600, duration: 6000)
        store.record(e1, position: 2900, duration: 3000) // passou de 92%: visto
        store.record(e2, position: 300, duration: 3000)
        store.reload()
        try await Task.sleep(for: .milliseconds(300))

        XCTAssertEqual(store.continueItems(for: .movies).map(\.key), [movie.key])
        XCTAssertEqual(store.continueItems(for: .series).map(\.key), [e2.key])
        XCTAssertEqual(store.badge(for: Series(id: 9, name: "S"))?.key, e2.key)
        XCTAssertEqual(store.progress(for: e1.key)?.watched, true)

        store.removeFromContinue(seriesID: 9)
        store.setWatched(Movie(id: 1, name: "Filme"), true)
        try await Task.sleep(for: .milliseconds(300))
        XCTAssertTrue(store.continueWatching.isEmpty)
        XCTAssertEqual(store.progress(for: e1.key)?.watched, true) // "remover" não apaga o que já foi visto
        XCTAssertEqual(store.progress(for: movie.key)?.watched, true)
    }
}
