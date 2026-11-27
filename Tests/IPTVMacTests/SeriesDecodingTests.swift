import Foundation
import XCTest
@testable import IPTVMac

final class SeriesDecodingTests: XCTestCase {
    func testDecodesSeriesListWithInconsistentTypes() throws {
        let json = #"""
        [{"num":1,"name":" Dark ","series_id":"77","cover":"http:\/\/x.com\/c.jpg","plot":"Viagem no tempo.",
          "cast":"A, B","genre":"Drama","releaseDate":"2017-12-01","rating":"8.7","rating_5based":4.35,
          "last_modified":"1700000000","backdrop_path":["http:\/\/x.com\/b.jpg"],"category_id":12},
         {"series_id":78,"name":null,"cover":"","rating":0,"last_modified":0,"backdrop_path":"","category_id":"12"},
         {"name":"sem id"}]
        """#.data(using: .utf8)!
        let list = try JSONDecoder().decode(LossyArray<Series>.self, from: json).elements
        XCTAssertEqual(list.map(\.id), [77, 78])
        XCTAssertEqual(list[0].name, "Dark")
        XCTAssertEqual(list[0].categoryID, "12")
        XCTAssertEqual(list[0].year, 2017)
        XCTAssertEqual(list[0].added, Date(timeIntervalSince1970: 1_700_000_000))
        XCTAssertEqual(list[0].backdropURL?.absoluteString, "http://x.com/b.jpg")
        XCTAssertEqual(list[0].displayRating ?? 0, 8.7, accuracy: 0.001)
        XCTAssertEqual(list[1].name, "Sem título")
        XCTAssertNil(list[1].posterURL)
        XCTAssertNil(list[1].added)
        XCTAssertNil(list[1].displayRating)
    }

    func testSeriesRoundTripsThroughCacheEncoding() throws {
        let original = Series(id: 5, name: "Ação", posterURL: URL(string: "http://x.com/p.jpg"), categoryID: "3",
                              rating: "7.5", rating5: 3.8, added: Date(timeIntervalSince1970: 1_700_000_123),
                              plot: "P", cast: "C", director: "D", genre: "G", year: 2020,
                              backdropURL: URL(string: "http://x.com/b.jpg"))
        let data = try JSONEncoder().encode([original])
        XCTAssertEqual(try JSONDecoder().decode([Series].self, from: data), [original])
    }

    func testDecodesSeriesInfoWithEpisodeDictionary() throws {
        let json = #"""
        {"seasons":[{"season_number":"1","name":"Season 1","cover":"http:\/\/x.com\/s1.jpg"},
                    {"season_number":2,"name":"Parte Final"}],
         "info":{"name":"Dark","plot":"Sinopse","cast":"A","releaseDate":"2017","rating":"8.5",
                 "backdrop_path":["http:\/\/x.com\/b.jpg"],"episode_run_time":"50"},
         "episodes":{
           "2":[{"id":"201","episode_num":1,"title":"Dark - S02E01 - Começo","container_extension":"mkv",
                 "info":{"duration_secs":"3000","movie_image":"http:\/\/x.com\/e.jpg","plot":"Ep"},"season":2}],
           "1":[{"id":"102","episode_num":"2","title":"Mentiras","container_extension":"mp4","info":[]},
                {"id":101,"episode_num":1,"title":"","container_extension":"../x","info":null},
                {"id":"101","episode_num":1,"title":"duplicado"},
                {"title":"sem id"}],
           "0":[{"id":"900","episode_num":1,"title":"Making of"}]
         }}
        """#.data(using: .utf8)!
        let info = try JSONDecoder().decode(SeriesInfo.self, from: json)
        XCTAssertEqual(info.details.plot, "Sinopse")
        XCTAssertEqual(info.details.year, 2017)
        XCTAssertEqual(info.details.durationSeconds, 3000)
        XCTAssertEqual(info.seasons.map(\.number), [1, 2, 0]) // especiais por último
        XCTAssertEqual(info.seasons.map(\.name), ["Temporada 1", "Parte Final", "Especiais"])
        XCTAssertEqual(info.seasons[0].coverURL?.absoluteString, "http://x.com/s1.jpg")
        XCTAssertEqual(info.seasons[0].episodes.map(\.id), [101, 102])
        XCTAssertNil(info.seasons[0].episodes[0].containerExtension) // extensão inválida descartada
        XCTAssertEqual(info.seasons[0].episodes[0].title, "Episódio 1")
        XCTAssertEqual(info.seasons[1].episodes[0].title, "Começo") // prefixo "Série - S02E01 - " removido
        XCTAssertEqual(info.seasons[1].episodes[0].durationSeconds, 3000)
        XCTAssertEqual(info.seasons[1].episodes[0].code, "T2E1")
        XCTAssertEqual(info.playlist.map(\.id), [101, 102, 201, 900])
    }

    func testDecodesSeriesInfoWithEpisodeArrays() throws {
        let nested = #"{"info":[],"episodes":[[{"id":1,"episode_num":1}],[{"id":2,"episode_num":1}]]}"#.data(using: .utf8)!
        let a = try JSONDecoder().decode(SeriesInfo.self, from: nested)
        XCTAssertEqual(a.seasons.map(\.number), [1, 2])

        let flat = #"{"episodes":[{"id":5,"episode_num":2,"season":"3"},{"id":4,"episode_num":1,"season":3}]}"#.data(using: .utf8)!
        let b = try JSONDecoder().decode(SeriesInfo.self, from: flat)
        XCTAssertEqual(b.seasons.map(\.number), [3])
        XCTAssertEqual(b.playlist.map(\.id), [4, 5])

        let empty = try JSONDecoder().decode(SeriesInfo.self, from: Data("[]".utf8))
        XCTAssertTrue(empty.seasons.isEmpty)
        let nullEpisodes = try JSONDecoder().decode(SeriesInfo.self, from: Data(#"{"episodes":null}"#.utf8))
        XCTAssertTrue(nullEpisodes.seasons.isEmpty)
    }

    func testBuildsEpisodeStreamURLWithoutBreakingOnSlashInPassword() throws {
        let client = XtreamClient(credentials: .init(server: URL(string: "http://srv.com:8080")!, username: "u", password: "a/b"))
        let episode = Episode(id: 10, season: 1, number: 1, rawTitle: nil, containerExtension: "mkv",
                              plot: nil, durationSeconds: nil, imageURL: nil, rating: nil)
        XCTAssertEqual(client.streamURL(for: episode).absoluteString, "http://srv.com:8080/series/u/a%2Fb/10.mkv")
    }

    func testSeriesIndexFiltersLikeMovies() {
        let index = CatalogIndex(items: [
            Series(id: 1, name: "Élite", categoryID: "a", added: Date(timeIntervalSince1970: 10)),
            Series(id: 2, name: "Dark", categoryID: "b", added: Date(timeIntervalSince1970: 20)),
        ])
        XCTAssertEqual(index.filter(scope: .all, sort: .recent, query: "").map(\.id), [2, 1])
        XCTAssertEqual(index.filter(scope: .all, sort: .name, query: "elite").map(\.id), [1])
        XCTAssertEqual(index.counts, ["a": 1, "b": 1])
    }

    func testBrokenSeasonDoesNotDropTheOthers() throws {
        let ep = #"{"id":"1","episode_num":1}"#
        func seasons(_ episodes: String) throws -> [Int: [Int]] {
            let info = try JSONDecoder().decode(SeriesInfo.self, from: Data("{\"episodes\":\(episodes)}".utf8))
            return Dictionary(uniqueKeysWithValues: info.seasons.map { ($0.number, $0.episodes.map(\.id)) })
        }
        XCTAssertEqual(try seasons(#"{"1":[\#(ep)],"2":null}"#), [1: [1]])
        XCTAssertEqual(try seasons(#"{"1":[\#(ep)],"2":"x","3":{"0":{"id":3,"episode_num":1}}}"#), [1: [1], 3: [3]])
        XCTAssertEqual(try seasons(#"[null,[\#(ep)]]"#), [2: [1]])
        XCTAssertEqual(try seasons(#"[\#(ep),{"id":2,"season":"2"}]"#), [1: [1], 2: [2]])
    }
}
