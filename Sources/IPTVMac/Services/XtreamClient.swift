import Foundation

/// Cliente da API Xtream Codes (player_api.php): filmes (VOD) e séries.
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

    /// Detalhes de um filme (sinopse, elenco, backdrop...). Resposta sem dados vira `MovieInfo.empty`.
    /// Decodifica fora da main thread (método nonisolated).
    func vodInfo(id: Int) async throws -> MovieInfo {
        let response: VODInfoResponse = try await get(action: "get_vod_info",
                                                      extra: [.init(name: "vod_id", value: String(id))])
        return response.info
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

    // MARK: Séries

    func seriesCategories() async throws -> [VODCategory] {
        let list: LossyArray<VODCategory> = try await get(action: "get_series_categories")
        return list.elements
    }

    /// Lista completa de séries (uma requisição; filtro de categoria é local, como nos filmes).
    func series() async throws -> [Series] {
        let list: LossyArray<Series> = try await get(action: "get_series")
        return list.elements
    }

    /// Infos + temporadas + episódios. Decodifica fora da main thread (método nonisolated).
    func seriesInfo(id: Int) async throws -> SeriesInfo {
        try await get(action: "get_series_info", extra: [.init(name: "series_id", value: String(id))])
    }

    /// URL do episódio: {server}/series/{user}/{pass}/{episode_id}.{ext}
    func streamURL(for episode: Episode) -> URL {
        let ext = episode.containerExtension ?? "mp4"
        return credentials.server
            .appending(component: "series")
            .appending(component: credentials.username)
            .appending(component: credentials.password)
            .appending(component: "\(episode.id).\(ext)")
    }

    // MARK: TV ao vivo

    func liveCategories() async throws -> [VODCategory] {
        let list: LossyArray<VODCategory> = try await get(action: "get_live_categories")
        return list.elements
    }

    /// Lista completa de canais (uma requisição; filtro de categoria é local). Pode ter milhares de itens.
    func liveStreams() async throws -> [LiveChannel] {
        let list: LossyArray<LiveChannel> = try await get(action: "get_live_streams")
        return list.elements
    }

    /// Guia curto de um canal (agora + próximos). Título/descrição já decodificados do base64.
    func shortEPG(streamID: Int, limit: Int = 4) async throws -> [EPGProgram] {
        let response: ShortEPGResponse = try await get(action: "get_short_epg", extra: [
            .init(name: "stream_id", value: String(streamID)),
            .init(name: "limit", value: String(min(max(limit, 1), 50))),
        ])
        return response.programs
    }

    /// URL do canal: {server}/live/{user}/{pass}/{stream_id}.ts (ou .m3u8).
    func liveStreamURL(for channel: LiveChannel, format: LiveFormat = .ts) -> URL {
        credentials.server
            .appending(component: "live")
            .appending(component: credentials.username)
            .appending(component: credentials.password)
            .appending(component: "\(channel.id).\(format.rawValue)")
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
