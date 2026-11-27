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

    func testContinueWatchingRules() {
        func p(_ kind: WatchKind, _ id: Int, series: Int? = nil, pos: Double, dur: Double = 3000,
               watched: Bool = false, at t: Double) -> WatchProgress {
            WatchProgress(key: .init(kind: kind, id: id), title: "", posterURL: nil, seriesID: series,
                          position: pos, duration: dur, watched: watched, updatedAt: Date(timeIntervalSince1970: t))
        }
        let rows = [
            p(.movie, 1, pos: 600, at: 1),
            p(.movie, 2, pos: 10, at: 9),                       // poucos segundos: não retoma
            p(.episode, 11, series: 9, pos: 900, at: 2),        // T1E1 pela metade...
            p(.episode, 12, series: 9, pos: 0, watched: true, at: 3), // ...depois T1E2 inteiro
            p(.episode, 21, series: 8, pos: 900, at: 4),
        ]
        let all = Dictionary(uniqueKeysWithValues: rows.map { ($0.key, $0) })
        let list = WatchHistory.continueWatching(from: all)
        // A série 9 sai: o registro mais recente dela não é retomável (igual à capa).
        XCTAssertEqual(list.map(\.key.id), [21, 1])
        // Limite por tipo: muitos filmes não esvaziam a faixa de séries.
        var many = all
        for i in 100..<150 { let r = p(.movie, i, pos: 600, at: Double(i)); many[r.key] = r }
        let capped = WatchHistory.continueWatching(from: many, limitPerKind: 20)
        XCTAssertEqual(capped.filter { $0.key.kind == .movie }.count, 20)
        XCTAssertEqual(capped.filter { $0.key.kind == .episode }.map(\.key.id), [21])
    }
}
