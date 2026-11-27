import Foundation
import XCTest
@testable import IPTVMac

/// "Assistidos recentemente" e favoritos de filmes/séries no SQLite da conta e no índice do catálogo.
final class RecentAndFavoritesTests: XCTestCase {
    private func makeHistory() -> (WatchHistory, URL) {
        let dir = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        return (WatchHistory(accountKey: "t", directory: dir), dir)
    }

    func testRecentMoviesIncludeWatchedNewestFirst() async throws {
        let (history, dir) = makeHistory()
        defer { try? FileManager.default.removeItem(at: dir) }
        await history.record(.init(kind: .movie, id: 1), title: "A", posterURL: nil, seriesID: nil, position: 600, duration: 6000)
        await history.record(.init(kind: .movie, id: 2), title: "B", posterURL: nil, seriesID: nil, position: 5900, duration: 6000) // visto
        await history.setWatched(.init(kind: .movie, id: 3), true, title: "C", posterURL: nil, seriesID: nil)
        await history.record(.init(kind: .movie, id: 1), title: "A", posterURL: nil, seriesID: nil, position: 900, duration: 6000) // tocado de novo
        await history.record(.init(kind: .episode, id: 50), title: "S", posterURL: nil, seriesID: 9, position: 10, duration: 100)

        let recent = await history.recent(kind: .movie)
        XCTAssertEqual(recent.map(\.key.id), [1, 3, 2]) // inclui os vistos; episódio não entra
        XCTAssertEqual(recent.first { $0.key.id == 2 }?.watched, true)
        let limited = await history.recent(kind: .movie, limit: 2)
        XCTAssertEqual(limited.map(\.key.id), [1, 3])
    }

    func testMarkingUnwatchedDoesNotJumpToTopOfRecent() async throws {
        let (history, dir) = makeHistory()
        defer { try? FileManager.default.removeItem(at: dir) }
        await history.record(.init(kind: .movie, id: 1), title: "A", posterURL: nil, seriesID: nil, position: 600, duration: 6000)
        await history.setWatched(.init(kind: .movie, id: 2), true, title: "B", posterURL: nil, seriesID: nil)
        await history.record(.init(kind: .movie, id: 3), title: "C", posterURL: nil, seriesID: nil, position: 60, duration: 6000)
        await history.setWatched(.init(kind: .movie, id: 2), false, title: "B", posterURL: nil, seriesID: nil)
        await history.setWatched(.init(kind: .movie, id: 4), false, title: "D", posterURL: nil, seriesID: nil)
        let recent = await history.recent(kind: .movie)
        XCTAssertEqual(recent.map(\.key.id), [3, 1]) // B saiu, D nunca entrou
    }

    func testRecentSeriesOnePerSeriesWithLatestEpisode() async throws {
        let (history, dir) = makeHistory()
        defer { try? FileManager.default.removeItem(at: dir) }
        func ep(_ id: Int, series: Int?) async {
            await history.record(.init(kind: .episode, id: id), title: "E\(id)", posterURL: nil, seriesID: series,
                                 position: 120, duration: 3000)
        }
        await ep(11, series: 9)
        await ep(21, series: 8)
        await ep(12, series: 9) // série 9 volta para o topo, com o episódio 12
        await ep(99, series: nil) // episódio sem série: não teria o que abrir
        await history.record(.init(kind: .movie, id: 1), title: "F", posterURL: nil, seriesID: nil, position: 600, duration: 6000)

        let recent = await history.recent(kind: .episode)
        XCTAssertEqual(recent.map(\.seriesID), [9, 8])
        XCTAssertEqual(recent.map(\.key.id), [12, 21])
    }

    func testHideFromRecentKeepsProgressAndComesBackWhenPlayedAgain() async throws {
        let (history, dir) = makeHistory()
        defer { try? FileManager.default.removeItem(at: dir) }
        let movie = WatchKey(kind: .movie, id: 1)
        await history.setWatched(movie, true, title: "A", posterURL: nil, seriesID: nil)
        await history.record(.init(kind: .episode, id: 11), title: "E", posterURL: nil, seriesID: 9, position: 600, duration: 3000)
        await history.record(.init(kind: .episode, id: 12), title: "E", posterURL: nil, seriesID: 9, position: 600, duration: 3000)

        await history.hideFromRecent(kind: "movie", id: 1)
        await history.hideFromRecent(kind: "series", id: 9)

        let hiddenMovies = await history.recent(kind: .movie)
        let hiddenSeries = await history.recent(kind: .episode)
        XCTAssertTrue(hiddenMovies.isEmpty)
        XCTAssertTrue(hiddenSeries.isEmpty)
        // Some só da lista: o "visto" e o progresso continuam.
        let kept = await history.progress(for: movie)
        XCTAssertEqual(kept?.watched, true)
        let keptEpisode = await history.progress(for: .init(kind: .episode, id: 11))
        XCTAssertNotNil(keptEpisode)

        try await Task.sleep(for: .milliseconds(5))
        // Outro episódio da série tocado depois: a série volta.
        await history.record(.init(kind: .episode, id: 13), title: "E", posterURL: nil, seriesID: 9, position: 60, duration: 3000)
        let back = await history.recent(kind: .episode)
        XCTAssertEqual(back.map(\.key.id), [13])

        // Sobrevive a reabrir o banco.
        let reopened = WatchHistory(accountKey: "t", directory: dir)
        let reopenedMovies = await reopened.recent(kind: .movie)
        XCTAssertTrue(reopenedMovies.isEmpty)
    }

    @MainActor
    func testStoreRecentIDsAndRemoveFromRecent() async throws {
        let dir = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: dir) }
        let store = WatchStore(accountKey: "t", directory: dir)
        let movie = WatchContext(key: .init(kind: .movie, id: 1), title: "F", posterURL: nil, seriesID: nil, startAt: nil)
        let episode = WatchContext(key: .init(kind: .episode, id: 11), title: "S", posterURL: nil, seriesID: 9, startAt: nil)
        store.record(movie, position: 5900, duration: 6000) // visto: continua em "recentes"
        store.record(episode, position: 300, duration: 3000)
        store.reload()
        try await Task.sleep(for: .milliseconds(300))
        XCTAssertEqual(store.recentIDs(for: .movies), [1])
        XCTAssertEqual(store.recentIDs(for: .series), [9])
        XCTAssertEqual(store.recentIDs(for: .live), [])

        store.removeFromRecent(Movie(id: 1, name: "F"))
        store.removeFromRecent(Series(id: 9, name: "S"))
        XCTAssertTrue(store.recentIDs(for: .movies).isEmpty) // some na hora
        try await Task.sleep(for: .milliseconds(300))
        XCTAssertTrue(store.recentIDs(for: .movies).isEmpty)
        XCTAssertTrue(store.recentIDs(for: .series).isEmpty)
        XCTAssertEqual(store.progress(for: movie.key)?.watched, true) // o "visto" fica
        XCTAssertNotNil(store.progress(for: episode.key))
    }

    func testMovieAndSeriesFavoritesAreSeparateKinds() async throws {
        let (history, dir) = makeHistory()
        defer { try? FileManager.default.removeItem(at: dir) }
        await history.setFavorite(kind: CatalogKind.movies.favoritesKind, id: 7, true)
        await history.setFavorite(kind: CatalogKind.series.favoritesKind, id: 7, true)
        await history.setFavorite(kind: CatalogKind.series.favoritesKind, id: 8, true)
        await history.setFavorite(kind: CatalogKind.live.favoritesKind, id: 1, true)
        await history.setFavorite(kind: CatalogKind.series.favoritesKind, id: 7, false)

        let reopened = WatchHistory(accountKey: "t", directory: dir)
        let movies = await reopened.favoriteIDs(kind: "movie")
        let series = await reopened.favoriteIDs(kind: "series")
        let live = await reopened.favoriteIDs(kind: "live")
        XCTAssertEqual(movies, [7])
        XCTAssertEqual(series, [8])
        XCTAssertEqual(live, [1])
    }

    func testIndexFiltersFavoritesAndRecent() {
        let movies = [
            Movie(id: 1, name: "Zebra", categoryID: "a"),
            Movie(id: 2, name: "Alfa", categoryID: "b"),
            Movie(id: 3, name: "Beta", categoryID: "a"),
        ]
        let index = CatalogIndex(items: movies)
        // Favoritos: na ordenação escolhida e com busca; id fora do catálogo não conta.
        XCTAssertEqual(index.filter(scope: .favorites, sort: .name, query: "", favorites: [1, 2, 404]).map(\.id), [2, 1])
        XCTAssertEqual(index.filter(scope: .favorites, sort: .name, query: "zeb", favorites: [1, 2]).map(\.id), [1])
        XCTAssertEqual(index.filter(scope: .favorites, sort: .name, query: "", favorites: []).map(\.id), [])
        XCTAssertEqual(index.presentCount([1, 2, 404]), 2)
        // Recentes: ordem do histórico (ignora a ordenação), sem repetir, sem o que sumiu do catálogo.
        XCTAssertEqual(index.filter(scope: .recent, sort: .name, query: "", recent: [3, 404, 1, 3]).map(\.id), [3, 1])
        XCTAssertEqual(index.filter(scope: .recent, sort: .name, query: "beta", recent: [3, 1]).map(\.id), [3])
        // Os outros escopos não mudam com favoritos/recentes.
        XCTAssertEqual(index.filter(scope: .all, sort: .name, query: "", favorites: [1], recent: [1]).map(\.id), [2, 3, 1])
    }
}
