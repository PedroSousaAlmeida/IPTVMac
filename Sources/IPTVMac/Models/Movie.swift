import Foundation

struct Credentials: Codable, Sendable, Equatable {
    var server: URL      // ex: http://meuservidor.com:8080
    var username: String
    var password: String
}

struct VODCategory: Codable, Identifiable, Hashable, Sendable {
    let id: String
    let name: String

    enum CodingKeys: String, CodingKey {
        case id = "category_id"
        case name = "category_name"
    }

    init(id: String, name: String) {
        self.id = id
        self.name = name
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decodeFlexibleString(.id)
        let raw = (try? c.decodeFlexibleString(.name))?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        name = raw.isEmpty ? "Sem nome" : raw
    }
}

/// Filme do catálogo Xtream (`get_vod_streams`).
///
/// O mesmo formato serve para a API e para o cache em disco: `encode(to:)` grava as chaves
/// originais da API, então o cache volta pelo mesmo decoder tolerante.
struct Movie: Codable, Identifiable, Hashable, Sendable {
    let id: Int
    let name: String
    let posterURL: URL?
    let categoryID: String?
    let containerExtension: String?
    /// Nota na escala 0–10, como o servidor manda (geralmente string, ex. "7.239").
    let rating: String?
    /// Nota na escala 0–5 (`rating_5based`). Usada para ordenar.
    let rating5: Double?
    /// Quando o filme entrou no servidor (`added`, timestamp unix).
    let added: Date?
    /// Nome normalizado (sem acento, minúsculo) para busca e ordenação. Calculado no decode,
    /// fora da main thread, para a busca não refazer isso a cada tecla.
    let searchKey: String

    enum CodingKeys: String, CodingKey {
        case id = "stream_id"
        case name
        case posterURL = "stream_icon"
        case categoryID = "category_id"
        case containerExtension = "container_extension"
        case rating
        case rating5 = "rating_5based"
        case added
    }

    init(id: Int, name: String, posterURL: URL? = nil, categoryID: String? = nil,
         containerExtension: String? = nil, rating: String? = nil, rating5: Double? = nil, added: Date? = nil) {
        self.id = id
        self.name = name
        self.posterURL = posterURL
        self.categoryID = categoryID
        self.containerExtension = containerExtension
        self.rating = rating
        self.rating5 = rating5
        self.added = added
        self.searchKey = Movie.normalize(name)
    }

    // Servidores Xtream retornam tipos inconsistentes (número/string/vazio/null).
    // Só `stream_id` é obrigatório; o resto cai para nil/padrão.
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decodeFlexibleInt(.id)

        let rawName = (try? c.decodeFlexibleString(.name))?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        name = rawName.isEmpty ? "Sem título" : rawName
        searchKey = Movie.normalize(name)

        posterURL = (try? c.decode(String.self, forKey: .posterURL))
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .flatMap { $0.isEmpty ? nil : URL(string: $0) }
        categoryID = (try? c.decodeFlexibleString(.categoryID)).flatMap { $0.isEmpty ? nil : $0 }
        // Só alfanumérico: a extensão entra no path da URL do stream.
        containerExtension = (try? c.decode(String.self, forKey: .containerExtension))
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }
            .flatMap { $0.isEmpty || !$0.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber) }) ? nil : $0 }
        rating = (try? c.decodeFlexibleString(.rating)).flatMap { $0.isEmpty ? nil : $0 }
        rating5 = (try? c.decodeFlexibleDouble(.rating5)).flatMap { $0.isFinite ? $0 : nil }
        added = (try? c.decodeFlexibleDouble(.added)).flatMap { $0.isFinite && $0 > 0 && $0 < 1e11 ? Date(timeIntervalSince1970: $0) : nil }
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(id, forKey: .id)
        try c.encode(name, forKey: .name)
        try c.encodeIfPresent(posterURL?.absoluteString, forKey: .posterURL)
        try c.encodeIfPresent(categoryID, forKey: .categoryID)
        try c.encodeIfPresent(containerExtension, forKey: .containerExtension)
        try c.encodeIfPresent(rating, forKey: .rating)
        try c.encodeIfPresent(rating5, forKey: .rating5)
        try c.encodeIfPresent(added.map { String(Int64($0.timeIntervalSince1970)) }, forKey: .added)
    }

    /// Nota 0–10 para exibir. Usa `rating`; se não vier, deriva de `rating_5based`.
    /// Zero é tratado como "sem nota" (servidores usam 0 quando não têm o dado).
    var displayRating: Double? {
        let value = rating.flatMap { Double($0.replacingOccurrences(of: ",", with: ".")) } ?? rating5.map { $0 * 2 }
        guard let value, value.isFinite, value > 0 else { return nil }
        return min(value, 10)
    }

    /// Nota 0–5 para ordenar. Usa `rating_5based`; se não vier, deriva de `rating`.
    var sortRating: Double {
        if let rating5, rating5 > 0 { return rating5 }
        return (displayRating ?? 0) / 2
    }

    /// Minúsculo, sem acentos e sem diferença de largura. Ex.: "AÇÃO Épica" → "acao epica".
    static func normalize(_ text: String) -> String {
        text.folding(options: [.caseInsensitive, .diacriticInsensitive, .widthInsensitive], locale: nil)
            .lowercased()
    }
}

/// Decodifica um array pulando elementos inválidos, em vez de falhar a lista inteira
/// por causa de um único filme malformado.
struct LossyArray<Element: Decodable>: Decodable {
    let elements: [Element]

    init(from decoder: Decoder) throws {
        var c = try decoder.unkeyedContainer()
        var result: [Element] = []
        result.reserveCapacity(c.count ?? 0)
        while !c.isAtEnd {
            if let value = try? c.decode(Element.self) {
                result.append(value)
            } else {
                // Se nem o Skip avançar o cursor, para em vez de entrar em loop.
                guard (try? c.decode(Skip.self)) != nil else { break }
            }
        }
        elements = result
    }

    /// Aceita qualquer valor (objeto, string, null...) sem ler nada: só serve para avançar.
    private struct Skip: Decodable {
        init(from decoder: Decoder) throws {}
    }
}

extension KeyedDecodingContainer {
    func decodeFlexibleInt(_ key: Key) throws -> Int {
        if let v = try? decode(Int.self, forKey: key) { return v }
        if let s = try? decode(String.self, forKey: key),
           let v = Int(s.trimmingCharacters(in: .whitespaces)) { return v }
        if let d = try? decode(Double.self, forKey: key), let v = Int(exactly: d) { return v }
        throw DecodingError.dataCorruptedError(forKey: key, in: self, debugDescription: "Int inválido")
    }

    func decodeFlexibleString(_ key: Key) throws -> String {
        if let s = try? decode(String.self, forKey: key) { return s }
        // Int antes de Double: 7 vira "7", não "7.0".
        if let v = try? decode(Int.self, forKey: key) { return String(v) }
        if let v = try? decode(Double.self, forKey: key) { return String(v) }
        throw DecodingError.dataCorruptedError(forKey: key, in: self, debugDescription: "String inválida")
    }

    func decodeFlexibleDouble(_ key: Key) throws -> Double {
        if let v = try? decode(Double.self, forKey: key) { return v }
        if let s = try? decode(String.self, forKey: key),
           let v = Double(s.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: ",", with: ".")) { return v }
        throw DecodingError.dataCorruptedError(forKey: key, in: self, debugDescription: "Double inválido")
    }
}
