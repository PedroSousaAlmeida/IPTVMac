import Foundation

/// Cache em memória dos detalhes já abertos (`get_vod_info` / `get_series_info`), um por conta:
/// vive junto da biblioteca. Rede e JSON rodam no `XtreamClient` (nonisolated); aqui só fica o dicionário.
@MainActor
final class DetailStore<Value: Sendable> {
    private let fetch: @Sendable (Int) async throws -> Value
    private var cache: [Int: Value] = [:]
    /// Ordem de uso, para descartar os mais antigos quando passar do limite.
    private var order: [Int] = []
    private let limit: Int

    init(limit: Int, fetch: @escaping @Sendable (Int) async throws -> Value) {
        self.limit = limit
        self.fetch = fetch
    }

    func cached(_ id: Int) -> Value? { cache[id] }

    func info(for id: Int) async throws -> Value {
        if let hit = cache[id] { touch(id); return hit }
        let value = try await fetch(id)
        cache[id] = value // guarda mesmo se quem pediu já saiu da tela: reabrir fica instantâneo
        touch(id)
        return value
    }

    private func touch(_ id: Int) {
        order.removeAll { $0 == id }
        order.append(id)
        while order.count > limit { cache[order.removeFirst()] = nil }
    }
}

typealias MovieInfoStore = DetailStore<MovieInfo>
typealias SeriesInfoStore = DetailStore<SeriesInfo>

extension DetailStore where Value == MovieInfo {
    convenience init(client: XtreamClient) {
        self.init(limit: 300) { try await client.vodInfo(id: $0) }
    }
}

extension DetailStore where Value == SeriesInfo {
    /// Limite menor: cada série carrega a lista inteira de episódios.
    convenience init(client: XtreamClient) {
        self.init(limit: 60) { try await client.seriesInfo(id: $0) }
    }
}
