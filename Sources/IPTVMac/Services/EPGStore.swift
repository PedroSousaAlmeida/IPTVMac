import Foundation
import Observation

/// Guia "agora / próximo" dos canais, só para o que está na tela.
///
/// - As linhas pedem com `request(_:)` ao aparecer e `cancel(_:)` ao sair; o player também pede.
/// - No máximo `maxConcurrent` requisições ao mesmo tempo; o resto espera numa fila em que o pedido
///   mais recente sai primeiro (ao rolar rápido, as linhas que acabaram de aparecer vêm antes).
/// - Cache em memória por canal com validade curta (`ttl`). `nowNext(for:at:)` é calculado da lista
///   guardada para a data pedida, então o programa "vira" sozinho, sem rede.
/// - Rede e JSON (inclusive o base64) rodam no `XtreamClient`, fora da main thread.
@MainActor
@Observable
final class EPGStore {
    /// Programas por canal. Ausente = ainda não carregado; vazio = canal sem guia.
    private(set) var listings: [Int: [EPGProgram]] = [:]

    @ObservationIgnored private let client: XtreamClient
    @ObservationIgnored private var fetchedAt: [Int: Date] = [:]
    /// Falhou há pouco: não tenta de novo antes de `retryDelay` (servidor fora não leva martelada).
    @ObservationIgnored private var failedAt: [Int: Date] = [:]
    @ObservationIgnored private var queue: [Int] = []
    @ObservationIgnored private var inFlight: [Int: (token: Int, task: Task<Void, Never>)] = [:]
    /// Cada download tem um número; a resposta só vale se ainda for o download atual do canal
    /// (cancelar e pedir de novo cria outro, e a resposta do antigo é descartada).
    @ObservationIgnored private var nextToken = 0

    let maxConcurrent: Int
    let ttl: TimeInterval
    static let retryDelay: TimeInterval = 60
    /// Quantos programas pedir por canal (agora + alguns próximos).
    static let programsPerChannel = 6
    /// Limite de canais guardados em memória; passando disso, sai o mais antigo.
    static let maxChannels = 1_500

    init(client: XtreamClient, maxConcurrent: Int = 4, ttl: TimeInterval = 5 * 60) {
        self.client = client
        self.maxConcurrent = max(1, maxConcurrent)
        self.ttl = ttl
    }

    // MARK: Leitura (barata, chamada por linha)

    func nowNext(for channelID: Int, at date: Date = .now) -> NowNext? {
        guard let programs = listings[channelID] else { return nil }
        return NowNext(programs: programs, at: date)
    }

    func programs(for channelID: Int) -> [EPGProgram] { listings[channelID] ?? [] }

    // MARK: Pedidos

    /// Pede o guia de um canal. Ignora se já está fresco, na fila ou baixando.
    func request(_ channelID: Int) {
        guard inFlight[channelID] == nil, !isFresh(channelID, now: .now) else { return }
        if let failed = failedAt[channelID], Date.now.timeIntervalSince(failed) < Self.retryDelay { return }
        queue.removeAll { $0 == channelID }
        queue.append(channelID)
        pump()
    }

    /// Como `request`, mas fura a fila e espera terminar (player/OSD do canal atual).
    /// Respeita o cache e o limite de concorrência: se não houver vaga, espera a vez.
    func load(_ channelID: Int) async {
        request(channelID)
        if let index = queue.lastIndex(of: channelID) {
            queue.remove(at: index)
            queue.append(channelID) // o próximo a sair
        }
        // Espera a vez (fila) e depois o download, sem rede na main: só `await`.
        while !Task.isCancelled, queue.contains(channelID) || inFlight[channelID] != nil {
            if let running = inFlight[channelID] {
                await running.task.value
            } else {
                try? await Task.sleep(for: .milliseconds(100))
            }
        }
    }

    /// A linha saiu da tela: tira da fila e cancela o download em curso.
    func cancel(_ channelID: Int) {
        queue.removeAll { $0 == channelID }
        if let running = inFlight.removeValue(forKey: channelID) {
            running.task.cancel()
            pump()
        }
    }

    /// Logout/troca de conta ou saída da seção: cancela tudo o que está pendente.
    func cancelAll() {
        queue.removeAll()
        inFlight.values.forEach { $0.task.cancel() }
        inFlight.removeAll()
    }

    // MARK: Fila

    private func isFresh(_ channelID: Int, now: Date) -> Bool {
        guard let at = fetchedAt[channelID], now.timeIntervalSince(at) < ttl else { return false }
        // Guia acabou dentro do ttl: vale buscar antes. Só se ainda tinha futuro quando chegou
        // (provedor com guia velho voltaria sempre vencido) e no máximo uma vez por `retryDelay`.
        if let last = listings[channelID]?.last, last.end <= now, last.end > at,
           now.timeIntervalSince(at) >= Self.retryDelay {
            return false
        }
        return true
    }

    private func pump() {
        while inFlight.count < maxConcurrent, let id = queue.popLast() {
            start(id)
        }
    }

    private func start(_ channelID: Int) {
        nextToken &+= 1
        let client = client, token = nextToken
        let task = Task { [weak self] in
            let result: Result<[EPGProgram], Error>
            do {
                // nonisolated async: rede + JSON + base64 fora da main thread.
                result = .success(try await client.shortEPG(streamID: channelID, limit: Self.programsPerChannel))
            } catch {
                result = .failure(error)
            }
            self?.finish(channelID, result, token: token)
        }
        inFlight[channelID] = (token, task)
    }

    private func finish(_ channelID: Int, _ result: Result<[EPGProgram], Error>, token: Int) {
        // Cancelado (`cancel`/`cancelAll`): já saiu de `inFlight`, e pode haver outro no lugar.
        guard inFlight[channelID]?.token == token else { return }
        inFlight[channelID] = nil
        switch result {
        case .success(let programs):
            listings[channelID] = programs
            fetchedAt[channelID] = .now
            failedAt[channelID] = nil
            trimIfNeeded()
        case .failure(let error):
            let cancelled = error is CancellationError || (error as? URLError)?.code == .cancelled
            if !cancelled { failedAt[channelID] = .now }
        }
        pump()
    }

    /// Passou do teto: poda em lote até ~80% (a ordenação roda de vez em quando, não a cada
    /// resposta) e aproveita para tirar falhas que já podem ser tentadas de novo.
    private func trimIfNeeded() {
        guard fetchedAt.count > Self.maxChannels else { return }
        let keep = Self.maxChannels * 4 / 5
        let oldest = fetchedAt.sorted { $0.value < $1.value }.prefix(fetchedAt.count - keep)
        for (id, _) in oldest {
            fetchedAt[id] = nil
            listings[id] = nil
        }
        let now = Date.now
        failedAt = failedAt.filter { now.timeIntervalSince($0.value) < Self.retryDelay }
    }
}
