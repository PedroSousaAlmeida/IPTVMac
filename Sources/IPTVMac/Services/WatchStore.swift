import Foundation
import Observation

/// O que o player precisa para gravar o progresso de um vídeo (nada de URL aqui).
struct WatchContext: Sendable {
    let key: WatchKey
    /// Título salvo no histórico (ex.: "Dark · T1E3 · Começo").
    let title: String
    let posterURL: URL?
    let seriesID: Int?
    /// Onde retomar; nil começa do início.
    var startAt: Double?
}

/// Estado de UI do histórico ("Continuar assistindo" / "Já vi") de uma conta.
///
/// O SQLite fica todo no actor `WatchHistory` (fora da main thread). Aqui só existe o mapa em
/// memória, carregado de uma vez com `all()` e recarregado quando o player fecha ou depois de
/// uma ação manual: as capas consultam o dicionário, nunca o banco.
@MainActor
@Observable
final class WatchStore {
    private(set) var progress: [WatchKey: WatchProgress] = [:]
    private(set) var continueWatching: [WatchProgress] = []
    /// Episódio mais recente com progresso, por série (barrinha na capa da série).
    private(set) var latestBySeries: [Int: WatchProgress] = [:]
    /// "Assistidos recentemente" (consulta própria no SQLite): filmes, e um episódio por série.
    private(set) var recentMovies: [WatchProgress] = []
    private(set) var recentSeries: [WatchProgress] = []

    @ObservationIgnored let history: WatchHistory
    /// Escritas em fila: o `reload` espera a última, para nunca ler antes de gravar.
    @ObservationIgnored private var lastWrite: Task<Void, Never>?
    @ObservationIgnored private var reloadTask: Task<Void, Never>?

    init(accountKey: String, directory: URL? = nil) {
        history = WatchHistory(accountKey: accountKey, directory: directory)
    }

    // MARK: Leitura (memória)

    func progress(for key: WatchKey) -> WatchProgress? { progress[key] }

    /// Para a capa: filme → o próprio progresso; série → o episódio em andamento (sem selo de visto).
    func badge<Item: CatalogItem>(for item: Item) -> WatchProgress? {
        switch Item.kind.section {
        case .movies:
            return progress[WatchKey(kind: .movie, id: item.id)]
        case .series:
            guard var latest = latestBySeries[item.id], latest.isResumable else { return nil }
            latest.watched = false
            return latest
        case .live:
            return nil // ao vivo não entra no histórico
        }
    }

    func continueItems(for section: LibrarySection) -> [WatchProgress] {
        let kind: WatchKind
        switch section {
        case .movies: kind = .movie
        case .series: kind = .episode
        case .live: return []
        }
        return continueWatching.filter { $0.key.kind == kind }
    }

    /// Ids do catálogo em "Assistidos recentemente", mais recente primeiro (filme: o filme; série: a série).
    func recentIDs(for section: LibrarySection) -> [Int] {
        switch section {
        case .movies: recentMovies.map(\.key.id)
        case .series: recentSeries.compactMap(\.seriesID)
        case .live: []
        }
    }

    // MARK: Escrita (no actor, em fila)

    /// Progresso do player. Não mexe no mapa (a grade está escondida atrás do player):
    /// o `reload` ao fechar atualiza tudo de uma vez.
    func record(_ context: WatchContext, position: Double, duration: Double) {
        let history = history
        enqueue {
            await history.record(context.key, title: context.title, posterURL: context.posterURL,
                                 seriesID: context.seriesID, position: position, duration: duration)
        }
    }

    func setWatched(_ key: WatchKey, _ watched: Bool, title: String, posterURL: URL?, seriesID: Int?) {
        let history = history
        enqueue { await history.setWatched(key, watched, title: title, posterURL: posterURL, seriesID: seriesID) }
        reload()
    }

    func setWatched(_ movie: Movie, _ watched: Bool) {
        setWatched(WatchKey(kind: .movie, id: movie.id), watched, title: movie.name,
                   posterURL: movie.posterURL, seriesID: nil)
    }

    /// Tira da faixa "Continuar assistindo". Para série, limpa todos os episódios em andamento dela.
    func removeFromContinue(_ item: WatchProgress) {
        if let series = item.seriesID {
            removeFromContinue(seriesID: series)
        } else {
            let history = history, key = item.key
            enqueue { await history.remove(key) }
            reload()
        }
    }

    func removeFromContinue(seriesID: Int) {
        let history = history
        enqueue { await history.removeUnwatched(seriesID: seriesID) }
        reload()
    }

    /// Tira de "Assistidos recentemente" (filme pelo id, série pelo id da série) sem apagar o progresso.
    func removeFromRecent<Item: CatalogItem>(_ item: Item) {
        // Some da lista na hora; o banco confirma no `reload`.
        switch Item.kind.section {
        case .movies: recentMovies.removeAll { $0.key == WatchKey(kind: .movie, id: item.id) }
        case .series: recentSeries.removeAll { $0.seriesID == item.id }
        case .live: return
        }
        let history = history, kind = Item.kind.favoritesKind, id = item.id
        enqueue { await history.hideFromRecent(kind: kind, id: id) }
        reload()
    }

    /// Recarrega o mapa e a faixa (depois das escritas pendentes).
    func reload() {
        reloadTask?.cancel()
        let pending = lastWrite, history = history
        reloadTask = Task { [weak self] in
            await pending?.value
            let all = await history.all()
            let recentMovies = await history.recent(kind: .movie)
            let recentSeries = await history.recent(kind: .episode)
            // Calculado do mesmo `all`: filmes e séries com limite próprio, e a série segue a
            // mesma regra de `latestBySeries` (nunca mostra um episódio velho atrás de um visto).
            let next = WatchHistory.continueWatching(from: all)
            guard !Task.isCancelled, let self else { return }
            self.progress = all
            self.continueWatching = next
            var latest: [Int: WatchProgress] = [:]
            for p in all.values {
                guard let series = p.seriesID else { continue }
                if let current = latest[series], current.updatedAt >= p.updatedAt { continue }
                latest[series] = p
            }
            self.latestBySeries = latest
            if self.recentMovies != recentMovies { self.recentMovies = recentMovies }
            if self.recentSeries != recentSeries { self.recentSeries = recentSeries }
        }
    }

    private func enqueue(_ work: @escaping @Sendable () async -> Void) {
        let previous = lastWrite
        lastWrite = Task {
            await previous?.value
            await work()
        }
    }
}
