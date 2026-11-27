import Foundation
import SQLite3

/// O que foi assistido: filme ou episódio, identificado pelo id do servidor.
enum WatchKind: String, Sendable, Codable {
    case movie, episode
}

struct WatchKey: Hashable, Sendable, Codable {
    let kind: WatchKind
    let id: Int

    var raw: String { "\(kind.rawValue):\(id)" }

    init(kind: WatchKind, id: Int) {
        self.kind = kind
        self.id = id
    }

    init?(raw: String) {
        let parts = raw.split(separator: ":", maxSplits: 1)
        guard parts.count == 2, let kind = WatchKind(rawValue: String(parts[0])), let id = Int(parts[1]) else { return nil }
        self.init(kind: kind, id: id)
    }
}

/// Progresso salvo de um item. Nada sensível: só ids, título, capa e tempos.
struct WatchProgress: Sendable, Hashable, Identifiable {
    var key: WatchKey
    var title: String
    var posterURL: URL?
    /// Para episódios: a série a que pertencem (para "Continuar assistindo" abrir a série certa).
    var seriesID: Int?
    var position: Double
    var duration: Double
    var watched: Bool
    var updatedAt: Date

    var id: String { key.raw }

    /// 0...1 para a barrinha de progresso na capa.
    var fraction: Double {
        guard duration > 0 else { return 0 }
        return min(max(position / duration, 0), 1)
    }

    /// Vale oferecer "Continuar de mm:ss"? Só se passou do começo e não chegou nos créditos.
    var isResumable: Bool {
        guard !watched, position >= WatchHistory.minResumeSeconds else { return false }
        return duration <= 0 || position < duration * WatchHistory.watchedThreshold
    }
}

/// Histórico de reprodução ("continuar assistindo" e "já vi") em SQLite.
///
/// Um banco por conta em `Application Support/IPTVMac/history-<hash da conta>.sqlite`
/// (mesmo hash do cache do catálogo: servidor + usuário, nunca a senha).
/// SQLite (via `import SQLite3`, nativo do macOS) e não JSON porque o histórico muda aos poucos,
/// a cada poucos segundos de vídeo, e não pode se perder: ver docs/DECISOES.md.
actor WatchHistory {
    /// A partir de quanto do filme ele conta como visto (os créditos ficam de fora).
    static let watchedThreshold = 0.92
    /// Abaixo disso não vale retomar: recomeça do início.
    static let minResumeSeconds: Double = 60

    /// `nonisolated(unsafe)` só para o `deinit` (não isolado) poder fechar o banco: fora dele, todo
    /// acesso acontece dentro do actor, e no `deinit` não existe mais nenhuma outra referência.
    private nonisolated(unsafe) var db: OpaquePointer?

    init(accountKey: String, directory: URL? = nil) {
        let dir = directory ?? Self.defaultDirectory
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let url = dir.appending(component: "history-\(accountKey).sqlite")
        var handle: OpaquePointer?
        let flags = SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_FULLMUTEX
        if sqlite3_open_v2(url.path(percentEncoded: false), &handle, flags, nil) == SQLITE_OK {
            db = handle
            Self.exec(handle, "PRAGMA journal_mode=WAL;")
            Self.exec(handle, """
                CREATE TABLE IF NOT EXISTS progress (
                    key        TEXT PRIMARY KEY,
                    title      TEXT NOT NULL,
                    poster     TEXT,
                    series_id  INTEGER,
                    position   REAL NOT NULL DEFAULT 0,
                    duration   REAL NOT NULL DEFAULT 0,
                    watched    INTEGER NOT NULL DEFAULT 0,
                    updated_at REAL NOT NULL
                );
                """)
            Self.exec(handle, "CREATE INDEX IF NOT EXISTS progress_updated ON progress(updated_at DESC);")
        } else {
            // Sem banco o app segue funcionando, só não lembra o progresso.
            sqlite3_close(handle)
            db = nil
        }
    }

    deinit {
        if let db { sqlite3_close(db) }
    }

    static var defaultDirectory: URL {
        URL.applicationSupportDirectory.appending(component: "IPTVMac", directoryHint: .isDirectory)
    }

    // MARK: - Leitura

    func progress(for key: WatchKey) -> WatchProgress? {
        query("SELECT \(Self.columns) FROM progress WHERE key = ?1;") { stmt in
            Self.bind(stmt, 1, key.raw)
        }.first
    }

    /// Tudo de uma vez, para marcar capas (visto / barrinha). Cabe em memória: é só o que a pessoa assistiu.
    func all() -> [WatchKey: WatchProgress] {
        let rows = query("SELECT \(Self.columns) FROM progress;") { _ in }
        return Dictionary(rows.map { ($0.key, $0) }, uniquingKeysWith: { a, _ in a })
    }

    /// Itens começados e não terminados, mais recentes primeiro. Para episódios, só o último de cada série.
    func continueWatching(limit: Int = 20) -> [WatchProgress] {
        let rows = query("SELECT \(Self.columns) FROM progress WHERE watched = 0 ORDER BY updated_at DESC LIMIT 200;") { _ in }
        var seenSeries = Set<Int>()
        var result: [WatchProgress] = []
        for row in rows where row.isResumable {
            if let series = row.seriesID {
                guard seenSeries.insert(series).inserted else { continue }
            }
            result.append(row)
            if result.count == limit { break }
        }
        return result
    }

    // MARK: - Escrita

    /// Chamado pelo player a cada poucos segundos e ao sair. Marca como visto sozinho perto do fim.
    func record(_ key: WatchKey, title: String, posterURL: URL?, seriesID: Int?,
                position: Double, duration: Double) {
        guard position.isFinite, duration.isFinite, position >= 0, duration >= 0,
              position < 360_000, duration < 360_000 else { return }
        let reachedEnd = duration > 0 && position >= duration * Self.watchedThreshold
        // Nunca desmarca um "visto" só porque a pessoa reviu o começo.
        let previous = progress(for: key)
        let watched = reachedEnd || (previous?.watched ?? false)
        upsert(WatchProgress(key: key, title: title, posterURL: posterURL, seriesID: seriesID,
                             position: reachedEnd ? 0 : position, duration: duration,
                             watched: watched, updatedAt: .now))
    }

    /// "Marcar como visto / não visto" manual.
    func setWatched(_ key: WatchKey, _ watched: Bool, title: String, posterURL: URL?, seriesID: Int?) {
        var item = progress(for: key)
            ?? WatchProgress(key: key, title: title, posterURL: posterURL, seriesID: seriesID,
                             position: 0, duration: 0, watched: false, updatedAt: .now)
        item.watched = watched
        item.position = 0
        item.updatedAt = .now
        upsert(item)
    }

    func remove(_ key: WatchKey) {
        run("DELETE FROM progress WHERE key = ?1;") { Self.bind($0, 1, key.raw) }
    }

    func clear() {
        run("DELETE FROM progress;") { _ in }
    }

    // MARK: - SQLite

    private static let columns = "key, title, poster, series_id, position, duration, watched, updated_at"

    private func upsert(_ p: WatchProgress) {
        run("""
            INSERT INTO progress (key, title, poster, series_id, position, duration, watched, updated_at)
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
            ON CONFLICT(key) DO UPDATE SET
                title = excluded.title, poster = excluded.poster, series_id = excluded.series_id,
                position = excluded.position, duration = excluded.duration,
                watched = excluded.watched, updated_at = excluded.updated_at;
            """) { stmt in
            Self.bind(stmt, 1, p.key.raw)
            Self.bind(stmt, 2, p.title)
            Self.bind(stmt, 3, p.posterURL?.absoluteString)
            if let s = p.seriesID { sqlite3_bind_int64(stmt, 4, Int64(s)) } else { sqlite3_bind_null(stmt, 4) }
            sqlite3_bind_double(stmt, 5, p.position)
            sqlite3_bind_double(stmt, 6, p.duration)
            sqlite3_bind_int(stmt, 7, p.watched ? 1 : 0)
            sqlite3_bind_double(stmt, 8, p.updatedAt.timeIntervalSince1970)
        }
    }

    private func run(_ sql: String, bind: (OpaquePointer) -> Void) {
        guard let db else { return }
        var stmt: OpaquePointer?
        guard sqlite3_prepare_v2(db, sql, -1, &stmt, nil) == SQLITE_OK, let stmt else { return }
        defer { sqlite3_finalize(stmt) }
        bind(stmt)
        _ = sqlite3_step(stmt)
    }

    private func query(_ sql: String, bind: (OpaquePointer) -> Void) -> [WatchProgress] {
        guard let db else { return [] }
        var stmt: OpaquePointer?
        guard sqlite3_prepare_v2(db, sql, -1, &stmt, nil) == SQLITE_OK, let stmt else { return [] }
        defer { sqlite3_finalize(stmt) }
        bind(stmt)
        var rows: [WatchProgress] = []
        while sqlite3_step(stmt) == SQLITE_ROW {
            guard let keyText = Self.text(stmt, 0), let key = WatchKey(raw: keyText) else { continue }
            rows.append(WatchProgress(
                key: key,
                title: Self.text(stmt, 1) ?? "",
                posterURL: Self.text(stmt, 2).flatMap(URL.init(string:)),
                seriesID: sqlite3_column_type(stmt, 3) == SQLITE_NULL ? nil : Int(sqlite3_column_int64(stmt, 3)),
                position: sqlite3_column_double(stmt, 4),
                duration: sqlite3_column_double(stmt, 5),
                watched: sqlite3_column_int(stmt, 6) != 0,
                updatedAt: Date(timeIntervalSince1970: sqlite3_column_double(stmt, 7))
            ))
        }
        return rows
    }

    /// SQLITE_TRANSIENT: o SQLite copia a string na hora do bind.
    private static let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)

    private static func bind(_ stmt: OpaquePointer, _ index: Int32, _ value: String?) {
        if let value { sqlite3_bind_text(stmt, index, value, -1, transient) } else { sqlite3_bind_null(stmt, index) }
    }

    private static func text(_ stmt: OpaquePointer, _ column: Int32) -> String? {
        guard let c = sqlite3_column_text(stmt, column) else { return nil }
        return String(cString: c)
    }

    private static func exec(_ db: OpaquePointer?, _ sql: String) {
        sqlite3_exec(db, sql, nil, nil, nil)
    }
}
