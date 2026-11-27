import Foundation

/// Episódio de uma série (`get_series_info` → `episodes`).
struct Episode: Identifiable, Hashable, Sendable {
    let id: Int
    let season: Int
    let number: Int
    /// Título como veio do servidor (pode trazer "Série - S01E03 - Título").
    let rawTitle: String?
    /// Só alfanumérico: entra no path da URL do stream.
    let containerExtension: String?
    let plot: String?
    let durationSeconds: Int?
    let imageURL: URL?
    let rating: Double?

    /// "T1E3" (temporada 0 = especiais: "Especial 3").
    var code: String { season == 0 ? "Especial \(number)" : "T\(season)E\(number)" }

    /// Título limpo: tira o prefixo "Série - S01E03 - " que muitos provedores repetem.
    var title: String {
        guard var t = rawTitle?.trimmingCharacters(in: .whitespacesAndNewlines), !t.isEmpty else {
            return "Episódio \(number)"
        }
        if let range = t.range(of: #"[Ss]\d{1,3}\s*[EeXx]\s*\d{1,4}"#, options: .regularExpression) {
            let after = t[range.upperBound...].trimmingCharacters(in: CharacterSet(charactersIn: " -–—:|."))
            if !after.isEmpty { t = after } else { return "Episódio \(number)" }
        }
        return t
    }
}

struct SeriesSeason: Identifiable, Hashable, Sendable {
    let number: Int
    let name: String
    let coverURL: URL?
    let episodes: [Episode]

    var id: Int { number }
}

/// Detalhes da série: infos (mesmo decoder tolerante de `MovieInfo`) + temporadas com episódios.
/// Só entram temporadas que têm episódio; ordem crescente, especiais (temporada 0) por último.
struct SeriesInfo: Sendable, Equatable {
    var details: MovieInfo
    var seasons: [SeriesSeason]

    static let empty = SeriesInfo(details: .empty, seasons: [])

    var episodeCount: Int { seasons.reduce(0) { $0 + $1.episodes.count } }

    /// Todos os episódios em ordem de exibição (para "Próximo episódio" atravessar temporadas).
    var playlist: [Episode] { seasons.flatMap(\.episodes) }
}

extension SeriesInfo: Decodable {
    private enum Keys: String, CodingKey { case info, seasons, episodes }

    init(from decoder: Decoder) throws {
        guard let c = try? decoder.container(keyedBy: Keys.self) else {
            // `[]` no topo = série sem nada.
            if (try? decoder.unkeyedContainer()) != nil { self = .empty; return }
            throw DecodingError.dataCorrupted(.init(codingPath: [], debugDescription: "Resposta inesperada"))
        }
        details = (try? c.decode(MovieInfo.self, forKey: .info)) ?? .empty

        // `seasons` traz nome e capa; os episódios vêm à parte.
        let meta = (try? c.decode(LossyArray<SeasonMeta>.self, forKey: .seasons))?.elements ?? []
        var metaByNumber: [Int: SeasonMeta] = [:]
        for m in meta where metaByNumber[m.number] == nil { metaByNumber[m.number] = m }

        // `episodes`: dicionário {"1": [...]} (o normal), array de arrays ou array plano.
        // Cada temporada é tolerante (`null`, `{}` ou lixo vira lista vazia): uma temporada
        // estragada não derruba as outras.
        var episodes: [Episode] = []
        if let dict = try? c.decode([String: LossyEpisodeList].self, forKey: .episodes) {
            for (key, list) in dict {
                let keySeason = Int(key.trimmingCharacters(in: .whitespaces))
                episodes += list.elements.compactMap { $0.episode(fallbackSeason: keySeason) }
            }
        }
        if episodes.isEmpty, let nested = try? c.decode([LossyEpisodeList].self, forKey: .episodes) {
            for (offset, list) in nested.enumerated() {
                episodes += list.elements.compactMap { $0.episode(fallbackSeason: offset + 1) }
            }
        }
        // Array plano: os elementos são episódios, não listas (o ramo acima dá vazio).
        if episodes.isEmpty, let flat = try? c.decode(LossyArray<EpisodeDTO>.self, forKey: .episodes) {
            episodes = flat.elements.compactMap { $0.episode(fallbackSeason: nil) }
        }

        var seen = Set<Int>()
        let unique = episodes.filter { seen.insert($0.id).inserted }
        let grouped = Dictionary(grouping: unique, by: \.season)
        seasons = grouped.keys
            .sorted { a, b in (a == 0) != (b == 0) ? b == 0 : a < b }
            .map { number in
                let list = grouped[number, default: []].sorted { $0.number != $1.number ? $0.number < $1.number : $0.id < $1.id }
                let m = metaByNumber[number]
                let fallback = number == 0 ? "Especiais" : "Temporada \(number)"
                return SeriesSeason(number: number, name: Self.seasonName(m?.name, fallback: fallback),
                                    coverURL: m?.coverURL, episodes: list)
            }
    }

    /// Nome do servidor só se disser algo além do número ("Season 1" vira "Temporada 1").
    private static func seasonName(_ raw: String?, fallback: String) -> String {
        guard let raw, !raw.isEmpty else { return fallback }
        let key = Movie.normalize(raw)
        if key.hasPrefix("season") || key.hasPrefix("temporada") || key.allSatisfy(\.isNumber) { return fallback }
        return raw
    }
}

/// `seasons[]`: `season_number`, `name`, `cover`/`cover_big`.
private struct SeasonMeta: Decodable {
    let number: Int
    let name: String?
    let coverURL: URL?

    private enum Keys: String, CodingKey {
        case number = "season_number", name, cover, coverBig = "cover_big"
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        number = try c.decodeFlexibleInt(.number)
        name = c.text(.name)
        coverURL = (c.text(.coverBig) ?? c.text(.cover)).flatMap(MovieInfo.imageURL)
    }
}

/// Episódios de uma temporada. Aceita array (o normal) ou objeto `{"0": {...}, "1": {...}}`
/// (array PHP com chaves); qualquer outra coisa (`null`, string, número) vira lista vazia.
private struct LossyEpisodeList: Decodable {
    let elements: [EpisodeDTO]

    init(from decoder: Decoder) throws {
        if let list = try? LossyArray<EpisodeDTO>(from: decoder) {
            elements = list.elements
        } else if let dict = try? [String: LossyValue<EpisodeDTO>](from: decoder) {
            elements = dict.sorted { $0.key.localizedStandardCompare($1.key) == .orderedAscending }
                .compactMap(\.value.value)
        } else {
            elements = []
        }
    }
}

/// Um valor que, se não decodificar, vira nil em vez de derrubar o container.
private struct LossyValue<Value: Decodable>: Decodable {
    let value: Value?
    init(from decoder: Decoder) throws { value = try? Value(from: decoder) }
}

/// Formato cru do episódio. `id` é obrigatório (vai na URL do stream); o resto é opcional.
private struct EpisodeDTO: Decodable {
    let id: Int
    let season: Int?
    let number: Int?
    let title: String?
    let containerExtension: String?
    let info: EpisodeInfoDTO?

    private enum Keys: String, CodingKey {
        case id, season, number = "episode_num", title
        case containerExtension = "container_extension", info
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        id = try c.decodeFlexibleInt(.id)
        season = try? c.decodeFlexibleInt(.season)
        number = try? c.decodeFlexibleInt(.number)
        title = c.text(.title)
        containerExtension = (try? c.decode(String.self, forKey: .containerExtension))
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }
            .flatMap { $0.isEmpty || !$0.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber) }) ? nil : $0 }
        // `info` pode vir objeto, `[]` ou null.
        info = try? c.decode(EpisodeInfoDTO.self, forKey: .info)
    }

    func episode(fallbackSeason: Int?) -> Episode? {
        let season = self.season ?? fallbackSeason ?? 1
        guard (0...999).contains(season) else { return nil }
        let number = self.number.flatMap { (0...99_999).contains($0) ? $0 : nil } ?? 0
        return Episode(id: id, season: season, number: number, rawTitle: title,
                       containerExtension: containerExtension, plot: info?.plot,
                       durationSeconds: info?.durationSeconds, imageURL: info?.imageURL, rating: info?.rating)
    }
}

private struct EpisodeInfoDTO: Decodable {
    let plot: String?
    let durationSeconds: Int?
    let imageURL: URL?
    let rating: Double?

    private enum Keys: String, CodingKey {
        case plot, description, durationSecs = "duration_secs", duration
        case movieImage = "movie_image", cover, coverBig = "cover_big", rating
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        plot = c.text(.plot) ?? c.text(.description)
        durationSeconds = c.flexibleDouble(.durationSecs).flatMap(MovieInfo.validSeconds)
            ?? c.text(.duration).flatMap(MovieInfo.seconds(fromDuration:))
        imageURL = (c.text(.movieImage) ?? c.text(.coverBig) ?? c.text(.cover)).flatMap(MovieInfo.imageURL)
        rating = c.flexibleDouble(.rating).flatMap { $0 > 0 ? min($0, 10) : nil }
    }
}
