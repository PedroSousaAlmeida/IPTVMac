import Foundation

/// O que procurar em outra lista quando o vídeo não abre ("Tentar em outra lista").
/// Só textos e números do catálogo: nada de URL nem id (ids não valem entre provedores).
enum MediaLookup: Sendable, Equatable {
    case movie(title: String)
    case episode(seriesTitle: String, season: Int, episode: Int)
}

/// Comparação de títulos entre provedores: sem acento/maiúsculas (`Movie.normalize`), sem ano,
/// sem selos de qualidade/idioma ("4K", "FHD", "Dublado"...) e sem prefixo de país ("BR | ").
enum TitleMatcher {
    struct Key: Hashable, Sendable {
        let title: String
        /// Ano entre parênteses/colchetes ou depois de um traço no fim: "Duna (2021)", "Duna - 2021".
        let year: Int?
    }

    /// Selos que não fazem parte do título.
    private static let tags: Set<String> = [
        "4k", "8k", "uhd", "fhd", "hd", "sd", "hq", "lq", "2160p", "1080p", "720p", "480p", "360p",
        "hdr", "hdr10", "dv", "hevc", "h264", "h265", "x264", "x265", "10bit", "60fps", "3d",
        "dublado", "dub", "legendado", "leg", "dual", "audio", "nacional", "multi", "subbed", "dubbed",
        "webrip", "webdl", "bluray", "brrip", "bdrip", "dvdrip", "hdrip", "hdtv", "cam", "remux",
    ]
    /// Prefixos de país/idioma que provedores põem antes do nome ("BR | Título", "PT: Título").
    private static let prefix = try! NSRegularExpression(
        pattern: #"^\s*(?:\[[^\]]*\]|\|[^|]*\||(?:pt|br|ptbr|pt-br|en|us|uk|es|fr|it|de|lat|latino|vod)\s*[|:\-–])\s*"#)
    private static let bracketYear = try! NSRegularExpression(pattern: #"[\(\[]\s*((?:19|20)\d{2})\s*[\)\]]"#)
    private static let dashYear = try! NSRegularExpression(pattern: #"\s[-–]\s*((?:19|20)\d{2})\s*$"#)
    private static let brackets = try! NSRegularExpression(pattern: #"[\(\[][^\)\]]*[\)\]]"#)

    static func key(_ name: String) -> Key {
        var text = Movie.normalize(name)
        // Prefixos podem vir encadeados ("[VOD] BR | ").
        for _ in 0..<3 {
            let replaced = replace(prefix, in: text, with: "")
            if replaced == text { break }
            text = replaced
        }
        var year: Int?
        for regex in [bracketYear, dashYear] {
            let ns = text as NSString
            if let match = regex.matches(in: text, range: NSRange(location: 0, length: ns.length)).last {
                year = Int(ns.substring(with: match.range(at: 1)))
                text = ns.replacingCharacters(in: match.range, with: " ")
                break
            }
        }
        text = replace(brackets, in: text, with: " ")
        let cleaned = String(text.map { (c: Character) -> Character in c.isLetter || c.isNumber ? c : " " })
        let tokens = cleaned.split(separator: " ").map(String.init).filter { !tags.contains($0) }
        return Key(title: tokens.joined(separator: " "), year: year)
    }

    /// Mesmo título e anos compatíveis (um dos dois sem ano vale). Também casa "duna 2021" com
    /// "duna" de 2021 (ano solto no fim, sem parênteses, fica no título de propósito: "Blade Runner 2049").
    static func matches(_ a: Key, _ b: Key) -> Bool {
        guard !a.title.isEmpty, !b.title.isEmpty else { return false }
        if a.title == b.title { return a.year == nil || b.year == nil || a.year == b.year }
        if let year = b.year, a.year == nil, a.title == "\(b.title) \(year)" { return true }
        if let year = a.year, b.year == nil, b.title == "\(a.title) \(year)" { return true }
        return false
    }

    /// Itens do catálogo com o mesmo título. Filtro barato antes (a primeira palavra tem que
    /// aparecer no nome), para 20k itens não passarem todos pelas expressões regulares.
    static func candidates<Item: CatalogItem>(for title: String, in items: [Item]) -> [Item] {
        let target = key(title)
        guard let first = target.title.split(separator: " ").first.map(String.init) else { return [] }
        return items.filter { $0.searchKey.contains(first) && matches(key($0.name), target) }
    }

    private static func replace(_ regex: NSRegularExpression, in text: String, with template: String) -> String {
        regex.stringByReplacingMatches(in: text, range: NSRange(location: 0, length: (text as NSString).length),
                                       withTemplate: template)
    }
}

/// De onde vem o catálogo das outras listas. Injetável: os testes usam um provedor falso.
protocol CatalogSource: Sendable {
    func catalog<Item: CatalogItem>(_ type: Item.Type, client: XtreamClient) async throws
        -> (categories: [VODCategory], items: [Item])
    func seriesInfo(id: Int, client: XtreamClient) async throws -> SeriesInfo
}

struct XtreamCatalogSource: CatalogSource {
    func catalog<Item: CatalogItem>(_ type: Item.Type, client: XtreamClient) async throws
        -> (categories: [VODCategory], items: [Item]) {
        try await Item.fetchCatalog(using: client)
    }

    func seriesInfo(id: Int, client: XtreamClient) async throws -> SeriesInfo {
        try await client.seriesInfo(id: id)
    }
}

/// Onde o título foi achado.
struct AlternativeHit: Sendable {
    enum Media: Sendable {
        case movie(Movie)
        case episode(Episode, series: Series)
    }

    let list: SavedList
    let media: Media

    /// URL na outra lista (tem a senha: só vive em memória, no player).
    var streamURL: URL {
        let client = XtreamClient(credentials: list.credentials)
        switch media {
        case .movie(let movie): return client.streamURL(for: movie)
        case .episode(let episode, _): return client.streamURL(for: episode)
        }
    }
}

/// Procura o mesmo título nas outras listas, na ordem de prioridade. Usa o cache em disco de cada
/// uma; sem cache, baixa o catálogo (no máximo `maxDownloads` listas, cada uma com tempo limite) e
/// grava o cache para a próxima vez. Tudo fora da main thread (métodos nonisolated).
struct AlternativeFinder: Sendable {
    var source: any CatalogSource = XtreamCatalogSource()
    var cacheDirectory: URL?
    var maxDownloads = 2
    var downloadTimeout: Duration = .seconds(45)
    /// Quantas séries com o mesmo nome abrir (cada uma é um `get_series_info`).
    var maxSeriesCandidates = 3

    func find(_ lookup: MediaLookup, in lists: [SavedList]) async -> AlternativeHit? {
        var downloads = 0
        for list in lists {
            if Task.isCancelled { return nil }
            switch lookup {
            case .movie(let title):
                guard let movies = await items(Movie.self, list: list, downloads: &downloads) else { continue }
                if let movie = TitleMatcher.candidates(for: title, in: movies).first {
                    return AlternativeHit(list: list, media: .movie(movie))
                }
            case .episode(let seriesTitle, let season, let number):
                guard let shows = await items(Series.self, list: list, downloads: &downloads) else { continue }
                let client = XtreamClient(credentials: list.credentials)
                for show in TitleMatcher.candidates(for: seriesTitle, in: shows).prefix(maxSeriesCandidates) {
                    guard let info = try? await withTimeout(downloadTimeout, { try await source.seriesInfo(id: show.id, client: client) })
                    else { continue }
                    if let episode = info.playlist.first(where: { $0.season == season && $0.number == number }) {
                        return AlternativeHit(list: list, media: .episode(episode, series: show))
                    }
                }
            }
        }
        return nil
    }

    /// Catálogo da lista: cache em disco ou, se ainda cabe no limite, baixado agora.
    private func items<Item: CatalogItem>(_ type: Item.Type, list: SavedList, downloads: inout Int) async -> [Item]? {
        let url = CatalogCache.fileURL(for: list.credentials, kind: Item.kind, in: cacheDirectory)
        if let cached = CatalogCache.load(from: url, as: Item.self) { return cached.items }
        guard downloads < maxDownloads else { return nil }
        downloads += 1
        let client = XtreamClient(credentials: list.credentials), source = source
        guard let fresh = try? await withTimeout(downloadTimeout, { try await source.catalog(Item.self, client: client) }),
              !Task.isCancelled else { return nil }
        try? CatalogCache.save(CatalogSnapshot(savedAt: .now, categories: fresh.categories, items: fresh.items), to: url)
        return fresh.items
    }
}

struct TimeoutError: Error {}

/// Roda `operation` com limite de tempo; estourou, cancela e lança `TimeoutError`.
func withTimeout<T: Sendable>(_ limit: Duration, _ operation: @escaping @Sendable () async throws -> T) async throws -> T {
    try await withThrowingTaskGroup(of: T.self) { group in
        group.addTask { try await operation() }
        group.addTask {
            try await Task.sleep(for: limit)
            throw TimeoutError()
        }
        defer { group.cancelAll() }
        guard let first = try await group.next() else { throw TimeoutError() }
        return first
    }
}
