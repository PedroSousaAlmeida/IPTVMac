import Foundation
import Observation

@MainActor
@Observable
final class SessionStore {
    private(set) var client: XtreamClient?

    init() {
        if let saved = KeychainStore.load() { client = XtreamClient(credentials: saved) }
    }

    /// Valida as credenciais (login + status da conta) e, se der certo, salva no Keychain.
    /// Lança `LoginError` com mensagens prontas para a UI, ou `CancellationError`.
    func login(_ credentials: Credentials) async throws {
        try await Self.verifyAccount(credentials)
        do {
            try KeychainStore.save(credentials)
        } catch {
            throw LoginError.keychain
        }
        client = XtreamClient(credentials: credentials)
    }

    func logout() {
        KeychainStore.delete()
        client = nil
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
    private nonisolated static func verifyAccount(_ credentials: Credentials) async throws {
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

        let account: AccountResponse
        do {
            account = try JSONDecoder().decode(AccountResponse.self, from: data)
        } catch {
            throw LoginError.unexpectedResponse
        }
        try account.validate(now: .now)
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
    }

    var userInfo: UserInfo?

    private enum Keys: String, CodingKey { case user_info }
    private enum InfoKeys: String, CodingKey { case auth, status, exp_date }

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
        let expiresAt = Self.loose(info, .exp_date)
            .flatMap(TimeInterval.init)
            .flatMap { $0 > 0 ? Date(timeIntervalSince1970: $0) : nil }
        userInfo = UserInfo(auth: auth, status: status, expiresAt: expiresAt)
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
