import Foundation
import Security

/// Uma lista (conta Xtream) guardada. O id é o mesmo hash de servidor + usuário que já separa
/// cache do catálogo e histórico (`CatalogCache.key`): migrar a conta única não perde nada.
struct SavedList: Codable, Sendable, Equatable, Identifiable {
    let id: String
    var name: String
    var credentials: Credentials
    let addedAt: Date

    init(credentials: Credentials, name: String? = nil, addedAt: Date = .now) {
        id = CatalogCache.key(for: credentials)
        self.credentials = credentials
        self.name = SavedList.cleanName(name) ?? SavedList.host(of: credentials.server)
        self.addedAt = addedAt
    }

    /// Para a UI: esquema (só se https), host e porta. Nunca usuário, senha, caminho ou query.
    var host: String { Self.host(of: credentials.server) }

    static let maxNameLength = 60

    /// Nome sem espaços nas pontas e com limite de tamanho; vazio vira nil.
    static func cleanName(_ name: String?) -> String? {
        guard let trimmed = name?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty else { return nil }
        return String(trimmed.prefix(maxNameLength))
    }

    static func host(of url: URL) -> String {
        guard let host = url.host(percentEncoded: false), !host.isEmpty else { return "—" }
        var text = host
        if let port = url.port { text += ":\(port)" }
        if url.scheme?.lowercased() == "https" { text = "https://" + text }
        return text
    }
}

/// Tudo o que é guardado no Keychain: as listas na ordem de prioridade e a preferida do usuário.
/// Valor puro (sem I/O): as regras de adicionar, renomear, remover e reordenar ficam testáveis.
struct ListsSnapshot: Codable, Sendable, Equatable {
    var version = 1
    /// Ordem = prioridade do failover (a primeira é a mais importante).
    var lists: [SavedList] = []
    /// A lista que o usuário escolheu. O failover pode usar outra por um tempo, sem mudar esta.
    var selectedID: String?

    func list(_ id: String?) -> SavedList? { id.flatMap { id in lists.first { $0.id == id } } }

    /// Adiciona, ou, se servidor + usuário já existem, atualiza a senha (e o nome, se veio).
    /// A primeira lista vira a preferida. Retorna o id.
    @discardableResult
    mutating func upsert(_ credentials: Credentials, name: String? = nil, now: Date = .now) -> String {
        let new = SavedList(credentials: credentials, name: name, addedAt: now)
        if let i = lists.firstIndex(where: { $0.id == new.id }) {
            lists[i].credentials = credentials
            if let name = SavedList.cleanName(name) { lists[i].name = name }
        } else {
            lists.append(new)
        }
        if list(selectedID) == nil { selectedID = new.id }
        return new.id
    }

    /// Nome vazio é ignorado (a lista mantém o nome atual).
    mutating func rename(_ id: String, to name: String) {
        guard let clean = SavedList.cleanName(name), let i = lists.firstIndex(where: { $0.id == id }) else { return }
        lists[i].name = clean
    }

    /// Tira a lista. Se era a preferida, a preferida passa a ser a primeira que sobrou.
    mutating func remove(_ id: String) {
        lists.removeAll { $0.id == id }
        if list(selectedID) == nil { selectedID = lists.first?.id }
    }

    /// Mesma semântica do `onMove` do SwiftUI.
    mutating func move(fromOffsets source: IndexSet, toOffset destination: Int) {
        let valid = source.filter { lists.indices.contains($0) }
        guard !valid.isEmpty else { return }
        let moving = valid.map { lists[$0] }
        let before = valid.filter { $0 < destination }.count
        for i in valid.sorted(by: >) { lists.remove(at: i) }
        let target = min(max(destination - before, 0), lists.count)
        lists.insert(contentsOf: moving, at: target)
    }

    mutating func select(_ id: String) {
        guard list(id) != nil else { return }
        selectedID = id
    }

    /// Ordem para testar quando a lista `failing` caiu: todas as outras, por prioridade.
    func failoverCandidates(excluding failing: String?) -> [SavedList] {
        lists.filter { $0.id != failing }
    }

    /// Ordem para "Tentar de novo" e para a abertura: a preferida primeiro, depois a prioridade.
    func preferredFirst() -> [SavedList] {
        guard let selected = list(selectedID) else { return lists }
        return [selected] + lists.filter { $0.id != selected.id }
    }
}

// MARK: - Armazenamento

/// Onde ficam os segredos. No app, o Keychain; nos testes, a memória.
/// Síncrono e sem isolamento: chame de uma task fora da main thread (o Keychain pode bloquear).
protocol SecretStorage: Sendable {
    func data(for account: String) -> Data?
    func set(_ data: Data, for account: String) throws
    func remove(_ account: String)
}

struct KeychainSecretStorage: SecretStorage {
    var service = "com.local.IPTVMac"

    func data(for account: String) -> Data? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var out: AnyObject?
        guard SecItemCopyMatching(query as CFDictionary, &out) == errSecSuccess else { return nil }
        return out as? Data
    }

    /// Atualiza o item se existe; senão cria. Nunca apaga antes (uma falha no meio não perde a lista).
    func set(_ data: Data, for account: String) throws {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
        var status = SecItemUpdate(query as CFDictionary, [kSecValueData as String: data] as CFDictionary)
        if status == errSecItemNotFound {
            var add = query
            add[kSecValueData as String] = data
            status = SecItemAdd(add as CFDictionary, nil)
        }
        guard status == errSecSuccess else { throw NSError(domain: NSOSStatusErrorDomain, code: Int(status)) }
    }

    func remove(_ account: String) {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
        SecItemDelete(query as CFDictionary)
    }
}

/// Lê e grava as listas. Migra a conta única antiga (item `xtream` do Keychain) para a primeira lista.
struct ListsRepository: Sendable {
    static let listsAccount = "xtream.lists.v1"
    /// Item da versão com conta única (`KeychainStore`).
    static let legacyAccount = "xtream"

    let storage: any SecretStorage

    static let keychain = ListsRepository(storage: KeychainSecretStorage())

    /// Lê as listas. Se ainda existir a conta única antiga, ela entra (ou atualiza a mesma lista)
    /// e o item antigo só é apagado depois que as listas foram gravadas: nunca sobra senha órfã
    /// e nunca se perde a conta se a gravação falhar.
    func load(now: Date = .now) -> ListsSnapshot {
        var snapshot = storage.data(for: Self.listsAccount)
            .flatMap { try? JSONDecoder().decode(ListsSnapshot.self, from: $0) } ?? ListsSnapshot()
        if let data = storage.data(for: Self.legacyAccount) {
            if let legacy = try? JSONDecoder().decode(Credentials.self, from: data) {
                snapshot.upsert(legacy, now: now)
                if (try? save(snapshot)) != nil { storage.remove(Self.legacyAccount) }
            } else {
                storage.remove(Self.legacyAccount) // ilegível: não tem o que migrar
            }
        }
        return snapshot
    }

    func save(_ snapshot: ListsSnapshot) throws {
        if snapshot.lists.isEmpty {
            storage.remove(Self.listsAccount)
        } else {
            try storage.set(JSONEncoder().encode(snapshot), for: Self.listsAccount)
        }
        // Qualquer gravação bem-sucedida tira a conta antiga, se ainda estiver lá.
        storage.remove(Self.legacyAccount)
    }
}

// MARK: - Teste de disponibilidade (failover)

/// Consulta leve a uma lista (`player_api.php` sem action). Injetável: os testes usam servidores falsos.
protocol ListProbing: Sendable {
    /// Conta válida → detalhes; senão o motivo. Nunca lança (cancelamento vira `.failure(.serverUnreachable)`).
    func probe(_ credentials: Credentials) async -> Result<AccountDetails, LoginError>
}

/// Implementação real: timeout curto e sessão efêmera (a URL tem a senha).
struct XtreamListProber: ListProbing {
    func probe(_ credentials: Credentials) async -> Result<AccountDetails, LoginError> {
        do {
            return .success(try await SessionStore.verifyAccount(credentials, session: SessionStore.probeSession))
        } catch let error as LoginError {
            return .failure(error)
        } catch {
            return .failure(.serverUnreachable)
        }
    }
}

enum Failover {
    /// Erros que indicam que a lista caiu (vale trocar). Sem internet nenhuma lista responderia:
    /// aí o app fica na atual, com o cache.
    static func shouldFailOver(_ error: LoginError) -> Bool {
        switch error {
        case .offline, .invalidURL, .keychain: false
        default: true
        }
    }

    /// Testa as listas em paralelo (no máximo `maxConcurrent` por vez) e devolve a primeira **na
    /// ordem dada** que respondeu com conta válida. Para assim que o resultado está decidido
    /// (as que faltam são canceladas). nil: nenhuma respondeu.
    static func firstAvailable(
        _ candidates: [SavedList], prober: any ListProbing, maxConcurrent: Int = 3
    ) async -> (list: SavedList, details: AccountDetails)? {
        guard !candidates.isEmpty else { return nil }
        return await withTaskGroup(of: (Int, Result<AccountDetails, LoginError>).self) { group in
            var results: [Int: Result<AccountDetails, LoginError>] = [:]
            var next = 0
            func launch() {
                guard next < candidates.count else { return }
                let i = next, credentials = candidates[i].credentials
                next += 1
                group.addTask { (i, await prober.probe(credentials)) }
            }
            for _ in 0..<max(1, maxConcurrent) { launch() }
            var decidedUpTo = 0
            while let (i, result) = await group.next() {
                results[i] = result
                // Anda pela ordem: a primeira ok, com todas as anteriores já falhadas, ganha.
                while decidedUpTo < candidates.count, let r = results[decidedUpTo] {
                    if case .success(let details) = r {
                        group.cancelAll()
                        return (candidates[decidedUpTo], details)
                    }
                    decidedUpTo += 1
                }
                if Task.isCancelled { group.cancelAll(); return nil }
                launch()
            }
            return nil
        }
    }
}
