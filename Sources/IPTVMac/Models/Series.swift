import Foundation

/// Série do catálogo Xtream (`get_series`).
///
/// Como `Movie`, o mesmo formato serve para a API e para o cache em disco: `encode(to:)` grava
/// as chaves originais, e o cache volta pelo mesmo decoder tolerante.
struct Series: Codable, Identifiable, Hashable, Sendable {
    let id: Int
    let name: String
    let posterURL: URL?
    let categoryID: String?
    let rating: String?
    let rating5: Double?
    /// `last_modified`: última mudança no servidor (geralmente episódio novo). Usado em "Recentes".
    let added: Date?
    let plot: String?
    let cast: String?
    let director: String?
    let genre: String?
    /// Ano já validado (1880–2100).
    let year: Int?
    let backdropURL: URL?
    let searchKey: String

    enum CodingKeys: String, CodingKey {
        case id = "series_id"
        case name
        case posterURL = "cover"
        case categoryID = "category_id"
        case rating
        case rating5 = "rating_5based"
        case added = "last_modified"
        case plot, cast, director, genre
        case releaseDate, releaseDateSnake = "release_date", year
        case backdropPath = "backdrop_path"
    }

    init(id: Int, name: String, posterURL: URL? = nil, categoryID: String? = nil, rating: String? = nil,
         rating5: Double? = nil, added: Date? = nil, plot: String? = nil, cast: String? = nil,
         director: String? = nil, genre: String? = nil, year: Int? = nil, backdropURL: URL? = nil) {
        self.id = id
        self.name = name
        self.posterURL = posterURL
        self.categoryID = categoryID
        self.rating = rating
        self.rating5 = rating5
        self.added = added
        self.plot = plot
        self.cast = cast
        self.director = director
        self.genre = genre
        self.year = year
        self.backdropURL = backdropURL
        self.searchKey = Movie.normalize(name)
    }

    /// Só `series_id` é obrigatório; o resto cai para nil/padrão.
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decodeFlexibleInt(.id)

        let rawName = (try? c.decodeFlexibleString(.name))?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        name = rawName.isEmpty ? "Sem título" : rawName
        searchKey = Movie.normalize(name)

        posterURL = c.text(.posterURL).flatMap(MovieInfo.imageURL)
        categoryID = (try? c.decodeFlexibleString(.categoryID)).flatMap { $0.isEmpty ? nil : $0 }
        rating = c.text(.rating)
        rating5 = c.flexibleDouble(.rating5)
        added = c.flexibleDouble(.added).flatMap { $0 > 0 && $0 < 1e11 ? Date(timeIntervalSince1970: $0) : nil }
        plot = c.text(.plot)
        cast = c.text(.cast)
        director = c.text(.director)
        genre = c.text(.genre)
        year = [CodingKeys.releaseDate, .releaseDateSnake, .year].lazy
            .compactMap { c.text($0).flatMap(MovieInfo.year(in:)) }.first

        var backdrops: [String] = []
        if let list = try? c.decode([String?].self, forKey: .backdropPath) {
            backdrops = list.compactMap { $0 }
        } else if let single = c.text(.backdropPath) {
            backdrops = [single]
        }
        backdropURL = backdrops.lazy.compactMap(MovieInfo.imageURL).first
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(id, forKey: .id)
        try c.encode(name, forKey: .name)
        try c.encodeIfPresent(posterURL?.absoluteString, forKey: .posterURL)
        try c.encodeIfPresent(categoryID, forKey: .categoryID)
        try c.encodeIfPresent(rating, forKey: .rating)
        try c.encodeIfPresent(rating5, forKey: .rating5)
        try c.encodeIfPresent(added.map { String(Int64($0.timeIntervalSince1970)) }, forKey: .added)
        try c.encodeIfPresent(plot, forKey: .plot)
        try c.encodeIfPresent(cast, forKey: .cast)
        try c.encodeIfPresent(director, forKey: .director)
        try c.encodeIfPresent(genre, forKey: .genre)
        try c.encodeIfPresent(year.map(String.init), forKey: .year)
        try c.encodeIfPresent(backdropURL.map { [$0.absoluteString] }, forKey: .backdropPath)
    }

    var displayRating: Double? { catalogDisplayRating(rating: rating, rating5: rating5) }

    var sortRating: Double {
        if let rating5, rating5 > 0 { return rating5 }
        return (displayRating ?? 0) / 2
    }
}

extension Series: CatalogItem {
    static var kind: CatalogKind { .series }

    static func fetchCatalog(using client: XtreamClient) async throws -> (categories: [VODCategory], items: [Series]) {
        async let categories = client.seriesCategories()
        async let series = client.series()
        return (try await categories, try await series)
    }
}
