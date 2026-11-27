import Foundation

/// Detalhes de um filme (`get_vod_info`). Tudo opcional: cada provedor manda um subconjunto,
/// com nomes e tipos diferentes (`plot`/`description`, `cast`/`actors`, `backdrop_path` em array
/// ou string, `duration_secs` número ou string, `info: []` quando não há nada).
struct MovieInfo: Sendable, Equatable {
    var plot: String?
    var cast: String?
    var director: String?
    var genre: String?
    /// Ano de lançamento já validado (1880–2100).
    var year: Int?
    /// Duração em segundos, já validada (até 48h).
    var durationSeconds: Int?
    /// Nota 0–10. Zero vira nil (servidores usam 0 quando não têm o dado).
    var rating: Double?
    var backdropURLs: [URL] = []
    var coverURL: URL?
    /// Link do trailer no YouTube (montado a partir do id ou de uma URL do próprio YouTube).
    var trailerURL: URL?
    var tmdbID: String?

    static let empty = MovieInfo()

    /// Nada que valha mostrar além do que já veio na lista.
    var isEmpty: Bool {
        plot == nil && cast == nil && director == nil && genre == nil && year == nil
            && durationSeconds == nil && backdropURLs.isEmpty
    }
}

/// Envelope da resposta: `{"info": {...}, "movie_data": {...}}`. Alguns servidores mandam
/// `info: []`, `info: null` ou o array vazio no topo: tudo isso vira `MovieInfo.empty`.
struct VODInfoResponse: Decodable, Sendable {
    let info: MovieInfo

    private enum Keys: String, CodingKey { case info }

    init(from decoder: Decoder) throws {
        if let c = try? decoder.container(keyedBy: Keys.self) {
            info = (try? c.decode(MovieInfo.self, forKey: .info)) ?? .empty
        } else if (try? decoder.unkeyedContainer()) != nil {
            info = .empty
        } else {
            throw DecodingError.dataCorrupted(.init(codingPath: [], debugDescription: "Resposta inesperada"))
        }
    }
}

extension MovieInfo: Decodable {
    private enum Keys: String, CodingKey {
        case plot, description
        case cast, actors
        case director, genre
        case releasedate, releaseDate = "release_date", releaseDateCamel = "releaseDate", year
        case durationSecs = "duration_secs", duration, episodeRunTime = "episode_run_time"
        case rating
        case backdropPath = "backdrop_path"
        case coverBig = "cover_big", movieImage = "movie_image", cover
        case youtubeTrailer = "youtube_trailer"
        case tmdbID = "tmdb_id"
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)

        plot = c.text(.plot) ?? c.text(.description)
        cast = c.text(.cast) ?? c.text(.actors)
        director = c.text(.director)
        genre = c.text(.genre)

        year = [Keys.releasedate, .releaseDate, .releaseDateCamel, .year].lazy.compactMap { c.text($0).flatMap(Self.year(in:)) }.first

        let seconds = c.flexibleDouble(.durationSecs).flatMap(Self.validSeconds)
            ?? c.text(.duration).flatMap(Self.seconds(fromDuration:))
            ?? c.flexibleDouble(.episodeRunTime).map { $0 * 60 }.flatMap(Self.validSeconds)
        durationSeconds = seconds

        rating = c.flexibleDouble(.rating).flatMap { $0.isFinite && $0 > 0 ? min($0, 10) : nil }

        var backdrops: [String] = []
        if let list = try? c.decode([String?].self, forKey: .backdropPath) {
            backdrops = list.compactMap { $0 }
        } else if let single = c.text(.backdropPath) {
            backdrops = [single]
        }
        backdropURLs = backdrops.compactMap { Self.imageURL($0) }

        coverURL = (c.text(.coverBig) ?? c.text(.movieImage) ?? c.text(.cover)).flatMap { Self.imageURL($0) }
        trailerURL = c.text(.youtubeTrailer).flatMap(Self.trailerURL(from:))
        tmdbID = c.text(.tmdbID).flatMap { $0.allSatisfy(\.isNumber) ? $0 : nil }
    }

    // MARK: - Normalização

    /// Primeiro número de 4 dígitos entre 1880 e 2100 ("2019-05-24", "24/05/2019", "2019").
    static func year(in text: String) -> Int? {
        var digits = ""
        for ch in text + " " {
            if ch.isASCII, ch.isNumber { digits.append(ch); continue }
            if digits.count == 4, let y = Int(digits), (1880...2100).contains(y) { return y }
            digits = ""
        }
        return nil
    }

    /// "01:47:39", "107:39", "1h 47m", "1h 47m 30s", "1 h 47 m", "107 min" ou "107" (minutos).
    static func seconds(fromDuration text: String) -> Int? {
        let t = text.lowercased()
        if t.contains(":") {
            let parts = t.split(separator: ":").compactMap { Double($0.trimmingCharacters(in: .whitespaces)) }
            switch parts.count {
            case 3: return validSeconds(parts[0] * 3600 + parts[1] * 60 + parts[2])
            // Duas partes: "1:47" é h:min; "107:39" (1ª parte grande) é min:seg.
            case 2: return validSeconds(parts[0] < 10 ? parts[0] * 3600 + parts[1] * 60 : parts[0] * 60 + parts[1])
            default: return nil
            }
        }
        // Cada número pega a unidade que vem depois dele (pulando espaços): "1h 47m 30s",
        // "1 h 47 m", "107 min", "90 s". Número sem unidade conta como minutos.
        var total = 0.0, current = "", pending: Double?
        func flush(unit: Character?) {
            guard let n = pending else { return }
            switch unit {
            case "h": total += n * 3600
            case "s": total += n
            default: total += n * 60
            }
            pending = nil
        }
        for ch in t + " " {
            if ch.isASCII, ch.isNumber || (ch == "." && !current.isEmpty) { current.append(ch); continue }
            if !current.isEmpty {
                flush(unit: nil) // número anterior sem unidade
                pending = Double(current)
                current = ""
            }
            if ch.isWhitespace { continue }
            if ch == "h" || ch == "m" || ch == "s" { flush(unit: ch) } else { flush(unit: nil) }
        }
        flush(unit: nil)
        return validSeconds(total)
    }

    static func validSeconds(_ value: Double) -> Int? {
        guard value.isFinite, value > 0, value < 48 * 3600 else { return nil }
        return Int(value)
    }

    /// URL de imagem: absoluta http(s) ou caminho do TMDB ("/abc.jpg").
    static func imageURL(_ raw: String) -> URL? {
        let s = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if s.hasPrefix("/"), !s.hasPrefix("//") {
            return URL(string: "https://image.tmdb.org/t/p/w1280" + s)
        }
        guard let url = URL(string: s), let scheme = url.scheme?.lowercased(),
              scheme == "http" || scheme == "https", url.host != nil else { return nil }
        return url
    }

    /// Aceita só o id do vídeo ou uma URL do próprio YouTube (nunca abre link de outro domínio).
    static func trailerURL(from raw: String) -> URL? {
        let s = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        let allowed = { (id: Substring) in
            id.count >= 6 && id.count <= 20
                && id.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-" || $0 == "_") }
        }
        if allowed(Substring(s)) { return URL(string: "https://www.youtube.com/watch?v=\(s)") }
        guard let comps = URLComponents(string: s), let host = comps.host?.lowercased() else { return nil }
        let id: Substring?
        if host == "youtu.be" {
            id = comps.path.split(separator: "/").first
        } else if host == "youtube.com" || host.hasSuffix(".youtube.com") {
            id = comps.queryItems?.first { $0.name == "v" }?.value.map { Substring($0) }
        } else {
            id = nil
        }
        guard let id, allowed(id) else { return nil }
        return URL(string: "https://www.youtube.com/watch?v=\(id)")
    }
}

extension KeyedDecodingContainer {
    /// Texto limpo ou nil (vazio, "null", "N/A", número vira texto).
    func text(_ key: Key) -> String? {
        guard let raw = try? decodeFlexibleString(key) else { return nil }
        let s = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        switch s.lowercased() {
        case "", "null", "n/a", "na", "none", "-", "0": return nil
        default: return s
        }
    }

    func flexibleDouble(_ key: Key) -> Double? {
        (try? decodeFlexibleDouble(key)).flatMap { $0.isFinite ? $0 : nil }
    }
}
