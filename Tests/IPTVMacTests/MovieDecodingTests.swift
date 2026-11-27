import Foundation
import XCTest
@testable import IPTVMac

final class MovieDecodingTests: XCTestCase {
    func testDecodesMovieWithInconsistentTypes() throws {
        let json = """
        [{"stream_id":"42","name":"Filme","stream_icon":"https://x.com/a.jpg","category_id":7,"container_extension":"mkv","rating":8.1},
         {"stream_id":43,"name":null,"stream_icon":"","category_id":"7"}]
        """.data(using: .utf8)!
        let movies = try JSONDecoder().decode([Movie].self, from: json)
        XCTAssertEqual(movies.count, 2)
        XCTAssertEqual(movies[0].id, 42)
        XCTAssertEqual(movies[0].containerExtension, "mkv")
        XCTAssertEqual(movies[0].categoryID, "7") // Int vira "7", não "7.0"
        XCTAssertEqual(movies[0].rating, "8.1")
        XCTAssertEqual(movies[1].name, "Sem título")
        XCTAssertNil(movies[1].posterURL)
    }

    /// Formato real do servidor: rating string, rating_5based float/int, added timestamp em string.
    func testDecodesRealServerShape() throws {
        let json = #"""
        [{"num":1,"name":"A Queda 2 No Limite - 2026 ","stream_type":"movie","stream_id":452746,
          "stream_icon":"http:\/\/x.com\/a.jpg","rating":"7.239","rating_5based":3.6,"added":"1795722056",
          "is_adult":"0","category_id":"1108","container_extension":"mp4","custom_sid":"","direct_source":""},
         {"stream_id":2,"name":"B","rating":"","rating_5based":3,"added":1700000000},
         {"stream_id":3,"name":1917,"rating":null,"rating_5based":"4,5","added":""},
         {"stream_id":4,"name":"C","rating_5based":null,"added":"0"}]
        """#.data(using: .utf8)!
        let movies = try JSONDecoder().decode([Movie].self, from: json)

        XCTAssertEqual(movies[0].name, "A Queda 2 No Limite - 2026") // espaço final removido
        XCTAssertEqual(movies[0].rating5, 3.6)
        XCTAssertEqual(movies[0].added, Date(timeIntervalSince1970: 1_795_722_056))
        XCTAssertEqual(movies[0].displayRating ?? 0, 7.239, accuracy: 0.001)

        XCTAssertNil(movies[1].rating)
        XCTAssertEqual(movies[1].rating5, 3)
        XCTAssertEqual(movies[1].added, Date(timeIntervalSince1970: 1_700_000_000))
        XCTAssertEqual(movies[1].displayRating, 6) // deriva de rating_5based

        XCTAssertEqual(movies[2].name, "1917")
        XCTAssertEqual(movies[2].rating5, 4.5)
        XCTAssertNil(movies[2].added)

        XCTAssertNil(movies[3].rating5)
        XCTAssertNil(movies[3].added) // "0" = sem data
        XCTAssertNil(movies[3].displayRating)
        XCTAssertEqual(movies[3].sortRating, 0)
    }

    func testSearchKeyIsNormalized() throws {
        let movie = Movie(id: 1, name: "AÇÃO Épica: Coração")
        XCTAssertEqual(movie.searchKey, "acao epica: coracao")
        XCTAssertEqual(Movie.normalize("ÁRVORE"), "arvore")
    }

    func testLossyArraySkipsBrokenItems() throws {
        let json = #"[{"stream_id":1,"name":"Ok"},{"name":"sem id"},"lixo",null,{"stream_id":"x"},{"stream_id":2}]"#
            .data(using: .utf8)!
        let list = try JSONDecoder().decode(LossyArray<Movie>.self, from: json)
        XCTAssertEqual(list.elements.map(\.id), [1, 2])
    }

    func testCategoryDecoderIsTolerant() throws {
        let json = #"[{"category_id":20,"category_name":" AÇAO "},{"category_id":"5","category_name":null}]"#
            .data(using: .utf8)!
        let cats = try JSONDecoder().decode([VODCategory].self, from: json)
        XCTAssertEqual(cats, [VODCategory(id: "20", name: "AÇAO"), VODCategory(id: "5", name: "Sem nome")])
    }

    func testMovieRoundTripsThroughCacheEncoding() throws {
        let original = Movie(id: 9, name: "Ação", posterURL: URL(string: "http://x.com/p.jpg"), categoryID: "3",
                             containerExtension: "mkv", rating: "7.5", rating5: 3.8,
                             added: Date(timeIntervalSince1970: 1_700_000_123))
        let data = try JSONEncoder().encode([original])
        let decoded = try JSONDecoder().decode([Movie].self, from: data)
        XCTAssertEqual(decoded, [original])
    }

    func testBuildsStreamURL() throws {
        let client = XtreamClient(credentials: .init(server: URL(string: "http://srv.com:8080")!, username: "u", password: "p"))
        let json = #"[{"stream_id":10,"name":"A","container_extension":"mp4"}]"#.data(using: .utf8)!
        let movie = try JSONDecoder().decode([Movie].self, from: json)[0]
        XCTAssertEqual(client.streamURL(for: movie).absoluteString, "http://srv.com:8080/movie/u/p/10.mp4")
    }
}

final class CatalogTests: XCTestCase {
    private let movies = [
        Movie(id: 1, name: "Zorro", categoryID: "a", rating5: 2, added: Date(timeIntervalSince1970: 100)),
        Movie(id: 2, name: "Ação Total", categoryID: "b", rating5: 4.5, added: Date(timeIntervalSince1970: 300)),
        Movie(id: 3, name: "acaso", categoryID: "a", rating5: nil, added: nil),
        Movie(id: 2, name: "Duplicado", categoryID: "b"),
    ]

    func testIndexDedupesAndCounts() {
        let index = CatalogIndex(items: movies)
        XCTAssertEqual(index.totalCount, 3)
        XCTAssertEqual(index.counts, ["a": 2, "b": 1])
    }

    func testSortOrders() {
        let index = CatalogIndex(items: movies)
        XCTAssertEqual(index.filter(scope: .all, sort: .recent, query: "").map(\.id), [2, 1, 3])
        XCTAssertEqual(index.filter(scope: .all, sort: .name, query: "").map(\.id), [2, 3, 1])
        XCTAssertEqual(index.filter(scope: .all, sort: .rating, query: "").map(\.id), [2, 1, 3])
    }

    func testFilterByCategoryAndAccentInsensitiveSearch() {
        let index = CatalogIndex(items: movies)
        XCTAssertEqual(index.filter(scope: .category("a"), sort: .name, query: "").map(\.id), [3, 1])
        XCTAssertEqual(index.filter(scope: .all, sort: .name, query: "AÇA").map(\.id), [2, 3])
        XCTAssertEqual(index.filter(scope: .all, sort: .name, query: "total acao").map(\.id), [2])
        XCTAssertEqual(index.filter(scope: .category("a"), sort: .name, query: "total").map(\.id), [])
    }

    func testCacheKeyHasNoSecretsAndIgnoresPassword() {
        let a = Credentials(server: URL(string: "http://Srv.com:8080/")!, username: "joao", password: "segredo")
        let b = Credentials(server: URL(string: "http://srv.com:8080")!, username: "joao", password: "outra")
        let url = CatalogCache.fileURL(for: a, in: URL(fileURLWithPath: "/tmp"))
        XCTAssertEqual(CatalogCache.key(for: a), CatalogCache.key(for: b))
        XCTAssertFalse(url.path.contains("segredo"))
        XCTAssertFalse(url.path.contains("joao"))
        XCTAssertNotEqual(CatalogCache.key(for: a),
                          CatalogCache.key(for: .init(server: a.server, username: "maria", password: "x")))
    }

    /// O cache de filmes gravado antes da generalização (lista sob "movies") continua válido.
    func testLegacyMovieCacheStillLoads() throws {
        let dir = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: dir) }
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let url = dir.appending(path: "c.json")
        try Data(#"{"version":1,"savedAt":5,"categories":[{"category_id":"a","category_name":"A"}],"movies":[{"stream_id":1,"name":"X"}]}"#.utf8).write(to: url)
        let loaded = try XCTUnwrap(CatalogCache.load(from: url, as: Movie.self))
        XCTAssertEqual(loaded.items.map(\.id), [1])
    }

    func testCachePrefixesAndDeleteAll() throws {
        let dir = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: dir) }
        let creds = Credentials(server: URL(string: "http://srv.com")!, username: "u", password: "p")
        let movies = CatalogCache.fileURL(for: creds, in: dir)
        let series = CatalogCache.fileURL(for: creds, kind: .series, in: dir)
        XCTAssertTrue(movies.lastPathComponent.hasPrefix("catalog-"))
        XCTAssertTrue(series.lastPathComponent.hasPrefix("series-"))
        try CatalogCache.save(CatalogSnapshot<Movie>(savedAt: .now, categories: [], items: []), to: movies)
        try CatalogCache.save(CatalogSnapshot<Series>(savedAt: .now, categories: [], items: []), to: series)
        CatalogCache.deleteAll(for: creds, in: dir)
        XCTAssertFalse(FileManager.default.fileExists(atPath: movies.path))
        XCTAssertFalse(FileManager.default.fileExists(atPath: series.path))
    }

    func testCacheSaveAndLoad() throws {
        let dir = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: dir) }
        let url = dir.appending(path: "c.json")
        let snapshot = CatalogSnapshot(savedAt: Date(timeIntervalSince1970: 5),
                                       categories: [.init(id: "a", name: "A")], items: Array(movies.prefix(3)))
        try CatalogCache.save(snapshot, to: url)
        let loaded = try XCTUnwrap(CatalogCache.load(from: url, as: Movie.self))
        XCTAssertEqual(loaded.items, snapshot.items)
        XCTAssertEqual(loaded.categories, snapshot.categories)

        try Data("lixo".utf8).write(to: url)
        XCTAssertNil(CatalogCache.load(from: url, as: Movie.self))
        XCTAssertFalse(FileManager.default.fileExists(atPath: url.path)) // corrompido é apagado
    }

    func testDurationTextWithUnitsAndSpaces() {
        XCTAssertEqual(MovieInfo.seconds(fromDuration: "1h 47m 30s"), 3600 + 47 * 60 + 30)
        XCTAssertEqual(MovieInfo.seconds(fromDuration: "1 h 47 m"), 3600 + 47 * 60)
        XCTAssertEqual(MovieInfo.seconds(fromDuration: "107 min"), 107 * 60)
        XCTAssertEqual(MovieInfo.seconds(fromDuration: "107"), 107 * 60)
        XCTAssertEqual(MovieInfo.seconds(fromDuration: "01:47:39"), 3600 + 47 * 60 + 39)
        XCTAssertNil(MovieInfo.seconds(fromDuration: "abc"))
    }

    func testPosterOnlyAcceptsHTTP() throws {
        let json = Data(#"{"stream_id":1,"name":"a","stream_icon":"file:///etc/hosts"}"#.utf8)
        XCTAssertNil(try JSONDecoder().decode(Movie.self, from: json).posterURL)
    }
}
