import Foundation

/// Cliente da API Xtream Codes (player_api.php). Só a parte de filmes (VOD).
struct XtreamClient: Sendable {
    let credentials: Credentials
    /// Sessão efêmera: a query leva usuário e senha, então nada de URLCache/cookies em disco.
    private static let session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.urlCache = nil
        config.httpCookieStorage = nil
        config.urlCredentialStorage = nil
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        return URLSession(configuration: config)
    }()
    private var session: URLSession { Self.session }

    func vodCategories() async throws -> [VODCategory] {
        let list: LossyArray<VODCategory> = try await get(action: "get_vod_categories")
        return list.elements
    }

    /// Lista todos os filmes (ou de uma categoria). Pode ter dezenas de milhares de itens:
    /// a decodificação roda fora da main thread porque este método é nonisolated.
    /// Itens malformados são descartados em vez de derrubar a lista inteira.
    /// O app baixa a lista completa (sem categoria) uma vez e filtra localmente (ver `MovieCatalog`).
    func vodStreams(categoryID: String? = nil) async throws -> [Movie] {
        var extra: [URLQueryItem] = []
        if let categoryID { extra.append(.init(name: "category_id", value: categoryID)) }
        let list: LossyArray<Movie> = try await get(action: "get_vod_streams", extra: extra)
        return list.elements
    }

    /// URL de reprodução: {server}/movie/{user}/{pass}/{id}.{ext}
    func streamURL(for movie: Movie) -> URL {
        let ext = movie.containerExtension ?? "mp4"
        return credentials.server
            .appending(component: "movie")
            .appending(component: credentials.username)
            .appending(component: credentials.password)
            .appending(component: "\(movie.id).\(ext)")
    }

    /// Valida login. Retorna erro se o servidor recusar.
    func authenticate() async throws {
        struct Auth: Decodable { struct Info: Decodable { let auth: Int? }; let user_info: Info? }
        let auth: Auth = try await get(action: nil)
        guard auth.user_info?.auth == 1 else { throw XtreamError.invalidLogin }
    }

    private func get<T: Decodable>(action: String?, extra: [URLQueryItem] = []) async throws -> T {
        guard var comps = URLComponents(url: credentials.server.appending(path: "player_api.php"),
                                        resolvingAgainstBaseURL: false) else { throw XtreamError.badStatus }
        var items = [
            URLQueryItem(name: "username", value: credentials.username),
            URLQueryItem(name: "password", value: credentials.password),
        ]
        if let action { items.append(.init(name: "action", value: action)) }
        comps.queryItems = items + extra

        guard let url = comps.url else { throw XtreamError.badStatus }
        let (data, response) = try await session.data(from: url)
        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
            throw XtreamError.badStatus
        }
        return try JSONDecoder().decode(T.self, from: data)
    }
}

enum XtreamError: LocalizedError {
    case invalidLogin, badStatus

    var errorDescription: String? {
        switch self {
        case .invalidLogin: "Usuário ou senha inválidos."
        case .badStatus: "O servidor respondeu com erro."
        }
    }
}
