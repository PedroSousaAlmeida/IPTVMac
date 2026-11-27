import CryptoKit
import Foundation

/// O que fica salvo em disco: categorias + lista completa (filmes ou séries) de uma conta.
///
/// A lista fica sob a chave `Item.kind.snapshotKey` ("movies" nos filmes, como antes da
/// generalização: o cache de filmes já gravado continua valendo).
struct CatalogSnapshot<Item: CatalogItem>: Codable, Sendable {
    static var currentVersion: Int { 1 }

    var version: Int = 1
    var savedAt: Date
    var categories: [VODCategory]
    var items: [Item]

    init(savedAt: Date, categories: [VODCategory], items: [Item]) {
        self.savedAt = savedAt
        self.categories = categories
        self.items = items
    }

    private struct Key: CodingKey {
        let stringValue: String
        init(_ s: String) { stringValue = s }
        init?(stringValue: String) { self.stringValue = stringValue }
        var intValue: Int? { nil }
        init?(intValue: Int) { nil }

        static var version: Key { Key("version") }
        static var savedAt: Key { Key("savedAt") }
        static var categories: Key { Key("categories") }
        static var items: Key { Key(Item.kind.snapshotKey) }
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Key.self)
        version = try c.decode(Int.self, forKey: .version)
        savedAt = try c.decode(Date.self, forKey: .savedAt)
        categories = try c.decode([VODCategory].self, forKey: .categories)
        items = try c.decode([Item].self, forKey: .items)
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Key.self)
        try c.encode(version, forKey: .version)
        try c.encode(savedAt, forKey: .savedAt)
        try c.encode(categories, forKey: .categories)
        try c.encode(items, forKey: .items)
    }
}

/// Cache em disco do catálogo: `~/Library/Application Support/IPTVMac/<prefixo>-<hash>.json`.
/// Prefixos: `catalog-` (filmes), `series-` (séries) e `live-` (canais).
///
/// O nome do arquivo é um SHA-256 de servidor + usuário: nada de senha (nem usuário em claro)
/// no caminho. O conteúdo só tem dados públicos do catálogo (sem URL de stream, sem credenciais).
/// Métodos síncronos e sem isolamento: chame de uma task fora da main thread.
enum CatalogCache {
    static func key(for credentials: Credentials) -> String {
        let server = credentials.server.absoluteString
            .lowercased()
            .trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        let digest = SHA256.hash(data: Data("\(server)|\(credentials.username)".utf8))
        return digest.map { String(format: "%02x", $0) }.joined()
    }

    /// Arquivo do catálogo de filmes (padrão) ou de outro tipo (`kind: .series`).
    static func fileURL(for credentials: Credentials, kind: CatalogKind = .movies, in directory: URL? = nil) -> URL {
        (directory ?? defaultDirectory).appending(path: "\(kind.cachePrefix)-\(key(for: credentials)).json")
    }

    static var defaultDirectory: URL {
        URL.applicationSupportDirectory.appending(path: "IPTVMac", directoryHint: .isDirectory)
    }

    /// Lê o cache. Arquivo ausente, corrompido ou de versão antiga → nil (e o corrompido é apagado).
    static func load<Item>(from url: URL, as: Item.Type = Item.self) -> CatalogSnapshot<Item>? {
        guard let data = try? Data(contentsOf: url) else { return nil }
        guard let snapshot = try? JSONDecoder().decode(CatalogSnapshot<Item>.self, from: data),
              snapshot.version == CatalogSnapshot<Item>.currentVersion else {
            try? FileManager.default.removeItem(at: url)
            return nil
        }
        return snapshot
    }

    static func save<Item>(_ snapshot: CatalogSnapshot<Item>, to url: URL) throws {
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(),
                                                withIntermediateDirectories: true)
        let data = try JSONEncoder().encode(snapshot)
        try data.write(to: url, options: .atomic)
    }

    static func delete(at url: URL) {
        try? FileManager.default.removeItem(at: url)
    }

    /// Apaga os caches de filmes, séries e canais da conta (ex.: no logout).
    static func deleteAll(for credentials: Credentials, in directory: URL? = nil) {
        for kind in [CatalogKind.movies, .series, .live] {
            delete(at: fileURL(for: credentials, kind: kind, in: directory))
        }
    }
}
