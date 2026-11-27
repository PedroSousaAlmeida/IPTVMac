import CMpv
import Foundation
import MpvRender

/// Faixa de áudio ou legenda vinda do `track-list` da mpv.
struct MpvTrack: Identifiable, Hashable, Sendable {
    enum Kind: String, Sendable { case audio, sub, video }
    let id: Int
    let kind: Kind
    let title: String?
    let lang: String?
    let codec: String?
    let selected: Bool

    var label: String {
        let parts = [title, lang.map { $0.uppercased() }].compactMap { $0?.isEmpty == false ? $0 : nil }
        let base = parts.isEmpty ? "Faixa \(id)" : parts.joined(separator: " · ")
        return codec.map { "\(base) (\($0))" } ?? base
    }
}

/// Eventos da mpv já traduzidos para valores Sendable, entregues na main thread em ordem.
enum MpvEvent: Sendable {
    case timePos(Double)
    case duration(Double)
    case pause(Bool)
    case pausedForCache(Bool)
    case seeking(Bool)
    case volume(Double)
    case mute(Bool)
    case eofReached(Bool)
    case tracks([MpvTrack])
    case playbackRestart
    /// Fim de arquivo com erro: código `mpv_error` (negativo). Nunca o texto da mpv.
    case loadFailed(Int32)
    /// Fim limpo do arquivo sem `keep-open` (ex.: o servidor encerrou o stream ao vivo).
    case endOfFile
}

/// Geração de carga: cada `start`/`load` recebe uma (crescente, > 0). Eventos do arquivo
/// chegam com a geração dele; `MpvGeneration.global` marca propriedades que não são do arquivo
/// (pausa, volume, mudo), aceitas sempre.
enum MpvGeneration {
    static let global: UInt64 = 0
    /// Arquivo cuja geração ainda não é conhecida: quem recebe descarta.
    static let unknown: UInt64 = .max
}

/// Dono do `mpv_handle`: opções, comandos e a thread de eventos.
///
/// `@unchecked Sendable` é seguro porque:
/// - a API cliente da mpv é thread-safe (tudo menos `mpv_wait_event`, que só a thread de eventos chama);
/// - o estado mutável (`alive`, `quitRequested`, `layer`, `pending`, ...) só é lido/escrito com `lock`;
/// - chamadas que não bloqueiam (`mpv_command_async`) rodam com `lock` e checam `alive`;
/// - chamadas que bloqueiam (`mpv_set_property_string`) rodam só na fila serial `queue`, sem
///   segurar `lock`, depois de checar `alive` com o lock;
/// - o handle só é destruído DENTRO de `queue`, depois de `alive = false` (com o lock): todo
///   trabalho já na fila termina antes e o que vier depois vê `alive == false`. Logo ninguém
///   usa o handle depois do `mpv_terminate_destroy`.
/// - `MPVVideoLayer` (não Sendable) só é usada pelos métodos documentados como thread-safe
///   (`attachMPVHandle`, `shutdown`).
final class MpvCore: @unchecked Sendable {
    /// Maior `duration`/`time-pos` aceito (~11 dias). Acima disso (ou negativo) é timestamp
    /// corrompido de stream e é descartado, para a UI nunca receber valor que estoure `Int(_:)`.
    static let maxSaneSeconds: Double = 1_000_000

    private let handle: OpaquePointer
    private let lock = NSLock()
    /// Fila serial dos comandos: mantém a ordem título → pause → loadfile → demais comandos
    /// sem bloquear a main (as escritas síncronas de propriedade esperam o core da mpv).
    private let queue = DispatchQueue(label: "iptvmac.mpv.commands", qos: .userInitiated)
    // Protegidos por `lock`:
    private var alive = true
    private var quitRequested = false
    private var eventThreadStarted = false
    private var layer: MPVVideoLayer?
    private var renderReady = false      // mpv_render_context da camada atual já existe
    private var renderFailed = false
    private var pending: (url: URL, generation: UInt64)? // loadfile esperando o render context
    private var lastGeneration: UInt64 = MpvGeneration.global // geração do último start/load
    private var onEvent: EventHandler?

    /// Recebe o evento e a geração da carga a que ele pertence.
    typealias EventHandler = @MainActor @Sendable (MpvEvent, UInt64) -> Void

    private enum Observed: UInt64, CaseIterable {
        case timePos = 1, duration, pause, pausedForCache, seeking, volume, mute, eofReached, trackList

        var name: String {
            switch self {
            case .timePos: "time-pos"
            case .duration: "duration"
            case .pause: "pause"
            case .pausedForCache: "paused-for-cache"
            case .seeking: "seeking"
            case .volume: "volume"
            case .mute: "mute"
            case .eofReached: "eof-reached"
            case .trackList: "track-list"
            }
        }

        var format: mpv_format {
            switch self {
            case .timePos, .duration, .volume: MPV_FORMAT_DOUBLE
            case .pause, .pausedForCache, .seeking, .mute, .eofReached: MPV_FORMAT_FLAG
            case .trackList: MPV_FORMAT_NONE // só a notificação; o conteúdo é lido como JSON
            }
        }
    }

    /// Cria e inicializa o core. Retorna nil se a libmpv falhar.
    /// Bloqueia (sobe as threads da mpv): chamar fora da main.
    /// `title` vira `force-media-title` já como opção de inicialização: assim vale antes do
    /// `loadfile` com certeza (comandos assíncronos podem ser reordenados, client.h) e a mpv
    /// nunca deriva o título da URL, que contém usuário e senha.
    /// `extraOptions` sobrescreve os padrões (posição inicial, idiomas, hwdec das Configurações).
    /// Nunca passe a URL ou credenciais por aqui.
    init?(title: String, extraOptions: [(String, String)] = []) {
        guard let h = mpv_create() else { return nil }
        let defaults: [(String, String)] = [
            ("vo", "libmpv"),
            ("hwdec", "auto-safe"),             // VideoToolbox quando dá, software quando não
            ("config", "no"),                   // nunca ler mpv.conf do usuário (poderia ligar log-file)
            ("load-scripts", "no"),
            ("terminal", "no"),                 // nada no stdout/stderr (as mensagens citam a URL)
            ("msg-level", "all=no"),
            ("input-default-bindings", "no"),
            ("input-vo-keyboard", "no"),
            ("osc", "no"),
            ("ytdl", "no"),
            ("idle", "yes"),
            ("keep-open", "yes"),               // no fim pausa no último quadro em vez de descarregar
            ("save-position-on-quit", "no"),    // watch_later gravaria dados do arquivo em disco
            ("cache", "yes"),
            ("demuxer-max-bytes", "512MiB"),    // buffer generoso para HTTP de servidor IPTV
            ("demuxer-max-back-bytes", "128MiB"),
            ("cache-secs", "300"),
            ("network-timeout", "30"),
            ("alang", "por,pt,pob,eng,en"),
            ("force-media-title", Self.safeTitle(title)),
        ]
        let options = defaults + extraOptions // a última atribuição de uma opção vence
        for (name, value) in options { mpv_set_option_string(h, name, value) }
        guard mpv_initialize(h) >= 0 else {
            mpv_terminate_destroy(h)
            return nil
        }
        // Sem mpv_request_log_messages: o log da mpv imprime a URL (com usuário e senha).
        for prop in Observed.allCases {
            mpv_observe_property(h, prop.rawValue, prop.name, prop.format)
        }
        handle = h
    }

    // MARK: - Ciclo de vida

    /// Começa a thread de eventos e carrega o arquivo assim que o render context existir
    /// (render.h: criar o render context antes de começar a reprodução, senão o vídeo não sobe).
    /// `onEvent` é chamado na main thread. `title` é o atual (pode ter mudado desde o init);
    /// a posição inicial (`start` das opções) continua valendo para este primeiro arquivo.
    func start(url: URL, title: String, generation: UInt64, onEvent: @escaping EventHandler) {
        lock.lock()
        guard alive, !quitRequested, !eventThreadStarted else {
            lock.unlock()
            return
        }
        eventThreadStarted = true
        self.onEvent = onEvent
        let thread = Thread { [self] in eventLoop(onEvent: onEvent) }
        thread.name = "iptvmac.mpv.events"
        thread.qualityOfService = .userInitiated
        thread.start()
        lock.unlock()
        enqueueLoad(url: url, title: title, generation: generation, isFirstFile: true)
    }

    /// Liga a camada de vídeo ao core (cria o render context na fila de render da camada).
    /// Se o core já estiver encerrando, desliga a camada na hora.
    func attach(_ layer: MPVVideoLayer) {
        lock.lock()
        defer { lock.unlock() }
        guard alive, !quitRequested else {
            layer.shutdown()
            return
        }
        if let current = self.layer {
            if current === layer { return }
            // Só um mpv_render_context por core (render.h): o da camada antiga sai antes do
            // novo nascer, e ela não fica com o handle depois que ele for destruído.
            current.shutdown()
        }
        self.layer = layer
        renderReady = false
        renderFailed = false
        let id = ObjectIdentifier(layer)
        layer.attachMPVHandle(UnsafeMutableRawPointer(handle)) { [weak self] ok in
            self?.renderAttached(id, ok: ok)
        }
    }

    /// Resposta da camada (numa fila global). Ignora se a camada já foi trocada ou o core fechou.
    private func renderAttached(_ id: ObjectIdentifier, ok: Bool) {
        lock.lock()
        guard alive, !quitRequested, let layer, ObjectIdentifier(layer) == id else {
            lock.unlock()
            return
        }
        var failureHandler: EventHandler?
        if ok {
            renderReady = true
            if let pending {
                self.pending = nil
                sendLoadfileLocked(pending.url, generation: pending.generation)
            }
        } else {
            renderFailed = true
            pending = nil
            failureHandler = onEvent
        }
        let generation = lastGeneration
        lock.unlock()
        if let failureHandler {
            Self.post(.loadFailed(MpvErrorCode.videoOutputFailed), generation: generation, to: failureHandler)
        }
    }

    /// Encerra: libera o render context (precisa vir antes do destroy) e pede `quit`.
    /// Não bloqueia quem chama (a main): o render context é liberado na fila de render da
    /// camada e só depois sai o `quit` (o handle é destruído pela thread de eventos ao receber
    /// MPV_EVENT_SHUTDOWN). A camada continua em `layer` até lá: se o core sair sozinho nesse
    /// meio-tempo, o fim do `eventLoop` chama `layer.shutdown()` síncrono (fora da main), que
    /// espera o free terminar antes do destroy.
    func shutdown() {
        lock.lock()
        guard alive, !quitRequested else {
            lock.unlock()
            return
        }
        quitRequested = true
        pending = nil
        guard let layer else {
            finishShutdownLocked()
            return
        }
        lock.unlock()
        let id = ObjectIdentifier(layer)
        layer.shutdownAsync { [self] in
            lock.lock()
            if let current = self.layer, ObjectIdentifier(current) == id { self.layer = nil }
            finishShutdownLocked()
        }
    }

    /// Com `lock` tomado (e solta). Render context já liberado: pede `quit` ou destrói.
    private func finishShutdownLocked() {
        // A thread de eventos já terminou e destruiu o handle (core saiu sozinho).
        guard alive else {
            lock.unlock()
            return
        }
        if eventThreadStarted {
            sendCommandLocked(["quit"])
            lock.unlock()
            return
        }
        // Sem thread de eventos ninguém destruiria o handle: destrói aqui, na fila de comandos
        // (depois de todo trabalho já enfileirado; mpv_terminate_destroy espera o core parar).
        // `alive = false` antes, com o lock, para nenhum comando usar o handle depois.
        alive = false
        lock.unlock()
        queue.async { [self] in mpv_terminate_destroy(handle) }
    }

    // MARK: - Comandos (assíncronos: nunca travam quem chama)

    /// Troca o arquivo sem recriar a mpv (zapping de canais ao vivo). Não bloqueia quem chama.
    /// `generation` identifica esta carga: os eventos do arquivo voltam com ela.
    func load(url: URL, title: String, generation: UInt64) {
        enqueueLoad(url: url, title: title, generation: generation, isFirstFile: false)
    }

    /// Na fila serial, em ordem: título (síncrono, para a mpv nunca derivar o título da URL,
    /// que contém usuário e senha), `start`/`pause` do arquivo novo e só então o `loadfile`.
    private func enqueueLoad(url: URL, title: String, generation: UInt64, isFirstFile: Bool) {
        lock.lock()
        lastGeneration = generation
        lock.unlock()
        queue.async { [self] in
            guard isUsable() else { return }
            mpv_set_property_string(handle, "force-media-title", Self.safeTitle(title))
            if !isFirstFile {
                mpv_set_property_string(handle, "start", "none") // a retomada vale só para o 1º arquivo
                mpv_set_property_string(handle, "pause", "no")   // o canal novo nunca abre pausado
            }
            lock.lock()
            guard alive, !quitRequested else {
                lock.unlock()
                return
            }
            if renderFailed {
                // Sem saída de vídeo não há o que carregar: avisa em vez de esperar para sempre.
                let handler = onEvent
                lock.unlock()
                if let handler {
                    Self.post(.loadFailed(MpvErrorCode.videoOutputFailed), generation: generation, to: handler)
                }
                return
            }
            if renderReady {
                sendLoadfileLocked(url, generation: generation)
            } else {
                pending = (url, generation)
            }
            lock.unlock()
        }
    }

    /// Título (na fila, mesmo motivo do `load`).
    func setTitle(_ title: String) {
        queue.async { [self] in
            guard isUsable() else { return }
            mpv_set_property_string(handle, "force-media-title", Self.safeTitle(title))
        }
    }

    /// Comandos passam pela mesma fila para não ultrapassarem um `load` anterior.
    func command(_ args: [String]) {
        queue.async { [self] in
            lock.lock()
            defer { lock.unlock() }
            guard alive, !quitRequested else { return }
            sendCommandLocked(args)
        }
    }

    /// Na `queue`: o handle segue válido até o fim do trabalho atual (ver nota da classe).
    private func isUsable() -> Bool {
        lock.lock()
        defer { lock.unlock() }
        return alive && !quitRequested
    }

    /// Título nunca vazio: com `force-media-title` vazio a mpv volta a derivar o título da URL.
    static func safeTitle(_ title: String) -> String {
        let trimmed = title.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? "IPTVMac" : trimmed
    }

    private func sendLoadfileLocked(_ url: URL, generation: UInt64) {
        sendCommandLocked(["loadfile", url.absoluteString, "replace"], replyID: generation)
    }

    /// `replyID` volta no MPV_EVENT_COMMAND_REPLY (0 = comando comum, > 0 = geração de um loadfile).
    private func sendCommandLocked(_ args: [String], replyID: UInt64 = 0) {
        let owned = args.map { strdup($0) }
        defer { owned.forEach { free($0) } }
        var argv: [UnsafePointer<CChar>?] = owned.map { $0.map { UnsafePointer($0) } }
        argv.append(nil)
        argv.withUnsafeMutableBufferPointer { buffer in
            _ = mpv_command_async(handle, replyID, buffer.baseAddress)
        }
    }

    // MARK: - Thread de eventos

    /// Cada `loadfile` sai com a geração em `reply_userdata`; a resposta diz o
    /// `playlist_entry_id` criado, e START_FILE/END_FILE trazem esse id. Assim cada evento
    /// do arquivo é marcado com a geração dele, e eventos atrasados de uma carga antiga
    /// (zapping, fallback de formato) não mexem no estado da carga nova.
    private func eventLoop(onEvent: @escaping EventHandler) {
        var fileGeneration = MpvGeneration.unknown // geração do arquivo aberto agora
        var currentEntryID: Int64?
        var entryGenerations: [Int64: UInt64] = [:]
        func post(_ event: MpvEvent, _ generation: UInt64) { Self.post(event, generation: generation, to: onEvent) }
        var lastPostedTime = -1.0

        loop: while true {
            guard let event = mpv_wait_event(handle, -1)?.pointee else { continue }
            switch event.event_id {
            case MPV_EVENT_SHUTDOWN:
                break loop
            case MPV_EVENT_COMMAND_REPLY:
                let generation = event.reply_userdata
                guard generation != 0 else { break } // comando comum
                if event.error < 0 {
                    post(.loadFailed(event.error), generation) // loadfile recusado
                    break
                }
                guard let data = event.data,
                      let entryID = Self.playlistEntryID(data.assumingMemoryBound(to: mpv_event_command.self).pointee.result)
                else { break }
                entryGenerations[entryID] = generation
                if entryID == currentEntryID { fileGeneration = generation }
            case MPV_EVENT_START_FILE:
                guard let data = event.data else { break }
                let entryID = data.assumingMemoryBound(to: mpv_event_start_file.self).pointee.playlist_entry_id
                currentEntryID = entryID
                fileGeneration = entryGenerations[entryID] ?? MpvGeneration.unknown
                entryGenerations = entryGenerations.filter { $0.key >= entryID } // ids só crescem
                lastPostedTime = -1
            case MPV_EVENT_PLAYBACK_RESTART:
                post(.playbackRestart, fileGeneration)
            case MPV_EVENT_END_FILE:
                guard let data = event.data else { break }
                let end = data.assumingMemoryBound(to: mpv_event_end_file.self).pointee
                let generation = entryGenerations[end.playlist_entry_id]
                    ?? (end.playlist_entry_id == currentEntryID ? fileGeneration : MpvGeneration.unknown)
                if end.reason == MPV_END_FILE_REASON_ERROR {
                    post(.loadFailed(end.error), generation)
                } else if end.reason == MPV_END_FILE_REASON_EOF {
                    post(.endOfFile, generation)
                }
                if end.playlist_entry_id == currentEntryID {
                    currentEntryID = nil
                    fileGeneration = MpvGeneration.unknown
                }
            case MPV_EVENT_PROPERTY_CHANGE:
                guard let observed = Observed(rawValue: event.reply_userdata),
                      let data = event.data else { break }
                let prop = data.assumingMemoryBound(to: mpv_event_property.self).pointee
                if observed == .trackList {
                    post(.tracks(readTracks()), fileGeneration)
                    break
                }
                guard let value = prop.data else { break } // propriedade indisponível
                switch prop.format {
                case MPV_FORMAT_DOUBLE:
                    let d = value.assumingMemoryBound(to: Double.self).pointee
                    guard d.isFinite else { break }
                    switch observed {
                    case .timePos:
                        guard (0...Self.maxSaneSeconds).contains(d) else { break }
                        // time-pos muda a cada quadro; a UI só precisa de ~4 atualizações/s.
                        guard abs(d - lastPostedTime) >= 0.25 else { break }
                        lastPostedTime = d
                        post(.timePos(d), fileGeneration)
                    case .duration:
                        guard (0...Self.maxSaneSeconds).contains(d) else { break }
                        post(.duration(d), fileGeneration)
                    case .volume: post(.volume(d), MpvGeneration.global)
                    default: break
                    }
                case MPV_FORMAT_FLAG:
                    let flag = value.assumingMemoryBound(to: Int32.self).pointee != 0
                    switch observed {
                    case .pause: post(.pause(flag), MpvGeneration.global)
                    case .pausedForCache: post(.pausedForCache(flag), fileGeneration)
                    case .seeking:
                        if !flag { lastPostedTime = -1 } // garante posição nova logo após o seek
                        post(.seeking(flag), fileGeneration)
                    case .mute: post(.mute(flag), MpvGeneration.global)
                    case .eofReached: post(.eofReached(flag), fileGeneration)
                    default: break
                    }
                default:
                    break
                }
            default:
                break
            }
        }

        lock.lock()
        alive = false
        layer?.shutdown() // caso o core tenha saído sozinho: render context antes do destroy
        layer = nil
        lock.unlock()
        // Na fila de comandos: espera o trabalho em andamento (que pode estar usando o handle).
        queue.async { [self] in mpv_terminate_destroy(handle) }
    }

    /// `playlist_entry_id` do resultado do `loadfile` (um mapa).
    private static func playlistEntryID(_ node: mpv_node) -> Int64? {
        guard node.format == MPV_FORMAT_NODE_MAP, let list = node.u.list?.pointee,
              let keys = list.keys, let values = list.values else { return nil }
        for i in 0..<Int(list.num) {
            guard let key = keys[i], String(cString: key) == "playlist_entry_id" else { continue }
            let value = values[i]
            return value.format == MPV_FORMAT_INT64 ? value.u.int64 : nil
        }
        return nil
    }

    /// Entrega na main via DispatchQueue (FIFO): a ordem dos eventos importa.
    private static func post(_ event: MpvEvent, generation: UInt64, to onEvent: @escaping EventHandler) {
        DispatchQueue.main.async { MainActor.assumeIsolated { onEvent(event, generation) } }
    }

    /// Lê `track-list` como JSON (é assim que a mpv converte propriedades do tipo node para string).
    /// Chamado só na thread de eventos, antes do destroy.
    private func readTracks() -> [MpvTrack] {
        guard let cString = mpv_get_property_string(handle, "track-list") else { return [] }
        defer { mpv_free(cString) }
        let data = Data(String(cString: cString).utf8)
        guard let raw = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] else { return [] }
        return raw.compactMap { item in
            guard let id = (item["id"] as? NSNumber)?.intValue,
                  let kind = (item["type"] as? String).flatMap(MpvTrack.Kind.init(rawValue:)) else { return nil }
            return MpvTrack(
                id: id,
                kind: kind,
                title: item["title"] as? String,
                lang: item["lang"] as? String,
                codec: item["codec"] as? String,
                selected: (item["selected"] as? Bool) ?? false
            )
        }
    }
}

/// Códigos de `mpv_error` usados nas mensagens de erro.
enum MpvErrorCode {
    static let loadingFailed = MPV_ERROR_LOADING_FAILED.rawValue
    static let unknownFormat = MPV_ERROR_UNKNOWN_FORMAT.rawValue
    static let nothingToPlay = MPV_ERROR_NOTHING_TO_PLAY.rawValue
    static let audioOutputFailed = MPV_ERROR_AO_INIT_FAILED.rawValue
    static let videoOutputFailed = MPV_ERROR_VO_INIT_FAILED.rawValue
}
