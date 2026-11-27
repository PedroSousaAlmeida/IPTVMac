import Foundation

/// Seção do app (seletor de topo). O valor bruto vai para o UserDefaults (última escolha).
enum LibrarySection: String, CaseIterable, Identifiable, Sendable {
    case movies, series, live

    var id: String { rawValue }

    var title: String {
        switch self {
        case .movies: "Filmes"
        case .series: "Séries"
        case .live: "TV ao vivo"
        }
    }
}

/// Textos e chaves que mudam entre filmes e séries. Fica tudo aqui para a grade, a sidebar,
/// o catálogo e o cache serem um código só.
struct CatalogKind: Sendable {
    let section: LibrarySection
    /// "Todos os filmes" / "Todas as séries".
    let allTitle: String
    let singular: String
    let plural: String
    let searchPrompt: String
    let symbol: String
    /// Eyebrow do destaque da vitrine e título da prateleira.
    let featuredEyebrow: String
    let shelfTitle: String
    /// "Adicionado" / "Atualizada" + data relativa.
    let addedVerb: String
    let emptyCategory: String
    let searchAllButton: String
    let loadFailedTitle: String
    let genericError: String
    /// Prefixo do arquivo de cache em disco (`<prefixo>-<sha>.json`).
    let cachePrefix: String
    /// Chave da lista dentro do JSON do cache. Filmes mantêm "movies" (cache antigo continua válido).
    let snapshotKey: String
    let sortDefaultsKey: String
    /// Valor da coluna `kind` na tabela `favorites` do SQLite da conta.
    let favoritesKind: String

    static let movies = CatalogKind(
        section: .movies, allTitle: "Todos os filmes", singular: "filme", plural: "filmes",
        searchPrompt: "Buscar filme", symbol: "film", featuredEyebrow: "Chegou por último",
        shelfTitle: "Adicionados recentemente", addedVerb: "Adicionado",
        emptyCategory: "Nenhum filme nesta categoria", searchAllButton: "Buscar em todos os filmes",
        loadFailedTitle: "Não foi possível carregar os filmes", genericError: "Não foi possível carregar os filmes.",
        cachePrefix: "catalog", snapshotKey: "movies", sortDefaultsKey: "movies.sort", favoritesKind: "movie")

    static let series = CatalogKind(
        section: .series, allTitle: "Todas as séries", singular: "série", plural: "séries",
        searchPrompt: "Buscar série", symbol: "tv", featuredEyebrow: "Atualizada por último",
        shelfTitle: "Atualizadas recentemente", addedVerb: "Atualizada",
        emptyCategory: "Nenhuma série nesta categoria", searchAllButton: "Buscar em todas as séries",
        loadFailedTitle: "Não foi possível carregar as séries", genericError: "Não foi possível carregar as séries.",
        cachePrefix: "series", snapshotKey: "series", sortDefaultsKey: "series.sort", favoritesKind: "series")

    /// Canais ao vivo. Só textos e cache (`live-<sha>.json`): a tela usa `LiveCatalog`, não a grade.
    static let live = CatalogKind(
        section: .live, allTitle: "Todos os canais", singular: "canal", plural: "canais",
        searchPrompt: "Buscar canal", symbol: "antenna.radiowaves.left.and.right", featuredEyebrow: "No ar",
        shelfTitle: "Canais", addedVerb: "Adicionado",
        emptyCategory: "Nenhum canal nesta categoria", searchAllButton: "Buscar em todos os canais",
        loadFailedTitle: "Não foi possível carregar os canais", genericError: "Não foi possível carregar os canais.",
        cachePrefix: "live", snapshotKey: "channels", sortDefaultsKey: "live.sort", favoritesKind: "live")

    func countText(_ count: Int) -> String {
        count == 1 ? "1 \(singular)" : "\(count.formatted()) \(plural)"
    }
}

/// O que a grade, o índice e o cache precisam de um item (filme ou série).
protocol CatalogItem: Codable, Identifiable, Hashable, Sendable where ID == Int {
    var name: String { get }
    var posterURL: URL? { get }
    var categoryID: String? { get }
    /// Data usada em "Recentes" (filme: `added`; série: `last_modified`).
    var added: Date? { get }
    /// Nome normalizado para busca e ordenação, calculado no decode (fora da main thread).
    var searchKey: String { get }
    var displayRating: Double? { get }
    var sortRating: Double { get }

    static var kind: CatalogKind { get }
    /// Categorias + lista completa. Rede e decode fora da main thread (XtreamClient é nonisolated).
    static func fetchCatalog(using client: XtreamClient) async throws -> (categories: [VODCategory], items: [Self])
}

extension Movie: CatalogItem {
    static var kind: CatalogKind { .movies }

    static func fetchCatalog(using client: XtreamClient) async throws -> (categories: [VODCategory], items: [Movie]) {
        async let categories = client.vodCategories()
        async let movies = client.vodStreams()
        return (try await categories, try await movies)
    }
}

/// Nota 0–10 para exibir a partir de `rating` (texto) ou `rating_5based`. Zero = sem nota.
func catalogDisplayRating(rating: String?, rating5: Double?) -> Double? {
    let value = rating.flatMap { Double($0.replacingOccurrences(of: ",", with: ".")) } ?? rating5.map { $0 * 2 }
    guard let value, value.isFinite, value > 0 else { return nil }
    return min(value, 10)
}
