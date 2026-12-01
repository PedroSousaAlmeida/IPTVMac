import Foundation
import Observation

/// O que está selecionado na sidebar de TV ao vivo.
enum LiveScope: Hashable, Sendable {
    case all
    case favorites
    case category(String)
}

enum LiveSort: String, CaseIterable, Identifiable, Sendable {
    /// Número do provedor (`num`); canais sem número vão para o fim, por nome.
    case number
    case name

    var id: String { rawValue }

    var title: String {
        switch self {
        case .number: "Número"
        case .name: "Nome"
        }
    }
}

/// Índice imutável dos canais, montado uma vez fora da main thread.
///
/// As duas ordens (número e nome) e a lista de cada categoria ficam pré-calculadas como índices
/// no array base: filtrar/zapear é só percorrer índices, sem ordenar de novo.
struct LiveIndex: Sendable {
    let items: [LiveChannel]
    let counts: [String: Int]
    private let positionByID: [Int: Int]
    private let positionByNumber: [Int: Int]
    private let byNumber: [Int]
    private let byName: [Int]
    private let byCategoryNumber: [String: [Int]]
    private let byCategoryName: [String: [Int]]

    init(items input: [LiveChannel]) {
        // Alguns servidores repetem o mesmo stream_id; ForEach exige ids únicos.
        var seen = Set<Int>()
        seen.reserveCapacity(input.count)
        let channels = input.filter { seen.insert($0.id).inserted }
        items = channels
        positionByID = Dictionary(uniqueKeysWithValues: channels.enumerated().map { ($1.id, $0) })

        var counts: [String: Int] = [:]
        for ch in channels { if let cat = ch.categoryID { counts[cat, default: 0] += 1 } }
        self.counts = counts

        let all = Array(channels.indices)
        let byName = all.sorted { a, b in
            let na = channels[a].searchKey, nb = channels[b].searchKey
            return na != nb ? na < nb : channels[a].id < channels[b].id
        }
        let nameRank = Dictionary(uniqueKeysWithValues: byName.enumerated().map { ($1, $0) })
        let byNumber = all.sorted { a, b in
            switch (channels[a].num, channels[b].num) {
            case let (x?, y?) where x != y: return x < y
            case (_?, nil): return true
            case (nil, _?): return false
            default: return nameRank[a]! < nameRank[b]!
            }
        }
        self.byName = byName
        self.byNumber = byNumber

        // Número repetido entre canais: vale o primeiro na ordem por número (o de nome menor).
        var byNum: [Int: Int] = [:]
        for i in byNumber { if let n = channels[i].num, byNum[n] == nil { byNum[n] = i } }
        positionByNumber = byNum

        func grouped(_ order: [Int]) -> [String: [Int]] {
            var result: [String: [Int]] = [:]
            for i in order { if let cat = channels[i].categoryID { result[cat, default: []].append(i) } }
            return result
        }
        byCategoryNumber = grouped(byNumber)
        byCategoryName = grouped(byName)
    }

    var totalCount: Int { items.count }

    func channel(id: Int) -> LiveChannel? { positionByID[id].map { items[$0] } }

    func channel(number: Int) -> LiveChannel? { positionByNumber[number].map { items[$0] } }

    func favoritesCount(_ favorites: Set<Int>) -> Int {
        favorites.reduce(0) { $0 + (positionByID[$1] == nil ? 0 : 1) }
    }

    /// Canais do escopo na ordem pedida, sem busca (zapping ↑/↓ e painel do player).
    func channels(in scope: LiveScope, sort: LiveSort, favorites: Set<Int>) -> [LiveChannel] {
        order(scope: scope, sort: sort).compactMap { i in
            if case .favorites = scope, !favorites.contains(items[i].id) { return nil }
            return items[i]
        }
    }

    func filter(scope: LiveScope, sort: LiveSort, query: String, favorites: Set<Int>) -> [LiveChannel] {
        let tokens = Movie.normalize(query).split(whereSeparator: \.isWhitespace).map(String.init)
        // Busca por número: "101" também acha o canal 101 (além de nomes que contêm "101").
        let numberQuery = tokens.count == 1 ? Int(tokens[0]) : nil
        var result: [LiveChannel] = []
        for i in order(scope: scope, sort: sort) {
            let ch = items[i]
            if case .favorites = scope, !favorites.contains(ch.id) { continue }
            if !tokens.isEmpty {
                let byNumber = numberQuery != nil && ch.num == numberQuery
                if !byNumber, !tokens.allSatisfy({ ch.searchKey.contains($0) }) { continue }
            }
            result.append(ch)
        }
        return result
    }

    private func order(scope: LiveScope, sort: LiveSort) -> [Int] {
        switch scope {
        case .all, .favorites:
            return sort == .number ? byNumber : byName
        case .category(let id):
            return (sort == .number ? byCategoryNumber[id] : byCategoryName[id]) ?? []
        }
    }
}

/// Estado da tela de TV ao vivo. Mesmo fluxo do `MediaCatalog`: mostra o cache em disco na hora,
/// baixa `get_live_categories` + `get_live_streams` em background, troca o índice e regrava o cache.
/// Favoritos e último canal ficam no SQLite da conta (`WatchHistory`), não no cache do catálogo:
/// limpar o cache ou atualizar a lista não apaga o que a pessoa escolheu.
@MainActor
@Observable
final class LiveCatalog {
    private(set) var categories: [VODCategory] = []
    private(set) var visible: [LiveChannel] = []
    private(set) var counts: [String: Int] = [:]
    private(set) var totalCount = 0
    /// Favoritos que existem no catálogo atual.
    private(set) var favoritesCount = 0
    private(set) var hasData = false
    private(set) var isFiltering = false
    private(set) var isRefreshing = false
    private(set) var lastUpdated: Date?
    private(set) var refreshError: String?

    var scope: LiveScope = .all {
        didSet { if scope != oldValue { applyFilter(debounced: false) } }
    }
    var sort: LiveSort {
        didSet {
            guard sort != oldValue else { return }
            UserDefaults.standard.set(sort.rawValue, forKey: CatalogKind.live.sortDefaultsKey)
            applyFilter(debounced: false)
        }
    }
    /// Texto da busca. Filtra com debounce de 250ms (limpar a busca aplica na hora).
    var query = "" {
        didSet { if query != oldValue { applyFilter(debounced: !query.isEmpty) } }
    }

    /// Último canal tocado (o player grava ao tocar). Persistido por conta.
    var lastChannelID: Int? {
        get { lastChannel }
        set {
            guard newValue != lastChannel else { return }
            lastChannel = newValue
            let history = history
            enqueue { await history.setLastPlayed(kind: Self.storeKind, id: newValue) }
        }
    }

    private var favorites: Set<Int> = []
    private var lastChannel: Int?

    @ObservationIgnored private let client: XtreamClient
    @ObservationIgnored private let history: WatchHistory
    @ObservationIgnored private let cacheURL: URL
    @ObservationIgnored private var index: LiveIndex?
    @ObservationIgnored private var filterTask: Task<Void, Never>?
    @ObservationIgnored private var lastWrite: Task<Void, Never>?
    @ObservationIgnored private var started = false
    /// Favoritos mudados antes de a leitura do banco terminar (id → favorito?): aplicados por
    /// cima do que vier do banco, para nem a leitura apagar o toque nem o toque apagar o banco.
    @ObservationIgnored private var pendingFavoriteChanges: [Int: Bool] = [:]
    @ObservationIgnored private var favoritesLoaded = false
    @ObservationIgnored private(set) var isClosed = false
    /// Atualização falhou (o `SessionStore` confere se a lista caiu e faz o failover).
    @ObservationIgnored var onRefreshFailure: (@MainActor () -> Void)?

    static var debounce: Duration { .milliseconds(250) }
    /// Chave das tabelas `favorites`/`last_played` no SQLite.
    nonisolated static let storeKind = "live"

    init(client: XtreamClient, history: WatchHistory, cacheDirectory: URL? = nil) {
        self.client = client
        self.history = history
        cacheURL = CatalogCache.fileURL(for: client.credentials, kind: .live, in: cacheDirectory)
        sort = UserDefaults.standard.string(forKey: CatalogKind.live.sortDefaultsKey).flatMap(LiveSort.init) ?? .number
    }

    var wasStarted: Bool { started }

    func title(for scope: LiveScope) -> String {
        switch scope {
        case .all: CatalogKind.live.allTitle
        case .favorites: "Favoritos"
        case .category(let id): categories.first { $0.id == id }?.name ?? LibrarySection.live.title
        }
    }

    func channel(id: Int) -> LiveChannel? { index?.channel(id: id) }

    /// Número digitado no player: procura no catálogo inteiro.
    func channel(number: Int) -> LiveChannel? { index?.channel(number: number) }

    /// Canais do escopo na ordem atual, sem a busca. Barato (índices pré-calculados).
    func channels(in scope: LiveScope) -> [LiveChannel] {
        index?.channels(in: scope, sort: sort, favorites: favorites) ?? []
    }

    // MARK: Favoritos

    func isFavorite(_ id: Int) -> Bool { favorites.contains(id) }

    func toggleFavorite(_ id: Int) {
        let nowFavorite = !favorites.contains(id)
        if nowFavorite { favorites.insert(id) } else { favorites.remove(id) }
        if !favoritesLoaded { pendingFavoriteChanges[id] = nowFavorite }
        favoritesCount = index?.favoritesCount(favorites) ?? favorites.count
        let history = history
        enqueue { await history.setFavorite(kind: Self.storeKind, id: id, nowFavorite) }
        if scope == .favorites { applyFilter(debounced: false) }
    }

    /// Favoritos do banco + o que a pessoa mudou enquanto a leitura não voltava.
    nonisolated static func mergeFavorites(stored: Set<Int>, pending: [Int: Bool]) -> Set<Int> {
        var result = stored
        for (id, isFavorite) in pending {
            if isFavorite { result.insert(id) } else { result.remove(id) }
        }
        return result
    }

    // MARK: Carga

    /// Chamar uma vez quando a seção aparece. Lê favoritos + cache e atualiza em background.
    func start() async {
        guard !started else { return }
        started = true
        let history = history
        async let storedFavorites = history.favoriteIDs(kind: Self.storeKind)
        async let storedLast = history.lastPlayed(kind: Self.storeKind)
        let (favs, last) = await (storedFavorites, storedLast)
        favorites = Self.mergeFavorites(stored: favs, pending: pendingFavoriteChanges)
        favoritesLoaded = true
        pendingFavoriteChanges = [:]
        favoritesCount = index?.favoritesCount(favorites) ?? favorites.count
        if scope == .favorites { applyFilter(debounced: false) }
        if lastChannel == nil { lastChannel = last }

        let url = cacheURL
        if let cached = await Task.detached(priority: .userInitiated, operation: {
            CatalogCache.load(from: url, as: LiveChannel.self)
        }).value {
            await apply(cached)
        }
        await refresh()
    }

    /// Conta encerrada: nada mais é aplicado nem gravado em disco.
    func close() {
        isClosed = true
        filterTask?.cancel()
    }

    func refresh() async {
        guard !isRefreshing, !isClosed else { return }
        isRefreshing = true
        defer { isRefreshing = false }
        do {
            let (categories, items) = try await LiveChannel.fetchCatalog(using: client)
            guard !isClosed, !Task.isCancelled else { return }
            let snapshot = CatalogSnapshot(savedAt: .now, categories: categories, items: items)
            await apply(snapshot)
            guard !isClosed else { return }
            refreshError = nil
            let url = cacheURL
            Task.detached(priority: .utility) { try? CatalogCache.save(snapshot, to: url) }
        } catch is CancellationError {
            return
        } catch let error as URLError where error.code == .cancelled {
            return
        } catch {
            refreshError = catalogErrorMessage(error, generic: CatalogKind.live.genericError)
            onRefreshFailure?()
        }
    }

    private func apply(_ snapshot: CatalogSnapshot<LiveChannel>) async {
        let index = await Task.detached(priority: .userInitiated) { LiveIndex(items: snapshot.items) }.value
        if let lastUpdated, snapshot.savedAt < lastUpdated { return }
        guard !isClosed else { return }
        self.index = index
        var seen = Set<String>()
        categories = snapshot.categories.filter { seen.insert($0.id).inserted }
        counts = index.counts
        totalCount = index.totalCount
        favoritesCount = index.favoritesCount(favorites)
        lastUpdated = snapshot.savedAt
        hasData = true
        if case .category(let id) = scope, !snapshot.categories.contains(where: { $0.id == id }) {
            scope = .all
        } else {
            applyFilter(debounced: false)
        }
    }

    /// Enter na busca: pula o debounce e espera o filtro terminar.
    func commitSearch() async {
        applyFilter(debounced: false)
        await filterTask?.value
    }

    private func applyFilter(debounced: Bool) {
        filterTask?.cancel()
        guard let index else { visible = []; return }
        let scope = scope, sort = sort, query = query, favorites = favorites
        isFiltering = true
        filterTask = Task { [weak self] in
            if debounced {
                try? await Task.sleep(for: Self.debounce)
                if Task.isCancelled { return }
            }
            let result = await Task.detached(priority: .userInitiated) {
                index.filter(scope: scope, sort: sort, query: query, favorites: favorites)
            }.value
            guard !Task.isCancelled, let self else { return }
            self.visible = result
            self.isFiltering = false
        }
    }

    /// Escritas no SQLite em fila (favoritar/desfavoritar rápido não troca a ordem).
    private func enqueue(_ work: @escaping @Sendable () async -> Void) {
        let previous = lastWrite
        lastWrite = Task {
            await previous?.value
            await work()
        }
    }
}
