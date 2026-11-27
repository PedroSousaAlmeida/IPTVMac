import Foundation

/// Canal de TV ao vivo (`get_live_streams`).
///
/// Como `Movie`/`Series`, o mesmo formato serve para a API e para o cache em disco: `encode(to:)`
/// grava as chaves originais, e o cache volta pelo mesmo decoder tolerante.
struct LiveChannel: Codable, Identifiable, Hashable, Sendable {
    let id: Int
    /// Número do canal no provedor (`num`). Nil quando não vem ou é inválido: a UI não mostra número.
    let num: Int?
    let name: String
    /// Logo (`stream_icon`), só http(s).
    let iconURL: URL?
    /// Id do canal no guia (`epg_channel_id`). Muitos servidores mandam "" ou null.
    let epgChannelID: String?
    let categoryID: String?
    /// Tem catch-up (`tv_archive` = 1).
    let hasArchive: Bool
    /// Dias de catch-up (`tv_archive_duration`).
    let archiveDays: Int?
    let added: Date?
    let searchKey: String

    enum CodingKeys: String, CodingKey {
        case id = "stream_id"
        case num, name
        case iconURL = "stream_icon"
        case epgChannelID = "epg_channel_id"
        case categoryID = "category_id"
        case hasArchive = "tv_archive"
        case archiveDays = "tv_archive_duration"
        case added
    }

    init(id: Int, num: Int? = nil, name: String, iconURL: URL? = nil, epgChannelID: String? = nil,
         categoryID: String? = nil, hasArchive: Bool = false, archiveDays: Int? = nil, added: Date? = nil) {
        self.id = id
        self.num = num
        self.name = name
        self.iconURL = iconURL
        self.epgChannelID = epgChannelID
        self.categoryID = categoryID
        self.hasArchive = hasArchive
        self.archiveDays = archiveDays
        self.added = added
        self.searchKey = Movie.normalize(name)
    }

    /// Só `stream_id` é obrigatório; o resto cai para nil/padrão.
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decodeFlexibleInt(.id)

        // Número do canal: positivo e de tamanho sensato (servidores mandam 0, "", null ou lixo).
        num = (try? c.decodeFlexibleInt(.num)).flatMap { (1...999_999).contains($0) ? $0 : nil }

        let rawName = (try? c.decodeFlexibleString(.name))?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        name = rawName.isEmpty ? "Canal sem nome" : rawName
        searchKey = Movie.normalize(name)

        iconURL = c.text(.iconURL).flatMap(LiveChannel.httpURL)
        epgChannelID = (try? c.decodeFlexibleString(.epgChannelID))
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .flatMap { $0.isEmpty || $0.lowercased() == "null" ? nil : $0 }
        categoryID = (try? c.decodeFlexibleString(.categoryID)).flatMap { $0.isEmpty ? nil : $0 }
        hasArchive = c.flexibleBool(.hasArchive) ?? false
        archiveDays = (try? c.decodeFlexibleInt(.archiveDays)).flatMap { (1...3_650).contains($0) ? $0 : nil }
        added = c.flexibleDouble(.added).flatMap { $0 > 0 && $0 < 1e11 ? Date(timeIntervalSince1970: $0) : nil }
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(id, forKey: .id)
        try c.encodeIfPresent(num, forKey: .num)
        try c.encode(name, forKey: .name)
        try c.encodeIfPresent(iconURL?.absoluteString, forKey: .iconURL)
        try c.encodeIfPresent(epgChannelID, forKey: .epgChannelID)
        try c.encodeIfPresent(categoryID, forKey: .categoryID)
        try c.encode(hasArchive ? 1 : 0, forKey: .hasArchive)
        try c.encodeIfPresent(archiveDays, forKey: .archiveDays)
        try c.encodeIfPresent(added.map { String(Int64($0.timeIntervalSince1970)) }, forKey: .added)
    }

    /// Logo só http(s) com host (sem `file://` nem caminho do TMDB, que não se aplica a canais).
    static func httpURL(_ raw: String) -> URL? {
        guard let url = URL(string: raw.trimmingCharacters(in: .whitespacesAndNewlines)),
              let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https",
              url.host != nil else { return nil }
        return url
    }
}

extension LiveChannel: CatalogItem {
    var posterURL: URL? { iconURL }
    var displayRating: Double? { nil }
    var sortRating: Double { 0 }

    static var kind: CatalogKind { .live }

    static func fetchCatalog(using client: XtreamClient) async throws -> (categories: [VODCategory], items: [LiveChannel]) {
        async let categories = client.liveCategories()
        async let channels = client.liveStreams()
        return (try await categories, try await channels)
    }
}

/// Formato do stream ao vivo. `.ts` é o padrão do Xtream; `.m3u8` (HLS) é a alternativa.
enum LiveFormat: String, Sendable, CaseIterable {
    case ts, m3u8
}

// MARK: - Guia (EPG)

/// Um programa do guia (`get_short_epg`). Título e descrição já decodificados do base64.
struct EPGProgram: Identifiable, Hashable, Sendable {
    let id: String
    let title: String
    let description: String?
    let start: Date
    let end: Date

    func isAiring(at date: Date) -> Bool { start <= date && date < end }

    /// 0...1 do programa já exibido em `date`.
    func progress(at date: Date) -> Double {
        let total = end.timeIntervalSince(start)
        guard total > 0 else { return 0 }
        return min(max(date.timeIntervalSince(start) / total, 0), 1)
    }
}

/// O que está passando agora e o próximo, calculado da lista guardada para uma data.
struct NowNext: Sendable, Equatable {
    var now: EPGProgram?
    var next: EPGProgram?

    /// `programs` em qualquer ordem. "Agora" = o que contém `date`; "próximo" = o primeiro que começa
    /// depois de `date` (não depois do fim do atual: grades reais sobrepõem alguns minutos).
    init(programs: [EPGProgram], at date: Date) {
        let current = programs.filter { $0.isAiring(at: date) }.max { $0.start < $1.start }
        now = current
        next = programs.filter { $0.start > date && $0.id != current?.id }.min { $0.start < $1.start }
    }

    init(now: EPGProgram?, next: EPGProgram?) {
        self.now = now
        self.next = next
    }

    var isEmpty: Bool { now == nil && next == nil }
}

/// Resposta de `get_short_epg`: `{"epg_listings": [...]}`. Alguns servidores mandam `[]`,
/// objeto vazio, `epg_listings` nulo ou como dicionário; tudo isso vira lista vazia.
struct ShortEPGResponse: Decodable, Sendable {
    let programs: [EPGProgram]

    private enum Keys: String, CodingKey { case epgListings = "epg_listings" }

    init(from decoder: Decoder) throws {
        guard let c = try? decoder.container(keyedBy: Keys.self) else { programs = []; return }
        let rows: [EPGListing]
        if let list = try? c.decode(LossyArray<EPGListing>.self, forKey: .epgListings) {
            rows = list.elements
        } else if let dict = try? c.decode([String: EPGListing?].self, forKey: .epgListings) {
            rows = dict.values.compactMap { $0 }
        } else {
            rows = []
        }
        // Sem duplicados (mesmo início) e em ordem de horário.
        var seen = Set<Date>()
        programs = rows.compactMap(\.program)
            .sorted { $0.start < $1.start }
            .filter { seen.insert($0.start).inserted }
    }
}

/// Uma linha de `epg_listings`. Datas: prefere `start_timestamp`/`stop_timestamp` (Unix, sem
/// ambiguidade de fuso); cai para `start`/`end` ("yyyy-MM-dd HH:mm:ss", tratado como UTC).
struct EPGListing: Decodable, Sendable {
    let program: EPGProgram?

    private enum Keys: String, CodingKey {
        case id, title, description, start, end
        case startTimestamp = "start_timestamp", stopTimestamp = "stop_timestamp"
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        let start = Self.date(c, timestamp: .startTimestamp, text: .start)
        let end = Self.date(c, timestamp: .stopTimestamp, text: .end)
        guard let start, let end, end > start, end.timeIntervalSince(start) < 7 * 86_400 else {
            program = nil
            return
        }
        let title = c.text(.title).map(EPGText.decode).flatMap { $0.isEmpty ? nil : $0 } ?? "Sem título"
        let description = c.text(.description).map(EPGText.decode).flatMap { $0.isEmpty ? nil : $0 }
        let rawID = c.text(.id) ?? ""
        program = EPGProgram(id: "\(rawID)@\(Int64(start.timeIntervalSince1970))", title: title,
                             description: description, start: start, end: end)
    }

    private static func date(_ c: KeyedDecodingContainer<Keys>, timestamp: Keys, text: Keys) -> Date? {
        if let t = c.flexibleDouble(timestamp), t > 0, t < 1e11 { return Date(timeIntervalSince1970: t) }
        guard let s = c.text(text) else { return nil }
        return try? Date(s, strategy: Self.textFormat)
    }

    private static let textFormat = Date.ParseStrategy(
        format: "\(year: .defaultDigits)-\(month: .twoDigits)-\(day: .twoDigits) \(hour: .twoDigits(clock: .twentyFourHour, hourCycle: .zeroBased)):\(minute: .twoDigits):\(second: .twoDigits)",
        locale: Locale(identifier: "en_US_POSIX"), timeZone: .gmt, calendar: Calendar(identifier: .gregorian))
}

/// Texto do EPG: o Xtream manda título/descrição em base64, mas há servidor que manda texto puro.
enum EPGText {
    /// Decodifica base64 se parecer base64 e der UTF-8 legível; senão devolve o texto como veio.
    static func decode(_ raw: String) -> String {
        let s = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        // Base64 MIME quebra linhas: as quebras não fazem parte do conteúdo.
        let compact = s.filter { !$0.isNewline }
        guard compact.count >= 4, compact.allSatisfy(isBase64Char) else { return s }
        // Código curto em texto puro ("S1E1", "HD24") também passa como base64 sem padding e vira
        // lixo legível ("KQ5"). Base64 de texto quase sempre tem minúscula; sem ela, texto puro.
        if !compact.contains("="), compact.count <= 12, !compact.contains(where: \.isLowercase) { return s }
        var padded = compact.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        let remainder = padded.count % 4
        if remainder == 1 { return s } // tamanho impossível para base64
        if remainder > 0 { padded += String(repeating: "=", count: 4 - remainder) }
        guard let data = Data(base64Encoded: padded), !data.isEmpty,
              let text = String(data: data, encoding: .utf8),
              text.unicodeScalars.allSatisfy(isReadable) else { return s }
        return text.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private static func isBase64Char(_ ch: Character) -> Bool {
        guard ch.isASCII else { return false }
        return ch.isLetter || ch.isNumber || ch == "+" || ch == "/" || ch == "=" || ch == "-" || ch == "_"
    }

    /// Sem caracteres de controle (exceto quebra de linha e tab): bytes aleatórios quase nunca passam.
    private static func isReadable(_ u: Unicode.Scalar) -> Bool {
        if u == "\n" || u == "\r" || u == "\t" { return true }
        return !(u.properties.generalCategory == .control || u.properties.generalCategory == .unassigned
                 || u.properties.generalCategory == .privateUse || u.value == 0xFFFD)
    }
}

extension KeyedDecodingContainer {
    /// 1/0, "1"/"0", true/false, "true"/"false". Qualquer outra coisa: nil.
    func flexibleBool(_ key: Key) -> Bool? {
        if let b = try? decode(Bool.self, forKey: key) { return b }
        if let i = try? decode(Int.self, forKey: key) { return i != 0 }
        if let s = try? decode(String.self, forKey: key) {
            switch s.trimmingCharacters(in: .whitespaces).lowercased() {
            case "1", "true", "yes": return true
            case "0", "false", "no", "": return false
            default: return nil
            }
        }
        return nil
    }
}
