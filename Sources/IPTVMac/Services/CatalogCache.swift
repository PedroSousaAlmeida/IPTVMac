import CryptoKit
import Foundation

/// O que fica salvo em disco: categorias + lista completa de filmes de uma conta.
struct CatalogSnapshot: Codable, Sendable {
    static let currentVersion = 1

    var version: Int = CatalogSnapshot.currentVersion
    var savedAt: Date
    var categories: [VODCategory]
    var movies: [Movie]
}

/// Cache em disco do catálogo: `~/Library/Application Support/IPTVMac/catalog-<hash>.json`.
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

    static func fileURL(for credentials: Credentials, in directory: URL? = nil) -> URL {
        (directory ?? defaultDirectory).appending(path: "catalog-\(key(for: credentials)).json")
    }

    static var defaultDirectory: URL {
        URL.applicationSupportDirectory.appending(path: "IPTVMac", directoryHint: .isDirectory)
    }

    /// Lê o cache. Arquivo ausente, corrompido ou de versão antiga → nil (e o corrompido é apagado).
    static func load(from url: URL) -> CatalogSnapshot? {
        guard let data = try? Data(contentsOf: url) else { return nil }
        guard let snapshot = try? JSONDecoder().decode(CatalogSnapshot.self, from: data),
              snapshot.version == CatalogSnapshot.currentVersion else {
            try? FileManager.default.removeItem(at: url)
            return nil
        }
        return snapshot
    }

    static func save(_ snapshot: CatalogSnapshot, to url: URL) throws {
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(),
                                                withIntermediateDirectories: true)
        let data = try JSONEncoder().encode(snapshot)
        try data.write(to: url, options: .atomic)
    }

    static func delete(at url: URL) {
        try? FileManager.default.removeItem(at: url)
    }
}
