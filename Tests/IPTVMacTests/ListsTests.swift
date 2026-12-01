import Foundation
import XCTest
@testable import IPTVMac

// MARK: - Dublês (sem rede, sem Keychain)

/// Keychain em memória. `failWrites`: simula Keychain recusando gravar.
final class MemorySecrets: SecretStorage, @unchecked Sendable {
    private let lock = NSLock()
    private var items: [String: Data] = [:]
    var failWrites = false

    func data(for account: String) -> Data? { lock.withLock { items[account] } }

    func set(_ data: Data, for account: String) throws {
        try lock.withLock {
            if failWrites { throw NSError(domain: "test", code: 1) }
            items[account] = data
        }
    }

    func remove(_ account: String) { lock.withLock { _ = items.removeValue(forKey: account) } }

    func put<T: Encodable>(_ value: T, for account: String) {
        lock.withLock { items[account] = try! JSONEncoder().encode(value) }
    }
}

/// Servidores falsos: resposta por usuário, com atraso opcional. Registra quantos testes rodaram juntos.
final class FakeProber: ListProbing, @unchecked Sendable {
    private let lock = NSLock()
    private var responses: [String: Result<AccountDetails, LoginError>] = [:]
    private var delays: [String: Duration] = [:]
    private var inFlight = 0
    private(set) var maxInFlight = 0
    private(set) var probed: [String] = []

    func set(_ user: String, _ result: Result<AccountDetails, LoginError>, delay: Duration = .zero) {
        lock.withLock { responses[user] = result; delays[user] = delay }
    }

    func probe(_ credentials: Credentials) async -> Result<AccountDetails, LoginError> {
        let (result, delay) = lock.withLock { () -> (Result<AccountDetails, LoginError>, Duration) in
            probed.append(credentials.username)
            inFlight += 1
            maxInFlight = max(maxInFlight, inFlight)
            return (responses[credentials.username] ?? .failure(.serverUnreachable), delays[credentials.username] ?? .zero)
        }
        if delay > .zero { try? await Task.sleep(for: delay) }
        lock.withLock { inFlight -= 1 }
        return result
    }
}

private let ok: Result<AccountDetails, LoginError> = .success(AccountDetails(status: "Active"))

private func creds(_ user: String, server: String = "http://a.example:8080") -> Credentials {
    Credentials(server: URL(string: server)!, username: user, password: "p-\(user)")
}

@MainActor
private func waitUntil(_ timeout: Duration = .seconds(3), _ condition: () -> Bool) async {
    let deadline = ContinuousClock.now + timeout
    while !condition(), ContinuousClock.now < deadline { try? await Task.sleep(for: .milliseconds(10)) }
}

// MARK: - Regras das listas (valor puro)

final class ListsSnapshotTests: XCTestCase {
    func testUpsertDedupesBySeverAndUserAndFirstBecomesSelected() {
        var s = ListsSnapshot()
        let a = s.upsert(creds("ana"), name: "Casa")
        let b = s.upsert(creds("bia"))
        XCTAssertEqual(s.selectedID, a)
        XCTAssertEqual(s.lists.map(\.name), ["Casa", "a.example:8080"]) // sem nome: o host, nunca a senha

        // Mesmo servidor (maiúsculas/barra final não importam) + usuário: atualiza a senha, não duplica.
        var updated = creds("ana", server: "http://A.example:8080/")
        updated.password = "nova"
        XCTAssertEqual(s.upsert(updated), a)
        XCTAssertEqual(s.lists.count, 2)
        XCTAssertEqual(s.list(a)?.credentials.password, "nova")
        XCTAssertEqual(s.list(a)?.name, "Casa") // sem nome novo, mantém
        XCTAssertEqual(s.list(b)?.id, CatalogCache.key(for: creds("bia"))) // mesmo hash do cache/histórico
    }

    func testRenameIgnoresEmptyAndCapsLength() {
        var s = ListsSnapshot()
        let id = s.upsert(creds("ana"), name: "Casa")
        s.rename(id, to: "   ")
        XCTAssertEqual(s.list(id)?.name, "Casa")
        s.rename(id, to: "  " + String(repeating: "x", count: 100))
        XCTAssertEqual(s.list(id)?.name.count, SavedList.maxNameLength)
    }

    func testRemoveMovesPreferredToFirstRemaining() {
        var s = ListsSnapshot()
        let a = s.upsert(creds("a")), b = s.upsert(creds("b")), c = s.upsert(creds("c"))
        s.select(c)
        s.remove(c)
        XCTAssertEqual(s.selectedID, a)
        s.remove(a)
        XCTAssertEqual(s.selectedID, b)
        s.remove(b)
        XCTAssertNil(s.selectedID)
        XCTAssertTrue(s.lists.isEmpty)
    }

    func testMoveMatchesSwiftUIOnMove() {
        var s = ListsSnapshot()
        for u in ["a", "b", "c", "d"] { s.upsert(creds(u)) }
        s.move(fromOffsets: [3], toOffset: 0)
        XCTAssertEqual(s.lists.map(\.credentials.username), ["d", "a", "b", "c"])
        s.move(fromOffsets: [0], toOffset: 4)
        XCTAssertEqual(s.lists.map(\.credentials.username), ["a", "b", "c", "d"])
        s.move(fromOffsets: [0, 2], toOffset: 2)
        XCTAssertEqual(s.lists.map(\.credentials.username), ["b", "a", "c", "d"])
        s.move(fromOffsets: [9], toOffset: 0) // fora da faixa: nada muda
        XCTAssertEqual(s.lists.map(\.credentials.username), ["b", "a", "c", "d"])
    }

    func testOrders() {
        var s = ListsSnapshot()
        let a = s.upsert(creds("a")), b = s.upsert(creds("b")), c = s.upsert(creds("c"))
        s.select(b)
        XCTAssertEqual(s.preferredFirst().map(\.id), [b, a, c])
        XCTAssertEqual(s.failoverCandidates(excluding: b).map(\.id), [a, c])
    }
}

// MARK: - Migração da conta única

final class ListsRepositoryTests: XCTestCase {
    func testMigratesLegacyAccountKeepingSameKey() {
        let secrets = MemorySecrets()
        let legacy = creds("ana")
        secrets.put(legacy, for: ListsRepository.legacyAccount)
        let repo = ListsRepository(storage: secrets)

        let snapshot = repo.load()
        XCTAssertEqual(snapshot.lists.map(\.credentials), [legacy])
        // Mesmo id = mesmo histórico/favoritos/cache de antes.
        XCTAssertEqual(snapshot.selectedID, CatalogCache.key(for: legacy))
        XCTAssertNil(secrets.data(for: ListsRepository.legacyAccount), "item antigo sai depois de gravar")
        XCTAssertEqual(repo.load(), snapshot, "segunda abertura lê as listas, sem migrar de novo")
    }

    func testFailedSaveKeepsLegacyAccount() {
        let secrets = MemorySecrets()
        secrets.put(creds("ana"), for: ListsRepository.legacyAccount)
        secrets.failWrites = true
        let snapshot = ListsRepository(storage: secrets).load()
        XCTAssertEqual(snapshot.lists.count, 1, "nesta sessão a conta funciona")
        XCTAssertNotNil(secrets.data(for: ListsRepository.legacyAccount), "nada se perde se o Keychain falhar")
    }

    func testLegacyLeftoverMergesWithoutDuplicating() throws {
        let secrets = MemorySecrets()
        var existing = ListsSnapshot()
        existing.upsert(creds("ana"), name: "Casa")
        existing.upsert(creds("bia"))
        secrets.put(existing, for: ListsRepository.listsAccount)
        var legacy = creds("ana")
        legacy.password = "mais-nova"
        secrets.put(legacy, for: ListsRepository.legacyAccount)

        let snapshot = ListsRepository(storage: secrets).load()
        XCTAssertEqual(snapshot.lists.count, 2)
        XCTAssertEqual(snapshot.lists.first?.name, "Casa")
        XCTAssertEqual(snapshot.lists.first?.credentials.password, "mais-nova")
        XCTAssertNil(secrets.data(for: ListsRepository.legacyAccount))
    }

    func testSavingEmptyRemovesItem() throws {
        let secrets = MemorySecrets()
        let repo = ListsRepository(storage: secrets)
        var s = ListsSnapshot()
        s.upsert(creds("ana"))
        try repo.save(s)
        XCTAssertNotNil(secrets.data(for: ListsRepository.listsAccount))
        try repo.save(ListsSnapshot())
        XCTAssertNil(secrets.data(for: ListsRepository.listsAccount))
    }
}

// MARK: - Failover

final class FailoverTests: XCTestCase {
    private func lists(_ users: [String]) -> [SavedList] { users.map { SavedList(credentials: creds($0)) } }

    func testFirstInPriorityWinsEvenIfALaterOneAnswersFirst() async {
        let prober = FakeProber()
        prober.set("a", .failure(.timeout), delay: .milliseconds(50))
        prober.set("b", ok, delay: .milliseconds(120))
        prober.set("c", ok) // responde antes, mas tem prioridade menor
        let found = await Failover.firstAvailable(lists(["a", "b", "c"]), prober: prober)
        XCTAssertEqual(found?.list.credentials.username, "b")
    }

    func testNoneAvailable() async {
        let prober = FakeProber()
        prober.set("a", .failure(.invalidLogin))
        prober.set("b", .failure(.accountExpired(nil)))
        prober.set("c", .failure(.serverError(503)))
        let found = await Failover.firstAvailable(lists(["a", "b", "c"]), prober: prober)
        XCTAssertNil(found)
        XCTAssertEqual(Set(prober.probed), ["a", "b", "c"])
    }

    func testLimitedConcurrency() async {
        let prober = FakeProber()
        for u in ["a", "b", "c", "d", "e"] { prober.set(u, .failure(.timeout), delay: .milliseconds(30)) }
        _ = await Failover.firstAvailable(lists(["a", "b", "c", "d", "e"]), prober: prober, maxConcurrent: 2)
        XCTAssertLessThanOrEqual(prober.maxInFlight, 2)
        XCTAssertEqual(prober.probed.count, 5)
    }

    func testWhichErrorsFailOver() {
        XCTAssertTrue(Failover.shouldFailOver(.timeout))
        XCTAssertTrue(Failover.shouldFailOver(.serverError(502)))
        XCTAssertTrue(Failover.shouldFailOver(.invalidLogin))
        XCTAssertTrue(Failover.shouldFailOver(.accountExpired(nil)))
        XCTAssertTrue(Failover.shouldFailOver(.accountInactive("Banned")))
        XCTAssertTrue(Failover.shouldFailOver(.hostNotFound))
        XCTAssertFalse(Failover.shouldFailOver(.offline), "sem internet nenhuma lista responde: fica com o cache")
    }
}

@MainActor
final class SessionFailoverTests: XCTestCase {
    private func makeSession(_ users: [String], selected: String? = nil, prober: FakeProber)
        -> (SessionStore, MemorySecrets) {
        let secrets = MemorySecrets()
        var s = ListsSnapshot()
        for u in users { s.upsert(creds(u), name: u.uppercased()) }
        if let selected { s.select(CatalogCache.key(for: creds(selected))) }
        secrets.put(s, for: ListsRepository.listsAccount)
        let session = SessionStore(repository: ListsRepository(storage: secrets), prober: prober,
                                   verify: { _ in AccountDetails(status: "Active") })
        session.isFailoverEnabled = { true }
        return (session, secrets)
    }

    private func key(_ u: String) -> String { CatalogCache.key(for: creds(u)) }

    func testStartupFailsOverToNextInPriorityAndOffersReturn() async {
        let prober = FakeProber()
        prober.set("a", .failure(.serverError(500)))
        prober.set("b", .failure(.timeout))
        prober.set("c", ok)
        let (session, _) = makeSession(["a", "b", "c"], prober: prober)
        session.recheckInterval = .milliseconds(50)
        session.restore()
        await waitUntil { session.failoverNotice != nil }

        XCTAssertEqual(session.phase, .loggedIn)
        XCTAssertEqual(session.activeListID, key("c"))
        XCTAssertEqual(session.client?.credentials, creds("c"))
        XCTAssertEqual(session.snapshot.selectedID, key("a"), "a preferida não muda com o failover")
        XCTAssertEqual(session.failoverNotice?.unavailableID, key("a"))
        XCTAssertEqual(session.failoverNotice?.preferredIsBack, false)

        // A preferida volta: só avisa, não troca sozinho.
        prober.set("a", ok)
        await waitUntil { session.failoverNotice?.preferredIsBack == true }
        XCTAssertEqual(session.failoverNotice?.preferredIsBack, true)
        XCTAssertEqual(session.activeListID, key("c"))

        session.returnToPreferred()
        XCTAssertEqual(session.activeListID, key("a"))
        XCTAssertNil(session.failoverNotice)
    }

    func testOfflineDoesNotFailOver() async {
        let prober = FakeProber()
        prober.set("a", .failure(.offline))
        prober.set("b", ok)
        let (session, _) = makeSession(["a", "b"], prober: prober)
        session.restore()
        await waitUntil { session.accountError != nil }
        try? await Task.sleep(for: .milliseconds(100))
        XCTAssertEqual(session.activeListID, key("a"))
        XCTAssertNil(session.failoverNotice)
        XCTAssertFalse(session.allListsDown)
    }

    func testDisabledPreferenceKeepsList() async {
        let prober = FakeProber()
        prober.set("a", .failure(.invalidLogin))
        prober.set("b", ok)
        let (session, _) = makeSession(["a", "b"], prober: prober)
        session.isFailoverEnabled = { false }
        session.restore()
        await waitUntil { session.accountError != nil }
        try? await Task.sleep(for: .milliseconds(100))
        XCTAssertEqual(session.activeListID, key("a"))
        XCTAssertNil(session.failoverNotice)
    }

    func testAllDownThenRetry() async {
        let prober = FakeProber()
        prober.set("a", .failure(.serverError(503)))
        prober.set("b", .failure(.accountExpired(nil)))
        let (session, _) = makeSession(["a", "b"], prober: prober)
        session.restore()
        await waitUntil { session.allListsDown }
        XCTAssertTrue(session.allListsDown)
        XCTAssertEqual(session.activeListID, key("a"), "continua na preferida (com o cache)")

        prober.set("b", ok)
        session.retryAllLists()
        await waitUntil { !session.allListsDown }
        XCTAssertEqual(session.activeListID, key("b"))
        XCTAssertEqual(session.failoverNotice?.preferredID, key("a"))
    }

    func testCatalogFailureDuringPlaybackWaitsForPlayerToClose() async {
        let prober = FakeProber()
        prober.set("a", ok)
        prober.set("b", ok)
        let (session, _) = makeSession(["a", "b"], prober: prober)
        session.restore()
        await waitUntil { session.account != nil }

        session.isPlaybackActive = true
        prober.set("a", .failure(.timeout))
        session.checkActiveList(force: true)
        await waitUntil { session.accountError != nil }
        try? await Task.sleep(for: .milliseconds(100))
        XCTAssertEqual(session.activeListID, key("a"), "nunca troca no meio do vídeo")

        session.isPlaybackActive = false
        await waitUntil { session.activeListID == key("b") }
        XCTAssertEqual(session.activeListID, key("b"))
    }

    func testRemoveActiveSwitchesAndLastLogsOut() async {
        let prober = FakeProber()
        prober.set("a", ok)
        prober.set("b", ok)
        let (session, secrets) = makeSession(["a", "b"], prober: prober)
        session.restore()
        await waitUntil { session.phase == .loggedIn }

        session.removeList(key("a"), deleteData: false)
        XCTAssertEqual(session.activeListID, key("b"))
        XCTAssertEqual(session.snapshot.selectedID, key("b"))
        session.removeList(key("b"), deleteData: false)
        XCTAssertEqual(session.phase, .loggedOut)
        XCTAssertNil(session.client)
        await session.waitForPendingSaves()
        XCTAssertNil(secrets.data(for: ListsRepository.listsAccount))
    }

    func testRenameReorderPersist() async {
        let prober = FakeProber()
        prober.set("a", ok)
        let (session, secrets) = makeSession(["a", "b"], prober: prober)
        session.restore()
        await waitUntil { session.phase == .loggedIn }
        session.renameList(key("b"), to: "Reserva")
        session.moveLists(fromOffsets: [1], toOffset: 0)
        await session.waitForPendingSaves()
        let stored = ListsRepository(storage: secrets).load()
        XCTAssertEqual(stored.lists.map(\.name), ["Reserva", "A"])
        XCTAssertEqual(stored.selectedID, key("a"))
    }

    func testAddListUpdatesExistingAndLoginActivates() async throws {
        let prober = FakeProber()
        let secrets = MemorySecrets()
        let session = SessionStore(repository: ListsRepository(storage: secrets), prober: prober,
                                   verify: { _ in AccountDetails(status: "Active") })
        session.restore()
        await waitUntil { session.phase == .loggedOut }
        try await session.login(creds("ana"))
        XCTAssertEqual(session.phase, .loggedIn)
        XCTAssertEqual(session.activeListID, key("ana"))

        try await session.addList(creds("bia"), name: "Bia")
        XCTAssertEqual(session.activeListID, key("ana"), "adicionar não troca a lista em uso")
        XCTAssertEqual(session.lists.map(\.name), ["a.example:8080", "Bia"])

        var newPassword = creds("ana")
        newPassword.password = "trocada"
        try await session.addList(newPassword, name: nil)
        XCTAssertEqual(session.lists.count, 2)
        XCTAssertEqual(session.client?.credentials.password, "trocada")
    }
}

// MARK: - Mesmo título em outra lista

final class TitleMatcherTests: XCTestCase {
    private func same(_ a: String, _ b: String) -> Bool { TitleMatcher.matches(TitleMatcher.key(a), TitleMatcher.key(b)) }

    func testIgnoresAccentsYearQualityAndPrefixes() {
        XCTAssertTrue(same("Ação Épica (2019)", "acao epica"))
        XCTAssertTrue(same("BR | Duna [4K] (2021)", "Duna - 2021"))
        XCTAssertTrue(same("Duna 2021", "Duna (2021)"))
        XCTAssertTrue(same("O Poderoso Chefão FHD Dublado", "O PODEROSO CHEFÃO"))
        XCTAssertTrue(same("PT: Matrix", "Matrix 1080p"))
        XCTAssertTrue(same("Homem-Aranha: Sem Volta Para Casa", "Homem Aranha Sem Volta para Casa"))
    }

    func testDifferentYearsOrTitlesDoNotMatch() {
        XCTAssertFalse(same("Duna (1984)", "Duna (2021)"), "remake não é o mesmo filme")
        XCTAssertFalse(same("Blade Runner 2049", "Blade Runner (1982)"))
        XCTAssertFalse(same("Matrix", "Matrix Reloaded"))
        XCTAssertFalse(same("", "Sem título"))
    }

    func testTitleThatIsAYearSurvives() {
        XCTAssertEqual(TitleMatcher.key("1917").title, "1917")
        XCTAssertTrue(same("1917 (2019)", "1917"))
    }
}

final class AlternativeFinderTests: XCTestCase {
    /// Provedor falso: catálogos e episódios por usuário; conta downloads.
    final class FakeSource: CatalogSource, @unchecked Sendable {
        private let lock = NSLock()
        var movies: [String: [Movie]] = [:]
        var series: [String: [Series]] = [:]
        var infos: [Int: SeriesInfo] = [:]
        private(set) var downloads: [String] = []

        func catalog<Item: CatalogItem>(_ type: Item.Type, client: XtreamClient) async throws
            -> (categories: [VODCategory], items: [Item]) {
            let user = client.credentials.username
            lock.withLock { downloads.append(user) }
            let items: [Item] = (Item.self == Movie.self ? movies[user] as? [Item] : series[user] as? [Item]) ?? []
            return ([], items)
        }

        func seriesInfo(id: Int, client: XtreamClient) async throws -> SeriesInfo {
            guard let info = infos[id] else { throw XtreamError.badStatus }
            return info
        }
    }

    private var dir: URL!

    override func setUp() {
        dir = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    }

    override func tearDown() {
        try? FileManager.default.removeItem(at: dir)
    }

    private func list(_ u: String) -> SavedList { SavedList(credentials: creds(u)) }

    func testUsesCacheFirstThenDownloadsWithLimit() async throws {
        let source = FakeSource()
        // "b" já tem cache em disco; "c" e "d" não (só uma pode ser baixada).
        try CatalogCache.save(CatalogSnapshot(savedAt: .now, categories: [], items: [Movie(id: 7, name: "Outro")]),
                              to: CatalogCache.fileURL(for: creds("b"), kind: .movies, in: dir))
        source.movies["c"] = [Movie(id: 1, name: "Nada a ver")]
        source.movies["d"] = [Movie(id: 42, name: "BR | Duna (2021) 4K")]
        var finder = AlternativeFinder(source: source, cacheDirectory: dir)
        finder.maxDownloads = 1

        let none = await finder.find(.movie(title: "Duna"), in: [list("b"), list("c"), list("d")])
        XCTAssertNil(none, "d ficou fora do limite de downloads")
        XCTAssertEqual(source.downloads, ["c"])
        XCTAssertNotNil(CatalogCache.load(from: CatalogCache.fileURL(for: creds("c"), kind: .movies, in: dir), as: Movie.self),
                        "o catálogo baixado vira cache")

        finder.maxDownloads = 2
        let hit = await finder.find(.movie(title: "Duna (2021)"), in: [list("b"), list("c"), list("d")])
        XCTAssertEqual(hit?.list.credentials.username, "d")
        if case .movie(let movie)? = hit?.media { XCTAssertEqual(movie.id, 42) } else { XCTFail("esperava filme") }
        XCTAssertEqual(hit?.streamURL.pathComponents.suffix(4), ["movie", "d", "p-d", "42.mp4"])
    }

    func testEpisodeMatchesSeasonAndNumber() async throws {
        let source = FakeSource()
        source.series["b"] = [Series(id: 5, name: "Dark (2017)")]
        let json = #"{"episodes":{"1":[{"id":"501","episode_num":"3","season":"1","container_extension":"mkv"}],"2":[{"id":"601","episode_num":"3","season":"2"}]}}"#
        source.infos[5] = try JSONDecoder().decode(SeriesInfo.self, from: Data(json.utf8))
        let finder = AlternativeFinder(source: source, cacheDirectory: dir)

        let hit = await finder.find(.episode(seriesTitle: "Dark", season: 2, episode: 3), in: [list("b")])
        if case .episode(let episode, let show)? = hit?.media {
            XCTAssertEqual(episode.id, 601)
            XCTAssertEqual(show.id, 5)
        } else {
            XCTFail("esperava episódio")
        }
        let missing = await finder.find(.episode(seriesTitle: "Dark", season: 3, episode: 1), in: [list("b")])
        XCTAssertNil(missing)
    }
}
