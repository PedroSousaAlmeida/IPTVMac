import Foundation

/// Arquivos do catálogo em disco (aba Biblioteca das Configurações e logout).
///
/// Mexe só nos arquivos de cache de catálogo (`catalog-*.json`, `series-*.json`, `live-*.json`) dentro de
/// `CatalogCache.defaultDirectory`: outros dados do app nessa pasta (ex. histórico) ficam intactos.
/// Tudo síncrono e sem isolamento: chame de uma task fora da main thread.
enum LibraryStorage {
    private static let prefixes = ["catalog-", "series-", "live-"]

    struct Summary: Equatable, Sendable {
        /// Bytes dos arquivos de catálogo.
        var catalogBytes: Int64
        /// Última gravação de catálogo em disco (data do arquivo; não precisa decodificar o JSON).
        var lastUpdated: Date?
    }

    static func catalogFiles(in directory: URL = CatalogCache.defaultDirectory) -> [URL] {
        let keys: [URLResourceKey] = [.isRegularFileKey]
        let files = (try? FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: keys,
                                                                  options: [.skipsHiddenFiles])) ?? []
        return files.filter { url in
            let name = url.lastPathComponent
            return url.pathExtension == "json" && prefixes.contains { name.hasPrefix($0) }
        }
    }

    static func summary(in directory: URL = CatalogCache.defaultDirectory) -> Summary {
        var bytes: Int64 = 0
        var latest: Date?
        for url in catalogFiles(in: directory) {
            let values = try? url.resourceValues(forKeys: [.fileSizeKey, .contentModificationDateKey])
            bytes += Int64(values?.fileSize ?? 0)
            if let date = values?.contentModificationDate, date > (latest ?? .distantPast) { latest = date }
        }
        return Summary(catalogBytes: bytes, lastUpdated: latest)
    }

    /// Cache de catálogo de uma conta (filmes, séries e canais). Usado no logout.
    static func deleteCatalog(for credentials: Credentials) {
        CatalogCache.deleteAll(for: credentials)
    }

    /// Todos os caches de catálogo, de todas as contas.
    static func deleteAllCatalogs() {
        for url in catalogFiles() { try? FileManager.default.removeItem(at: url) }
    }
}
