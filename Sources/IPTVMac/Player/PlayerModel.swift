import Foundation
import MpvRender
import Observation

/// Estado do player para a UI. A mpv roda nas threads dela; aqui só chegam eventos já na main.
@MainActor
@Observable
final class PlayerModel {
    enum Phase: Equatable {
        case loading
        case playing
        case failed(String)
    }

    private(set) var phase: Phase = .loading
    private(set) var position: Double = 0
    private(set) var duration: Double = 0
    private(set) var isPaused = false
    private(set) var isEnded = false
    private(set) var volume: Double = 100
    private(set) var isMuted = false
    private(set) var audioTracks: [MpvTrack] = []
    private(set) var subtitleTracks: [MpvTrack] = []
    /// Falha que recarregar não resolve: o core não subiu ou a saída de vídeo falhou.
    private(set) var isFatal = false
    /// Vale tentar de novo / outro formato (falha de carga, não de inicialização).
    var canRetry: Bool { !isFatal }
    private var pausedForCache = false
    private var isSeeking = false

    /// Spinner só quando de fato esperando: abrindo, sem dados no cache ou no meio de um seek.
    var isBuffering: Bool {
        switch phase {
        case .loading: true
        case .playing: pausedForCache || isSeeking
        case .failed: false
        }
    }

    @ObservationIgnored private var core: MpvCore?
    @ObservationIgnored private var layer: MPVVideoLayer?
    @ObservationIgnored private var started = false
    @ObservationIgnored private var closed = false
    /// Arquivo/título atuais: `load` pode chegar antes de a mpv terminar de subir.
    @ObservationIgnored private var currentURL: URL?
    @ObservationIgnored private var currentTitle = ""
    /// Geração da carga atual: eventos de cargas anteriores (que chegam atrasados) são ignorados.
    @ObservationIgnored private var generation: UInt64 = 1

    nonisolated init() {}

    /// Chamado uma vez quando a janela aparece. O init fica barato porque o SwiftUI pode
    /// recriar a View (e o valor inicial do @State) várias vezes.
    /// - Parameter startAt: segundos para retomar ("continuar assistindo"); nil começa do início.
    /// - Parameter extraOptions: opções da mpv vindas das Configurações (idiomas, hwdec...).
    func start(url: URL, title: String, startAt: Double? = nil, extraOptions: [(String, String)] = []) {
        guard !started else { return }
        started = true
        currentURL = url
        currentTitle = title
        // Preferências das Configurações primeiro; extraOptions de quem chama vence se repetir.
        let prefs = PlayerPreferences.current
        var options: [(String, String)] = [
            ("alang", prefs.mpvAudioLanguages),
            ("slang", prefs.mpvSubtitleLanguages),
            ("sid", prefs.subtitlesEnabled ? "auto" : "no"),
            ("hwdec", prefs.mpvHardwareDecoding),
            ("volume", String(min(max(prefs.initialVolume, 0), 100))),
        ] + extraOptions
        if let startAt, startAt.isFinite, startAt > 0, startAt < 360_000 {
            options.append(("start", String(Int(startAt))))
        }
        Task { [weak self] in
            // mpv_create/mpv_initialize leem opções e sobem threads: fora da main.
            let core = await Task.detached(priority: .userInitiated) { [options] in
                MpvCore(title: title, extraOptions: options)
            }.value
            guard let self, !self.closed else {
                core?.shutdown() // janela fechou enquanto o core subia
                return
            }
            guard let core else {
                self.isFatal = true
                self.phase = .failed("Não foi possível iniciar o player de vídeo.")
                return
            }
            self.core = core
            if let layer = self.layer { core.attach(layer) }
            // O loadfile só sai quando o render context da camada existir (ver MpvCore.start).
            // Se houve `load` enquanto a mpv subia, toca o arquivo mais recente com o título certo.
            core.start(url: self.currentURL ?? url, title: self.currentTitle, generation: self.generation) {
                [weak self] event, generation in self?.apply(event, generation: generation)
            }
        }
    }

    /// Troca o stream no mesmo player (zapping de canais), sem recriar a mpv nem piscar a tela.
    /// Zera o estado do arquivo anterior, inclusive uma falha de carga, para o novo poder tocar.
    /// Falha fatal (`isFatal`) continua na tela: recarregar não resolveria.
    func load(url: URL, title: String) {
        guard !closed else { return }
        currentURL = url
        currentTitle = title
        guard !isFatal else { return }
        generation += 1
        phase = .loading
        isPaused = false
        position = 0
        duration = 0
        isEnded = false
        pausedForCache = false
        isSeeking = false
        audioTracks = []
        subtitleTracks = []
        // Sem core ainda: o start pega currentURL/currentTitle/generation.
        core?.load(url: url, title: title, generation: generation)
    }

    func attach(_ layer: MPVVideoLayer) {
        self.layer = layer
        guard let core else { return }
        core.attach(layer)
        isFatal = false // camada nova, render context novo: a falha de vídeo anterior pode não se repetir
    }

    /// Fecha o player. Seguro no meio do carregamento e se chamado mais de uma vez.
    func close() {
        closed = true
        core?.shutdown()
        core = nil
        layer = nil
    }

    deinit {
        // Rede de segurança se a janela sumir sem onDisappear. MpvCore é Sendable e shutdown é idempotente.
        core?.shutdown()
    }

    // MARK: - Ações

    func togglePause() {
        if isEnded, duration <= 0, let url = currentURL {
            load(url: url, title: currentTitle) // ao vivo: não há para onde voltar, reconecta
        } else if isEnded {
            core?.command(["seek", "0", "absolute"])
            core?.command(["set", "pause", "no"])
        } else {
            core?.command(["cycle", "pause"])
        }
    }

    func pause() { core?.command(["set", "pause", "yes"]) }

    func seek(to seconds: Double) {
        guard seconds.isFinite else { return }
        position = min(max(0, seconds), MpvCore.maxSaneSeconds)
        core?.command(["seek", String(format: "%.3f", position), "absolute"])
    }

    func seek(by delta: Double) {
        core?.command(["seek", String(format: "%.3f", delta), "relative"])
    }

    func setVolume(_ value: Double) {
        volume = min(max(value, 0), 100)
        core?.command(["set", "volume", String(format: "%.0f", volume)])
        if isMuted, volume > 0 { core?.command(["set", "mute", "no"]) }
    }

    func toggleMute() { core?.command(["cycle", "mute"]) }

    func selectAudio(_ id: Int) { core?.command(["set", "aid", String(id)]) }

    /// `nil` desliga a legenda.
    func selectSubtitle(_ id: Int?) { core?.command(["set", "sid", id.map(String.init) ?? "no"]) }

    // MARK: - Eventos

    private func apply(_ event: MpvEvent, generation eventGeneration: UInt64) {
        guard eventGeneration == MpvGeneration.global || eventGeneration == generation else { return }
        if case .failed = phase { return }
        switch event {
        case .timePos(let t): position = t
        case .duration(let d): duration = d
        case .pause(let p): isPaused = p
        case .pausedForCache(let p): pausedForCache = p
        case .seeking(let s): isSeeking = s
        case .volume(let v): volume = v
        case .mute(let m): isMuted = m
        case .eofReached(let e): isEnded = e
        case .tracks(let tracks):
            audioTracks = tracks.filter { $0.kind == .audio }
            subtitleTracks = tracks.filter { $0.kind == .sub }
        case .playbackRestart:
            phase = .playing
        case .endOfFile:
            isEnded = true // sem keep-open (ao vivo): o servidor encerrou o stream
        case .loadFailed(let code):
            if code == MpvErrorCode.videoOutputFailed { isFatal = true }
            phase = .failed(Self.message(for: code))
        }
    }

    /// Mensagem fixa por código. Nunca o texto da mpv (pode citar a URL com a senha).
    static func message(for code: Int32) -> String {
        switch code {
        case MpvErrorCode.loadingFailed:
            "Não foi possível carregar o filme. O servidor pode estar fora do ar ou o filme não está mais disponível."
        case MpvErrorCode.unknownFormat:
            "O formato deste arquivo não foi reconhecido."
        case MpvErrorCode.nothingToPlay:
            "O arquivo não tem áudio nem vídeo que possa ser reproduzido."
        case MpvErrorCode.audioOutputFailed:
            "Não foi possível iniciar o áudio."
        case MpvErrorCode.videoOutputFailed:
            "Não foi possível iniciar o vídeo."
        default:
            "Falha ao reproduzir o filme (código \(code))."
        }
    }
}
