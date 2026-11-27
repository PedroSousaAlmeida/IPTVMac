import Foundation
import XCTest
@testable import IPTVMac

final class LiveDecodingTests: XCTestCase {
    func testDecodesLiveStreamsWithInconsistentTypes() throws {
        let json = #"""
        [{"num":1,"name":" Globo HD ","stream_type":"live","stream_id":"501","stream_icon":"http:\/\/x.com\/g.png",
          "epg_channel_id":"globo.br","added":"1700000000","category_id":"7","tv_archive":1,"tv_archive_duration":"3"},
         {"num":"2","name":"Canal 2","stream_id":502,"stream_icon":"file:\/\/\/etc\/passwd","epg_channel_id":null,
          "category_id":7,"tv_archive":"0","tv_archive_duration":0},
         {"num":"","name":null,"stream_id":503.0,"stream_icon":"","epg_channel_id":"","tv_archive":true,"added":0},
         {"num":3,"name":"sem id"},
         "lixo"]
        """#.data(using: .utf8)!
        let list = try JSONDecoder().decode(LossyArray<LiveChannel>.self, from: json).elements
        XCTAssertEqual(list.map(\.id), [501, 502, 503])
        XCTAssertEqual(list[0].num, 1)
        XCTAssertEqual(list[0].name, "Globo HD")
        XCTAssertEqual(list[0].iconURL?.absoluteString, "http://x.com/g.png")
        XCTAssertEqual(list[0].epgChannelID, "globo.br")
        XCTAssertEqual(list[0].categoryID, "7")
        XCTAssertTrue(list[0].hasArchive)
        XCTAssertEqual(list[0].archiveDays, 3)
        XCTAssertEqual(list[0].added, Date(timeIntervalSince1970: 1_700_000_000))
        XCTAssertEqual(list[1].num, 2)
        XCTAssertNil(list[1].iconURL) // só http(s)
        XCTAssertNil(list[1].epgChannelID)
        XCTAssertEqual(list[1].categoryID, "7")
        XCTAssertFalse(list[1].hasArchive)
        XCTAssertNil(list[1].archiveDays)
        XCTAssertNil(list[2].num)
        XCTAssertEqual(list[2].name, "Canal sem nome")
        XCTAssertNil(list[2].epgChannelID)
        XCTAssertTrue(list[2].hasArchive)
        XCTAssertNil(list[2].added)
    }

    func testChannelRoundTripsThroughCacheEncoding() throws {
        let original = LiveChannel(id: 9, num: 42, name: "Notícias", iconURL: URL(string: "https://x.com/n.png"),
                                   epgChannelID: "news", categoryID: "3", hasArchive: true, archiveDays: 7,
                                   added: Date(timeIntervalSince1970: 1_700_000_123))
        let data = try JSONEncoder().encode([original])
        XCTAssertEqual(try JSONDecoder().decode([LiveChannel].self, from: data), [original])
    }

    func testLiveStreamURLUsesComponents() {
        let client = XtreamClient(credentials: Credentials(server: URL(string: "http://srv.com:8080")!,
                                                           username: "u", password: "p/a ss"))
        let ch = LiveChannel(id: 77, name: "X")
        XCTAssertEqual(client.liveStreamURL(for: ch).absoluteString, "http://srv.com:8080/live/u/p%2Fa%20ss/77.ts")
        XCTAssertEqual(client.liveStreamURL(for: ch, format: .m3u8).lastPathComponent, "77.m3u8")
    }

    // MARK: EPG

    func testEPGTextDecodesBase64AndKeepsPlainText() {
        XCTAssertEqual(EPGText.decode(Data("Jornal Nacional".utf8).base64EncodedString()), "Jornal Nacional")
        XCTAssertEqual(EPGText.decode(Data("Futebol: Brasil × Argentina".utf8).base64EncodedString()),
                       "Futebol: Brasil × Argentina")
        // Base64 sem padding.
        XCTAssertEqual(EPGText.decode("Tm90w61jaWFz"), "Notícias")
        XCTAssertEqual(EPGText.decode("Tm90w61jaWE"), "Notícia")
        // Texto puro continua texto puro.
        XCTAssertEqual(EPGText.decode("Jornal da Noite"), "Jornal da Noite")
        XCTAssertEqual(EPGText.decode("News"), "News")
        XCTAssertEqual(EPGText.decode("Futebol"), "Futebol")
        XCTAssertEqual(EPGText.decode("  "), "")
    }

    func testDecodesShortEPG() throws {
        func b64(_ s: String) -> String { Data(s.utf8).base64EncodedString() }
        let json = """
        {"epg_listings":[
          {"id":"2","title":"\(b64("Novela"))","description":"\(b64("Capítulo 10"))",
           "start":"2023-11-14 23:00:00","end":"2023-11-15 00:00:00",
           "start_timestamp":"1700002800","stop_timestamp":"1700006400","now_playing":0},
          {"id":"1","title":"\(b64("Jornal"))","description":"",
           "start_timestamp":1699999200,"stop_timestamp":1700002800,"now_playing":1},
          {"id":"3","title":"Texto puro","start":"2023-11-15 00:00:00","end":"2023-11-15 01:00:00"},
          {"id":"4","title":"invertido","start_timestamp":"1700010000","stop_timestamp":"1700009000"},
          {"id":"5","title":"sem datas"}
        ]}
        """.data(using: .utf8)!
        let programs = try JSONDecoder().decode(ShortEPGResponse.self, from: json).programs
        XCTAssertEqual(programs.map(\.title), ["Jornal", "Novela", "Texto puro"])
        XCTAssertNil(programs[0].description)
        XCTAssertEqual(programs[1].description, "Capítulo 10")
        XCTAssertEqual(programs[2].start, Date(timeIntervalSince1970: 1_700_006_400)) // texto em UTC

        let nn = NowNext(programs: programs, at: Date(timeIntervalSince1970: 1_700_001_000))
        XCTAssertEqual(nn.now?.title, "Jornal")
        XCTAssertEqual(nn.next?.title, "Novela")
        XCTAssertEqual(nn.now?.progress(at: Date(timeIntervalSince1970: 1_700_001_000)) ?? 0, 0.5, accuracy: 0.001)
        let later = NowNext(programs: programs, at: Date(timeIntervalSince1970: 1_700_005_000))
        XCTAssertEqual(later.now?.title, "Novela")
        XCTAssertEqual(later.next?.title, "Texto puro")
        XCTAssertTrue(NowNext(programs: programs, at: Date(timeIntervalSince1970: 1_800_000_000)).isEmpty)
    }

    func testShortEPGToleratesOddShapes() throws {
        for raw in [#"{"epg_listings":[]}"#, #"{"epg_listings":null}"#, #"{}"#, #"[]"#, #"{"epg_listings":{}}"#] {
            let programs = try JSONDecoder().decode(ShortEPGResponse.self, from: Data(raw.utf8)).programs
            XCTAssertTrue(programs.isEmpty, raw)
        }
    }

    // MARK: Índice

    func testLiveIndexOrdersByNumberAndFilters() {
        let items = [
            LiveChannel(id: 1, num: 10, name: "Esporte", categoryID: "a"),
            LiveChannel(id: 2, num: 2, name: "Notícias", categoryID: "b"),
            LiveChannel(id: 3, num: nil, name: "Ação", categoryID: "a"),
            LiveChannel(id: 4, num: 2, name: "Cultura", categoryID: "a"),
            LiveChannel(id: 1, num: 99, name: "duplicado"),
        ]
        let index = LiveIndex(items: items)
        XCTAssertEqual(index.totalCount, 4)
        XCTAssertEqual(index.counts, ["a": 3, "b": 1])
        XCTAssertEqual(index.channels(in: .all, sort: .number, favorites: []).map(\.id), [4, 2, 1, 3])
        XCTAssertEqual(index.channels(in: .all, sort: .name, favorites: []).map(\.id), [3, 4, 1, 2])
        XCTAssertEqual(index.channels(in: .category("a"), sort: .number, favorites: []).map(\.id), [4, 1, 3])
        XCTAssertEqual(index.channels(in: .favorites, sort: .number, favorites: [1, 3, 999]).map(\.id), [1, 3])
        XCTAssertEqual(index.favoritesCount([1, 3, 999]), 2)
        XCTAssertEqual(index.channel(number: 2)?.id, 4) // número repetido: vale o primeiro por nome
        XCTAssertEqual(index.filter(scope: .all, sort: .number, query: "noticias", favorites: []).map(\.id), [2])
        XCTAssertEqual(index.filter(scope: .all, sort: .number, query: "10", favorites: []).map(\.id), [1])
        XCTAssertEqual(index.filter(scope: .category("b"), sort: .number, query: "esporte", favorites: []).map(\.id), [])
    }

    func testNowNextWithOverlappingSchedule() {
        func t(_ minutes: Double) -> Date { Date(timeIntervalSince1970: 1_700_000_000 + minutes * 60) }
        let a = EPGProgram(id: "a", title: "A", description: nil, start: t(0), end: t(60))
        let b = EPGProgram(id: "b", title: "B", description: nil, start: t(55), end: t(120)) // começa 5 min antes
        let c = EPGProgram(id: "c", title: "C", description: nil, start: t(120), end: t(180))
        let early = NowNext(programs: [c, b, a], at: t(30))
        XCTAssertEqual(early.now?.id, "a")
        XCTAssertEqual(early.next?.id, "b") // antes pulava o B
        let overlap = NowNext(programs: [a, b, c], at: t(57))
        XCTAssertEqual(overlap.now?.id, "b")
        XCTAssertEqual(overlap.next?.id, "c")
    }

    func testEPGTextKeepsShortCodesAndDecodesMIME() {
        XCTAssertEqual(EPGText.decode("S1E1"), "S1E1") // virava "KQ5"
        XCTAssertEqual(EPGText.decode("T1E1"), "T1E1")
        let long = String(repeating: "Programa de variedades com convidados. ", count: 4)
        let mime = Data(long.utf8).base64EncodedString(options: [.lineLength64Characters, .endLineWithCarriageReturn, .endLineWithLineFeed])
        XCTAssertTrue(mime.contains("\r\n"))
        XCTAssertEqual(EPGText.decode(mime), long.trimmingCharacters(in: .whitespaces))
    }

    func testFavoritesMergeKeepsStoredAndPendingChanges() {
        let merged = LiveCatalog.mergeFavorites(stored: [1, 2, 3], pending: [2: false, 9: true])
        XCTAssertEqual(merged, [1, 3, 9])
    }
}
