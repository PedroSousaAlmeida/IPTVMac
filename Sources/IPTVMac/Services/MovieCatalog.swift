import Foundation
import Observation

enum CatalogSort: String, CaseIterable, Identifiable, Sendable {
    case recent, name, rating

    var id: String { rawValue }

    var title: String {
        switch self {
        case .recent: "Recentes"
        case .name: "Nome"
        case .rating: "Nota"
        }
    }
}

/// O que está selecionado na sidebar.
enum CatalogScope: Hashable, Sendable {
    case all
    case category(String)
}

/// Índice imutável do catálogo, montado uma vez fora da main thread.
///
/// Guarda as três ordenações pré-calculadas (como índices no array base), então trocar de
/// ordenação, categoria ou busca é só um filtro linear: ~21k itens em poucos milissegundos.
struct CatalogIndex<Item: CatalogItem>: Sendable {
    let items: [Item]
    let counts: [String: Int]
    private let positionByID: [Int: Int]
    private let byRecent: [Int]
    private let byName: [Int]
    private let byRating: [Int]

    init(items input: [Item]) {
        // Alguns servidores repetem o mesmo id; ForEach exige ids únicos.
        var seen = Set<Int>()
        seen.reserveCapacity(input.count)
        let movies = input.filter { seen.insert($0.id).inserted }
        self.items = movies
        positionByID = Dictionary(uniqueKeysWithValues: movies.enumerated().map { ($1.id, $0) })

        var counts: [String: Int] = [:]
        for movie in movies { if let cat = movie.categoryID { counts[cat, default: 0] += 1 } }
        self.counts = counts

        let all = Array(movies.indices)
        byRecent = all.sorted { a, b in
            let da = movies[a].added ?? .distantPast, db = movies[b].added ?? .distantPast
            return da != db ? da > db : movies[a].id > movies[b].id
        }
        byName = all.sorted { a, b in
            let na = movies[a].searchKey, nb = movies[b].searchKey
            return na != nb ? na < nb : movies[a].id < movies[b].id
        }
        byRating = all.sorted { a, b in
            let ra = movies[a].sortRating, rb = movies[b].sortRating
            if ra != rb { return ra > rb }
            let na = movies[a].searchKey, nb = movies[b].searchKey
            return na != nb ? na < nb : movies[a].id < movies[b].id
        }
    }

    var totalCount: Int { items.count }

    func item(id: Int) -> Item? { positionByID[id].map { items[$0] } }

    func filter(scope: CatalogScope, sort: CatalogSort, query: String) -> [Item] {
        let order: [Int] = switch sort {
        case .recent: byRecent
        case .name: byName
        case .rating: byRating
        }
        let tokens = Movie.normalize(query).split(whereSeparator: \.isWhitespace).map(String.init)
        let category: String? = if case .category(let id) = scope { id } else { nil }

        var result: [Item] = []
        result.reserveCapacity(category == nil && tokens.isEmpty ? order.count : 512)
        for i in order {
            let movie = items[i]
            if let category, movie.categoryID != category { continue }
            if !tokens.isEmpty, !tokens.allSatisfy({ movie.searchKey.contains($0) }) { continue }
            result.append(movie)
        }
        return result
    }
}

/// Estado da tela de filmes ou de séries (`MovieCatalog` / `SeriesCatalog`). Só estado de UI fica na main thread; rede, JSON, disco,
/// ordenação e filtro rodam em tasks separadas.
///
/// Fluxo: mostra o cache em disco na hora → baixa a lista completa em background
/// (`get_vod_streams`/`get_series` sem categoria, uma requisição só) → troca o índice e regrava o cache.
@MainActor
@Observable
final class MediaCatalog<Item: CatalogItem> {
    private(set) var categories: [VODCategory] = []
    private(set) var visible: [Item] = []
    private(set) var counts: [String: Int] = [:]
    private(set) var totalCount = 0
    /// Já existe algum dado para mostrar (do cache ou da rede).
    private(set) var hasData = false
    /// Ainda não terminou de aplicar o primeiro filtro (evita piscar o estado vazio).
    private(set) var isFiltering = false
    private(set) var isRefreshing = false
    private(set) var lastUpdated: Date?
    /// Erro da última atualização. Com dados em cache, a UI mostra discreto; sem dados, tela cheia.
    private(set) var refreshError: String?

    var scope: CatalogScope = .all {
        didSet { if scope != oldValue { applyFilter(debounced: false) } }
    }
    var sort: CatalogSort {
        didSet {
            guard sort != oldValue else { return }
            UserDefaults.standard.set(sort.rawValue, forKey: Item.kind.sortDefaultsKey)
            applyFilter(debounced: false)
        }
    }
    /// Texto da busca. Filtra com debounce de 250ms (limpar a busca aplica na hora).
    var query = "" {
        didSet { if query != oldValue { applyFilter(debounced: !query.isEmpty) } }
    }

    @ObservationIgnored private let client: XtreamClient
    @ObservationIgnored private let cacheURL: URL
    @ObservationIgnored private var index: CatalogIndex<Item>?
    @ObservationIgnored private var filterTask: Task<Void, Never>?
    @ObservationIgnored private var started = false
    /// Conta encerrada (logout/troca de conta): nenhum refresh em curso grava mais nada.
    @ObservationIgnored private(set) var isClosed = false

    static var debounce: Duration { .milliseconds(250) }

    init(client: XtreamClient, cacheDirectory: URL? = nil) {
        self.client = client
        self.cacheURL = CatalogCache.fileURL(for: client.credentials, kind: Item.kind, in: cacheDirectory)
        self.sort = UserDefaults.standard.string(forKey: Item.kind.sortDefaultsKey).flatMap(CatalogSort.init) ?? .recent
    }

    func title(for scope: CatalogScope) -> String {
        switch scope {
        case .all: Item.kind.allTitle
        case .category(let id): categories.first { $0.id == id }?.name ?? Item.kind.section.title
        }
    }

    /// Item pelo id no catálogo inteiro (ignora categoria e busca). O(1).
    func item(id: Int) -> Item? { index?.item(id: id) }

    /// Já começou a carregar (a seção foi aberta alguma vez).
    var wasStarted: Bool { started }

    /// Chamar uma vez quando a tela aparece. Mostra o cache e atualiza em background.
    func start() async {
        guard !started else { return }
        started = true
        let url = cacheURL
        if let cached = await Task.detached(priority: .userInitiated, operation: { CatalogCache.load(from: url, as: Item.self) }).value {
            await apply(cached)
        }
        await refresh()
    }

    /// Encerra o catálogo: um refresh que termine depois não aplica nem grava o cache em disco
    /// (senão recriaria o arquivo que o logout acabou de apagar).
    func close() {
        isClosed = true
        filterTask?.cancel()
    }

    /// Baixa categorias + lista completa e substitui o que está na tela.
    func refresh() async {
        guard !isRefreshing, !isClosed else { return }
        isRefreshing = true
        defer { isRefreshing = false }
        do {
            // Rede e decode rodam fora da main thread (métodos nonisolated do XtreamClient).
            let (categories, items) = try await Item.fetchCatalog(using: client)
            guard !isClosed, !Task.isCancelled else { return }
            let snapshot = CatalogSnapshot(savedAt: .now, categories: categories, items: items)
            await apply(snapshot)
            guard !isClosed else { return }
            refreshError = nil

            let url = cacheURL
            Task.detached(priority: .utility) {
                // Falha ao gravar cache não é erro visível: só perde o "abrir instantâneo".
                try? CatalogCache.save(snapshot, to: url)
            }
        } catch is CancellationError {
            return
        } catch let error as URLError where error.code == .cancelled {
            return
        } catch {
            refreshError = Self.message(for: error)
        }
    }

    private func apply(_ snapshot: CatalogSnapshot<Item>) async {
        let index = await Task.detached(priority: .userInitiated) { CatalogIndex(items: snapshot.items) }.value
        // O cache pode terminar de indexar depois de um refresh: nunca troca dado novo por antigo.
        if let lastUpdated, snapshot.savedAt < lastUpdated { return }
        self.index = index
        var seen = Set<String>()
        categories = snapshot.categories.filter { seen.insert($0.id).inserted }
        counts = index.counts
        totalCount = index.totalCount
        lastUpdated = snapshot.savedAt
        hasData = true
        if case .category(let id) = scope, !snapshot.categories.contains(where: { $0.id == id }) {
            scope = .all // categoria sumiu do servidor; didSet já refiltra
        } else {
            applyFilter(debounced: false)
        }
    }

    /// Enter na busca: pula o debounce e espera o filtro terminar, para quem chama
    /// ler `visible` já atualizado.
    func commitSearch() async {
        applyFilter(debounced: false)
        await filterTask?.value
    }

    private func applyFilter(debounced: Bool) {
        filterTask?.cancel()
        guard let index else { visible = []; return }
        let scope = scope, sort = sort, query = query
        isFiltering = true
        filterTask = Task { [weak self] in
            if debounced {
                try? await Task.sleep(for: Self.debounce)
                if Task.isCancelled { return }
            }
            let result = await Task.detached(priority: .userInitiated) {
                index.filter(scope: scope, sort: sort, query: query)
            }.value
            guard !Task.isCancelled, let self else { return }
            self.visible = result
            self.isFiltering = false
        }
    }

    /// Mensagem amigável. Nunca inclui URL (a URL da API leva usuário e senha na query).
    private static func message(for error: Error) -> String {
        switch error {
        case let error as XtreamError:
            return error.localizedDescription
        case let error as URLError:
            switch error.code {
            case .notConnectedToInternet, .networkConnectionLost: return "Sem conexão com a internet."
            case .timedOut: return "O servidor demorou demais para responder."
            case .cannotFindHost, .cannotConnectToHost, .dnsLookupFailed: return "Não foi possível conectar ao servidor."
            default: return "Falha de rede (\(error.code.rawValue))."
            }
        case is DecodingError:
            return "O servidor respondeu num formato inesperado."
        default:
            return Item.kind.genericError
        }
    }
}

typealias MovieCatalog = MediaCatalog<Movie>
typealias SeriesCatalog = MediaCatalog<Series>
