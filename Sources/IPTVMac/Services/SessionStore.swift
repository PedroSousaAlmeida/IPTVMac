import Foundation
import Observation

@MainActor
@Observable
final class SessionStore {
    /// Fase da sessão. Começa em `.loading`: a janela abre na hora e o Keychain é lido fora da
    /// main thread (o macOS pode pedir permissão do Keychain e segurar a leitura por minutos).
    enum Phase: Equatable {
        case loading
        case loggedOut
        case loggedIn
    }

    /// "Lista X indisponível, usando Y". Só ids: os nomes vêm das listas (renomear atualiza o aviso).
    struct FailoverNotice: Equatable, Sendable {
        let unavailableID: String
        let usingID: String
        /// A lista que o usuário escolheu (o botão "Voltar para…").
        let preferredID: String
        /// A preferida respondeu de novo na checagem periódica (o app nunca volta sozinho).
        var preferredIsBack = false
        /// Fechado pelo usuário. A checagem continua: se a preferida voltar, o aviso reaparece.
        var isHidden = false
    }

    /// Chave do UserDefaults da preferência "trocar de lista sozinho quando a atual cair" (padrão: ligado).
    static let failoverDefaultsKey = "lists.failover"

    private(set) var phase: Phase = .loading
    private(set) var client: XtreamClient?
    /// Listas guardadas (ordem = prioridade) e a preferida. Fonte: Keychain.
    private(set) var snapshot = ListsSnapshot()
    /// A lista em uso. Pode ser diferente da preferida enquanto o failover está ativo.
    private(set) var activeListID: String?
    private(set) var failoverNotice: FailoverNotice?
    /// Nenhuma lista respondeu: tela de erro com "Tentar de novo".
    private(set) var allListsDown = false
    /// Testando listas (failover ou "Tentar de novo").
    private(set) var isCheckingLists = false
    /// Dados da conta (status, validade, conexões). Buscado pelo app; nil até a primeira resposta.
    private(set) var account: AccountDetails?
    private(set) var accountError: LoginError?
    private(set) var isLoadingAccount = false
    /// Sobe 1 a cada "Atualizar agora" nas Configurações; as telas de catálogo observam e recarregam.
    private(set) var catalogRefreshRequest = 0
    /// Algum vídeo tocando. O failover automático espera o player fechar (nunca troca no meio do vídeo).
    var isPlaybackActive = false {
        didSet { if oldValue, !isPlaybackActive { runDeferredFailover() } }
    }

    var lists: [SavedList] { snapshot.lists }
    var activeList: SavedList? { snapshot.list(activeListID) }
    func list(_ id: String?) -> SavedList? { snapshot.list(id) }

    @ObservationIgnored private let repository: ListsRepository
    @ObservationIgnored private let prober: any ListProbing
    /// Validação completa ao adicionar (login + status). Injetável nos testes.
    @ObservationIgnored private let verify: @Sendable (Credentials) async throws -> AccountDetails
    /// De quanto em quanto tempo a preferida é testada de novo durante o failover.
    @ObservationIgnored var recheckInterval: Duration = .seconds(600)
    @ObservationIgnored var isFailoverEnabled: @MainActor () -> Bool = {
        UserDefaults.standard.object(forKey: SessionStore.failoverDefaultsKey) as? Bool ?? true
    }

    @ObservationIgnored private var restoreTask: Task<Void, Never>?
    @ObservationIgnored private var accountTask: Task<Void, Never>?
    /// Gravações do Keychain em fila (nunca em paralelo nem fora de ordem).
    @ObservationIgnored private var saveTask: Task<Bool, Never>?
    @ObservationIgnored private var checkTask: Task<Void, Never>?
    /// Geração de `checkTask`/`failoverTask`: uma task cancelada que termina depois nunca apaga a nova.
    @ObservationIgnored private var checkGeneration = 0
    @ObservationIgnored private var failoverGeneration = 0
    @ObservationIgnored private var lastCheck: ContinuousClock.Instant?
    @ObservationIgnored private var failoverTask: Task<Void, Never>?
    @ObservationIgnored private var recheckTask: Task<Void, Never>?
    /// Lista que falhou enquanto um vídeo tocava: o failover roda quando o player fechar.
    @ObservationIgnored private var deferredFailureID: String?

    init(repository: ListsRepository = .keychain, prober: any ListProbing = XtreamListProber(),
         verify: @escaping @Sendable (Credentials) async throws -> AccountDetails = { try await SessionStore.verifyAccount($0) }) {
        self.repository = repository
        self.prober = prober
        self.verify = verify
    }

    /// Chamar quando a janela aparece. Lê o Keychain fora da main thread (migrando a conta única
    /// antiga) e abre a lista preferida na hora, com o cache dela; a disponibilidade é testada em
    /// seguida, em background.
    func restore() {
        guard phase == .loading, restoreTask == nil else { return }
        let repository = repository
        restoreTask = Task {
            let loaded = await Task.detached(priority: .userInitiated) { repository.load() }.value
            // Se o usuário fez login enquanto a leitura esperava, não sobrescreve.
            guard phase == .loading else { return }
            snapshot = loaded
            guard let first = loaded.list(loaded.selectedID) ?? loaded.lists.first else {
                phase = .loggedOut
                return
            }
            activate(first)
            phase = .loggedIn
            checkActiveList()
        }
    }

    // MARK: - Adicionar, trocar, renomear, remover, reordenar

    /// Tela de login (nenhuma lista guardada): valida, guarda e abre.
    func login(_ credentials: Credentials) async throws {
        try await addList(credentials, name: nil, activate: true)
    }

    /// Valida as credenciais (login + status da conta) e guarda no Keychain. Servidor + usuário já
    /// guardados atualizam a senha (e o nome, se veio). `activate`: passa a usar esta lista.
    /// Lança `LoginError` com mensagens prontas para a UI, ou `CancellationError`.
    @discardableResult
    func addList(_ credentials: Credentials, name: String?, activate: Bool = false) async throws -> String {
        let details = try await verify(credentials)
        var next = snapshot
        let id = next.upsert(credentials, name: name)
        if activate { next.select(id) }
        guard await persist(next).value else { throw LoginError.keychain }
        // Aplica de novo sobre o estado atual (pode ter mudado durante a gravação); upsert é idempotente.
        var current = snapshot
        current.upsert(credentials, name: name)
        if activate { current.select(id) }
        if current != next { persist(current) }
        snapshot = current
        restoreTask?.cancel()

        if activate || phase != .loggedIn || client == nil, let list = snapshot.list(id) {
            clearFailover()
            self.activate(list)
            account = details
            phase = .loggedIn
        } else if id == activeListID, let list = snapshot.list(id) {
            // Senha nova da lista em uso: o cliente passa a usar a nova.
            self.activate(list)
            account = details
        }
        return id
    }

    /// Troca manual (seletor da sidebar, "Voltar para…"): vira a preferida e abre com o cache dela.
    func selectList(_ id: String) {
        guard let list = snapshot.list(id) else { return }
        if snapshot.selectedID != id {
            snapshot.select(id)
            persist(snapshot)
        }
        clearFailover()
        if id != activeListID { activate(list) }
        checkActiveList(force: true)
    }

    func returnToPreferred() {
        guard let notice = failoverNotice else { return }
        selectList(notice.preferredID)
    }

    func dismissFailoverNotice() {
        failoverNotice?.isHidden = true
    }

    func renameList(_ id: String, to name: String) {
        let before = snapshot
        snapshot.rename(id, to: name)
        if snapshot != before { persist(snapshot) }
    }

    func moveLists(fromOffsets source: IndexSet, toOffset destination: Int) {
        let before = snapshot
        snapshot.move(fromOffsets: source, toOffset: destination)
        if snapshot != before { persist(snapshot) }
    }

    /// Remove a lista. `deleteData`: apaga também histórico/favoritos e o cache do catálogo dela.
    /// Remover a lista em uso abre a preferida que sobrou; remover a última volta para o login.
    func removeList(_ id: String, deleteData: Bool) {
        guard let removed = snapshot.list(id) else { return }
        let wasActive = id == activeListID
        snapshot.remove(id)
        // Em failover, tirar a preferida torna a lista em uso a nova preferida (nada muda na tela).
        if !wasActive, let active = activeListID, failoverNotice?.preferredID == id { snapshot.select(active) }
        let save = persist(snapshot)
        if deleteData {
            let credentials = removed.credentials, key = removed.id
            Task.detached(priority: .utility) {
                _ = await save.value
                LibraryStorage.deleteCatalog(for: credentials)
                WatchHistory.deleteFiles(accountKey: key)
            }
        }
        if let notice = failoverNotice, [notice.unavailableID, notice.usingID, notice.preferredID].contains(id) {
            clearFailover()
        }
        guard wasActive else { return }
        if let next = snapshot.list(snapshot.selectedID) {
            clearFailover()
            activate(next)
            checkActiveList(force: true)
        } else {
            clearFailover()
            allListsDown = false
            client = nil
            activeListID = nil
            resetAccount()
            phase = .loggedOut
        }
    }

    /// Pede às telas de catálogo que baixem a lista de novo.
    func requestCatalogRefresh() {
        catalogRefreshRequest &+= 1
    }

    // MARK: - Failover

    /// Um catálogo da lista em uso falhou ao atualizar. Confirma com a consulta leve à conta
    /// (pode ter sido só uma action com problema) e, se a lista caiu mesmo, troca.
    func reportFailure(of credentials: Credentials) {
        guard client?.credentials == credentials else { return }
        checkActiveList()
    }

    /// Consulta leve à lista em uso. Falha que indica lista fora do ar → failover.
    /// Sem `force`, no máximo uma vez a cada 20 s (vários catálogos falhando juntos contam uma vez).
    func checkActiveList(force: Bool = false) {
        guard let list = activeList else { return }
        if !force, checkTask != nil { return }
        if !force, let lastCheck, ContinuousClock.now - lastCheck < .seconds(20) { return }
        lastCheck = .now
        checkTask?.cancel()
        checkGeneration &+= 1
        let prober = prober, generation = checkGeneration
        checkTask = Task {
            let result = await prober.probe(list.credentials)
            guard !Task.isCancelled, generation == checkGeneration else { return }
            checkTask = nil
            guard activeListID == list.id else { return }
            switch result {
            case .success(let details):
                account = details
                accountError = nil
            case .failure(let error):
                accountError = error
                handleFailure(of: list.id, error: error)
            }
        }
    }

    /// Tela "nenhuma lista respondeu": testa todas de novo, a preferida primeiro.
    func retryAllLists() {
        guard !isCheckingLists else { return }
        runFailover(candidates: snapshot.preferredFirst(), unavailableID: snapshot.selectedID, expectedActive: activeListID)
    }

    /// Fecha a tela de erro e fica na lista atual (com o catálogo salvo).
    func dismissOutage() {
        allListsDown = false
    }

    private func handleFailure(of listID: String, error: LoginError) {
        guard listID == activeListID, isFailoverEnabled(), Failover.shouldFailOver(error) else { return }
        if isPlaybackActive {
            deferredFailureID = listID
            return
        }
        runFailover(candidates: snapshot.failoverCandidates(excluding: listID), unavailableID: listID,
                    expectedActive: listID)
    }

    private func runDeferredFailover() {
        guard let id = deferredFailureID else { return }
        deferredFailureID = nil
        guard id == activeListID, isFailoverEnabled() else { return }
        runFailover(candidates: snapshot.failoverCandidates(excluding: id), unavailableID: id, expectedActive: id)
    }

    private func runFailover(candidates: [SavedList], unavailableID: String?, expectedActive: String?) {
        guard failoverTask == nil else { return }
        isCheckingLists = true
        failoverGeneration &+= 1
        let prober = prober, generation = failoverGeneration
        failoverTask = Task {
            let found = await Failover.firstAvailable(candidates, prober: prober)
            guard generation == failoverGeneration else { return }
            failoverTask = nil
            isCheckingLists = false
            // Troca manual no meio do teste: a escolha do usuário vale.
            guard !Task.isCancelled, activeListID == expectedActive else { return }
            guard let found else {
                allListsDown = true
                return
            }
            allListsDown = false
            if found.list.id != activeListID { activate(found.list) }
            account = found.details
            accountError = nil
            if let preferred = snapshot.selectedID, found.list.id != preferred {
                failoverNotice = FailoverNotice(unavailableID: unavailableID ?? preferred, usingID: found.list.id,
                                                preferredID: preferred)
                startRecheck(preferredID: preferred)
            } else {
                clearFailover()
            }
        }
    }

    /// Durante o failover, testa a preferida de tempos em tempos. Se voltar, só avisa.
    private func startRecheck(preferredID: String) {
        recheckTask?.cancel()
        let prober = prober, interval = recheckInterval
        recheckTask = Task {
            while !Task.isCancelled {
                try? await Task.sleep(for: interval)
                guard !Task.isCancelled, failoverNotice?.preferredID == preferredID,
                      let preferred = snapshot.list(preferredID) else { return }
                if case .success = await prober.probe(preferred.credentials) {
                    guard !Task.isCancelled, failoverNotice?.preferredID == preferredID else { return }
                    failoverNotice?.preferredIsBack = true
                    failoverNotice?.isHidden = false
                    return
                }
            }
        }
    }

    private func clearFailover() {
        failoverNotice = nil
        recheckTask?.cancel()
        recheckTask = nil
        failoverTask?.cancel()
        failoverTask = nil
        failoverGeneration &+= 1
        isCheckingLists = false
        deferredFailureID = nil
        allListsDown = false
    }

    // MARK: - Internos

    /// Passa a usar a lista (o `MoviesView` recria a biblioteca ao ver credenciais novas: as cargas
    /// da anterior são canceladas e a nova abre com o próprio cache).
    private func activate(_ list: SavedList) {
        activeListID = list.id
        if client?.credentials != list.credentials {
            client = XtreamClient(credentials: list.credentials)
            resetAccount()
        }
    }

    private func resetAccount() {
        accountTask?.cancel()
        accountTask = nil
        checkTask?.cancel()
        checkTask = nil
        checkGeneration &+= 1
        account = nil
        accountError = nil
        isLoadingAccount = false
    }

    /// Grava no Keychain fora da main thread, em fila. O resultado diz se deu certo.
    @discardableResult
    private func persist(_ snapshot: ListsSnapshot) -> Task<Bool, Never> {
        let repository = repository, previous = saveTask
        let task = Task.detached(priority: .userInitiated) { () -> Bool in
            _ = await previous?.value
            do { try repository.save(snapshot); return true } catch { return false }
        }
        saveTask = task
        return task
    }

    /// Espera as gravações pendentes (testes).
    func waitForPendingSaves() async {
        _ = await saveTask?.value
    }

    /// Busca status/validade/conexões da conta atual (aba Conta das Configurações).
    func refreshAccount() {
        guard let credentials = client?.credentials, !isLoadingAccount else { return }
        isLoadingAccount = true
        accountTask = Task {
            defer { if client?.credentials == credentials { isLoadingAccount = false } }
            do {
                let details = try await Self.fetchAccount(credentials)
                guard client?.credentials == credentials else { return }
                account = details
                accountError = nil
            } catch is CancellationError {
            } catch let error as LoginError {
                guard client?.credentials == credentials else { return }
                accountError = error
            } catch {
                guard client?.credentials == credentials else { return }
                accountError = .serverUnreachable
            }
        }
    }

    // MARK: - Verificação da conta (fora da main thread)

    /// Sessão própria do login: timeout curto (o padrão é 60s, longo demais para uma tela de login)
    /// e efêmera, para a URL com senha não parar em cache/cookies em disco.
    /// Teste de disponibilidade do failover: ainda mais curto (várias listas em fila).
    nonisolated static let probeSession: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 8
        config.timeoutIntervalForResource = 12
        config.waitsForConnectivity = false
        config.urlCache = nil
        config.httpCookieStorage = nil
        config.urlCredentialStorage = nil
        return URLSession(configuration: config)
    }()

    nonisolated static let loginSession: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 15
        config.timeoutIntervalForResource = 30
        config.waitsForConnectivity = false
        config.urlCache = nil
        return URLSession(configuration: config)
    }()

    /// `nonisolated async`: roda fora da main thread (rede + JSON).
    /// Nunca inclui a URL nos erros: ela contém a senha.
    nonisolated static func verifyAccount(_ credentials: Credentials,
                                          session: URLSession = loginSession) async throws -> AccountDetails {
        let account = try await fetchAccountResponse(credentials, session: session)
        try account.validate(now: .now)
        return account.details
    }

    /// Como `verifyAccount`, mas sem recusar conta expirada/inativa: a aba Conta mostra o status.
    private nonisolated static func fetchAccount(_ credentials: Credentials) async throws -> AccountDetails {
        let account = try await fetchAccountResponse(credentials)
        guard let info = account.userInfo, info.auth else { throw LoginError.invalidLogin }
        return account.details
    }

    private nonisolated static func fetchAccountResponse(_ credentials: Credentials,
                                                         session: URLSession = loginSession) async throws -> AccountResponse {
        var comps = URLComponents(url: credentials.server.appending(path: "player_api.php"),
                                  resolvingAgainstBaseURL: false)
        comps?.queryItems = [
            URLQueryItem(name: "username", value: credentials.username),
            URLQueryItem(name: "password", value: credentials.password),
        ]
        guard let url = comps?.url else { throw LoginError.invalidURL }

        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(from: url)
        } catch let error as URLError {
            if error.code == .cancelled { throw CancellationError() }
            throw LoginError(urlError: error)
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw LoginError.serverUnreachable
        }

        guard let http = response as? HTTPURLResponse else { throw LoginError.unexpectedResponse }
        switch http.statusCode {
        case 200..<300: break
        case 401, 403: throw LoginError.invalidLogin
        case 404: throw LoginError.unexpectedResponse
        default: throw LoginError.serverError(http.statusCode)
        }

        do {
            return try JSONDecoder().decode(AccountResponse.self, from: data)
        } catch {
            throw LoginError.unexpectedResponse
        }
    }
}

// MARK: - Resposta de login (decoder tolerante)

/// `player_api.php` sem action. Servidores variam: `auth` pode vir 1, "1" ou true;
/// `exp_date` pode ser "1799277215", número ou null; com login inválido alguns mandam `user_info: []`.
struct AccountResponse: Decodable, Sendable {
    struct UserInfo: Sendable {
        var auth: Bool
        var status: String?
        var expiresAt: Date?
        var createdAt: Date?
        var isTrial: Bool?
        var activeConnections: Int?
        var maxConnections: Int?
    }

    var userInfo: UserInfo?

    /// Resumo para a UI (sem nada sensível).
    var details: AccountDetails {
        AccountDetails(status: userInfo?.status, expiresAt: userInfo?.expiresAt, createdAt: userInfo?.createdAt,
                       isTrial: userInfo?.isTrial, activeConnections: userInfo?.activeConnections,
                       maxConnections: userInfo?.maxConnections)
    }

    private enum Keys: String, CodingKey { case user_info }
    private enum InfoKeys: String, CodingKey {
        case auth, status, exp_date, created_at, is_trial, active_cons, max_connections
    }

    init(from decoder: Decoder) throws {
        let root = try decoder.container(keyedBy: Keys.self)
        // JSON sem user_info nenhum: não é um servidor Xtream (vira unexpectedResponse).
        guard root.contains(.user_info) else {
            throw DecodingError.keyNotFound(Keys.user_info, .init(codingPath: [], debugDescription: "sem user_info"))
        }
        guard let info = try? root.nestedContainer(keyedBy: InfoKeys.self, forKey: .user_info) else {
            // Sem user_info utilizável: é login recusado (o servidor respondeu JSON, mas sem conta).
            userInfo = nil
            return
        }
        let auth = Self.loose(info, .auth).map { $0 == "1" || $0.lowercased() == "true" } ?? false
        let status = Self.loose(info, .status)
        userInfo = UserInfo(auth: auth, status: status,
                            expiresAt: Self.date(info, .exp_date),
                            createdAt: Self.date(info, .created_at),
                            isTrial: Self.loose(info, .is_trial).map { $0 == "1" || $0.lowercased() == "true" },
                            activeConnections: Self.count(info, .active_cons),
                            maxConnections: Self.count(info, .max_connections))
    }

    /// Timestamp Unix em segundos, numa faixa sensata (1970 < t < ano ~5000).
    private static func date(_ c: KeyedDecodingContainer<InfoKeys>, _ key: InfoKeys) -> Date? {
        guard let t = loose(c, key).flatMap(TimeInterval.init), t.isFinite, t > 0, t < 1e11 else { return nil }
        return Date(timeIntervalSince1970: t)
    }

    /// Contagem pequena e não negativa (conexões).
    private static func count(_ c: KeyedDecodingContainer<InfoKeys>, _ key: InfoKeys) -> Int? {
        guard let n = loose(c, key).flatMap(Int.init), (0...10_000).contains(n) else { return nil }
        return n
    }

    func validate(now: Date) throws {
        guard let info = userInfo, info.auth else { throw LoginError.invalidLogin }
        if let status = info.status, status.lowercased() != "active" {
            if status.lowercased() == "expired" { throw LoginError.accountExpired(info.expiresAt) }
            throw LoginError.accountInactive(status)
        }
        if let exp = info.expiresAt, exp < now { throw LoginError.accountExpired(exp) }
    }

    /// Lê String, Int, Double ou Bool como String; "" e null viram nil.
    private static func loose(_ c: KeyedDecodingContainer<InfoKeys>, _ key: InfoKeys) -> String? {
        var value: String?
        if let s = try? c.decodeIfPresent(String.self, forKey: key) {
            value = s
        } else if let i = try? c.decodeIfPresent(Int.self, forKey: key) {
            value = String(i)
        } else if let d = try? c.decodeIfPresent(Double.self, forKey: key), d.isFinite, abs(d) < 1e15 {
            value = String(Int(d))
        } else if let b = try? c.decodeIfPresent(Bool.self, forKey: key) {
            value = b ? "1" : "0"
        }
        guard let trimmed = value?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty else {
            return nil
        }
        return trimmed
    }
}

/// O que a aba Conta mostra. Sem servidor/usuário/senha: esses vêm das credenciais.
struct AccountDetails: Equatable, Sendable {
    var status: String?
    var expiresAt: Date?
    var createdAt: Date?
    var isTrial: Bool?
    var activeConnections: Int?
    var maxConnections: Int?
}

// MARK: - Erros de login

/// Erros da tela de login, já com texto em português para o usuário.
/// Nunca carregam URL nem senha.
enum LoginError: LocalizedError, Equatable, Sendable {
    case invalidURL
    case offline
    case timeout
    case hostNotFound
    case serverUnreachable
    case secureConnectionFailed
    case serverError(Int)
    case unexpectedResponse
    case invalidLogin
    case accountExpired(Date?)
    case accountInactive(String)
    case keychain

    init(urlError: URLError) {
        switch urlError.code {
        case .notConnectedToInternet, .networkConnectionLost, .dataNotAllowed, .internationalRoamingOff:
            self = .offline
        case .timedOut:
            self = .timeout
        case .cannotFindHost, .dnsLookupFailed:
            self = .hostNotFound
        case .secureConnectionFailed, .serverCertificateUntrusted, .serverCertificateHasBadDate,
             .serverCertificateNotYetValid, .serverCertificateHasUnknownRoot, .clientCertificateRejected:
            self = .secureConnectionFailed
        case .badURL, .unsupportedURL:
            self = .invalidURL
        case .badServerResponse, .cannotParseResponse, .cannotDecodeContentData, .cannotDecodeRawData:
            self = .unexpectedResponse
        default:
            self = .serverUnreachable
        }
    }

    var errorDescription: String? {
        switch self {
        case .invalidURL: "Endereço inválido"
        case .offline: "Sem conexão com a internet"
        case .timeout: "O servidor demorou demais para responder"
        case .hostNotFound: "Servidor não encontrado"
        case .serverUnreachable: "Não foi possível conectar ao servidor"
        case .secureConnectionFailed: "Falha na conexão segura (HTTPS)"
        case .serverError(let code): "O servidor está com problemas (erro \(code))"
        case .unexpectedResponse: "Resposta inesperada do servidor"
        case .invalidLogin: "Usuário ou senha incorretos"
        case .accountExpired(let date):
            if let date { "Sua assinatura expirou em \(date.formatted(date: .abbreviated, time: .omitted))" }
            else { "Sua assinatura expirou" }
        case .accountInactive(let status):
            switch status.lowercased() {
            case "banned": "Conta bloqueada pelo provedor"
            case "disabled": "Conta desativada pelo provedor"
            default: "Conta inativa (status: \(status))"
            }
        case .keychain: "Não foi possível salvar o login no Keychain"
        }
    }

    var recoverySuggestion: String? {
        switch self {
        case .invalidURL: "Confira o link. Exemplo: http://servidor.com:8080"
        case .offline: "Verifique o Wi-Fi ou o cabo de rede e tente de novo."
        case .timeout: "Ele pode estar sobrecarregado. Tente de novo em instantes."
        case .hostNotFound: "Confira se o endereço foi digitado certo."
        case .serverUnreachable: "O servidor pode estar fora do ar, ou a porta está errada."
        case .secureConnectionFailed: "Tente o mesmo endereço com http:// no lugar de https://."
        case .serverError: "O problema é do lado do provedor. Tente mais tarde."
        case .unexpectedResponse: "Esse endereço não parece ser de um servidor Xtream Codes."
        case .invalidLogin: "Confira os dados enviados pelo seu provedor."
        case .accountExpired, .accountInactive: "Fale com seu provedor para reativar a conta."
        case .keychain: "Tente de novo. Se continuar, abra o app Acesso às Chaves e verifique."
        }
    }
}
