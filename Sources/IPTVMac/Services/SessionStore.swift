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

    private(set) var phase: Phase = .loading
    private(set) var client: XtreamClient?
    /// Dados da conta (status, validade, conexões). Buscado pelo app; nil até a primeira resposta.
    private(set) var account: AccountDetails?
    private(set) var accountError: LoginError?
    private(set) var isLoadingAccount = false
    /// Sobe 1 a cada "Atualizar agora" nas Configurações; as telas de catálogo observam e recarregam.
    private(set) var catalogRefreshRequest = 0

    @ObservationIgnored private var restoreTask: Task<Void, Never>?
    @ObservationIgnored private var accountTask: Task<Void, Never>?
    /// Última operação de Keychain/limpeza (logout). O login espera por ela antes de salvar:
    /// sem isso, o `delete()` de um logout recente podia rodar depois e apagar a conta nova.
    @ObservationIgnored private var keychainTask: Task<Void, Never>?

    init() {}

    /// Chamar quando a janela aparece. Lê o Keychain fora da main thread e decide login × catálogo.
    func restore() {
        guard phase == .loading, restoreTask == nil else { return }
        restoreTask = Task {
            let saved = await Task.detached(priority: .userInitiated) { KeychainStore.load() }.value
            // Se o usuário fez login enquanto a leitura esperava, não sobrescreve.
            guard phase == .loading else { return }
            if let saved {
                client = XtreamClient(credentials: saved)
                phase = .loggedIn
            } else {
                phase = .loggedOut
            }
        }
    }

    /// Valida as credenciais (login + status da conta) e, se der certo, salva no Keychain.
    /// Lança `LoginError` com mensagens prontas para a UI, ou `CancellationError`.
    func login(_ credentials: Credentials) async throws {
        let details = try await Self.verifyAccount(credentials)
        // Espera o logout anterior terminar de apagar Keychain/cache (em fila, nunca em paralelo).
        let previous = keychainTask
        // Keychain fora da main thread: pode abrir diálogo de permissão do sistema.
        let save = Task.detached(priority: .userInitiated) { () -> Bool in
            await previous?.value
            do { try KeychainStore.save(credentials); return true } catch { return false }
        }
        keychainTask = Task { _ = await save.value }
        let saved = await save.value
        guard saved else { throw LoginError.keychain }
        restoreTask?.cancel()
        account = details
        accountError = nil
        client = XtreamClient(credentials: credentials)
        phase = .loggedIn
    }

    /// Sai da conta: apaga o Keychain e o cache do catálogo dessa conta, e volta para o login.
    func logout() {
        let credentials = client?.credentials
        accountTask?.cancel()
        accountTask = nil
        client = nil
        account = nil
        accountError = nil
        isLoadingAccount = false
        phase = .loggedOut
        // Em fila depois de qualquer save pendente; o próximo login espera esta task.
        let previous = keychainTask
        keychainTask = Task.detached(priority: .userInitiated) {
            await previous?.value
            KeychainStore.delete()
            if let credentials { LibraryStorage.deleteCatalog(for: credentials) }
        }
    }

    /// Pede às telas de catálogo que baixem a lista de novo.
    func requestCatalogRefresh() {
        catalogRefreshRequest &+= 1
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
    private nonisolated static let loginSession: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 15
        config.timeoutIntervalForResource = 30
        config.waitsForConnectivity = false
        config.urlCache = nil
        return URLSession(configuration: config)
    }()

    /// `nonisolated async`: roda fora da main thread (rede + JSON).
    /// Nunca inclui a URL nos erros: ela contém a senha.
    private nonisolated static func verifyAccount(_ credentials: Credentials) async throws -> AccountDetails {
        let account = try await fetchAccountResponse(credentials)
        try account.validate(now: .now)
        return account.details
    }

    /// Como `verifyAccount`, mas sem recusar conta expirada/inativa: a aba Conta mostra o status.
    private nonisolated static func fetchAccount(_ credentials: Credentials) async throws -> AccountDetails {
        let account = try await fetchAccountResponse(credentials)
        guard let info = account.userInfo, info.auth else { throw LoginError.invalidLogin }
        return account.details
    }

    private nonisolated static func fetchAccountResponse(_ credentials: Credentials) async throws -> AccountResponse {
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
            (data, response) = try await loginSession.data(from: url)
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
