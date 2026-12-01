import AppKit
import SwiftUI

/// O que tocar: título já pronto para a tela, URL (com a senha: só vive em memória, nunca é
/// logada nem mostrada) e, para séries, o próximo episódio.
struct Playback: Identifiable {
    let id = UUID()
    let title: String
    let url: URL
    /// Para gravar o progresso (continuar assistindo / já vi). nil = não grava.
    var watch: WatchContext?
    var next: Next?
    /// Onde começar quando não há `watch` (vídeo vindo de outra lista, que não grava histórico).
    var startAt: Double?
    /// O que procurar nas outras listas se este vídeo não abrir ("Tentar em outra lista").
    var lookup: MediaLookup?
    /// Listas já tentadas para este título (a lista em uso entra sempre).
    var triedListIDs: Set<String> = []
    /// Nome da lista de onde veio, quando não é a lista em uso (aviso no topo do player).
    var sourceListName: String?

    /// Onde a mpv começa.
    var effectiveStartAt: Double? { watch?.startAt ?? startAt }

    struct Next {
        /// Ex.: "T1E4 · Título".
        let label: String
        let make: @MainActor () -> Playback
    }
}

/// Procura o vídeo que falhou em outra lista: o `Playback` novo, ou nil sem nada encontrado.
typealias AlternativeSearch = @MainActor (Playback) async -> Playback?

/// Player de vídeo com a libmpv (motor do IINA) e controles próprios. Toca por cima da janela
/// principal (quem mostra é o navegador do catálogo); `onClose` volta para onde o usuário estava.
///
/// O `PlayerChrome` (janela, tela cheia, teclado) vive aqui e sobrevive à troca de episódio;
/// cada vídeo é uma `PlayerSession` nova (mpv nova), então "Próximo episódio" não sai da tela cheia.
struct PlayerView: View {
    let onClose: () -> Void
    let watchStore: WatchStore?
    /// nil: sem outras listas, o botão "Tentar em outra lista" não aparece.
    let findAlternative: AlternativeSearch?

    @State private var current: Playback
    @State private var chrome = PlayerChrome()

    init(playback: Playback, watchStore: WatchStore? = nil, findAlternative: AlternativeSearch? = nil,
         onClose: @escaping () -> Void) {
        self.onClose = onClose
        self.watchStore = watchStore
        self.findAlternative = findAlternative
        _current = State(initialValue: playback)
    }

    init(title: String, url: URL, onClose: @escaping () -> Void) {
        self.init(playback: Playback(title: title, url: url), onClose: onClose)
    }

    var body: some View {
        PlayerSession(playback: current, chrome: chrome, watchStore: watchStore, onNext: playNext,
                      findAlternative: findAlternative,
                      // Mesma tela (e tela cheia), sessão nova da mpv.
                      onAlternative: { current = $0 })
            .id(current.id)
            .onAppear { chrome.start(onClose: onClose) }
            // Sempre que o player sai da tela: solta monitor, observers e cursor (a mpv para na sessão).
            .onDisappear { chrome.stop() }
    }

    private func playNext() {
        guard let next = current.next else { return }
        current = next.make()
    }
}

extension PlayerView {
    /// "1:02:03" / "4:05" (mesmo formato dos controles do player).
    static func format(_ seconds: Double) -> String { PlayerSession.format(seconds) }
}

/// Um vídeo tocando: dona da `PlayerModel` (uma mpv por sessão) e dos controles.
private struct PlayerSession: View {
    let playback: Playback
    let chrome: PlayerChrome
    let watchStore: WatchStore?
    let onNext: () -> Void
    let findAlternative: AlternativeSearch?
    let onAlternative: (Playback) -> Void

    @State private var model = PlayerModel()
    @State private var alternative: AlternativeState = .idle
    /// Gravação do progresso e encerramento da sessão (dono da tarefa periódica de 10s).
    @State private var recorder = ProgressRecorder()
    @State private var scrubValue: Double?
    @State private var iinaError: String?

    private var title: String { playback.title }
    private var url: URL { playback.url }

    var body: some View {
        ZStack {
            Color.black
            // Só repassa janela não nula: a sessão anterior, ao sair, não pode zerar a janela da atual.
            MpvVideoView(model: model) { [chrome] window in if let window { chrome.window = window } }
                .onTapGesture(count: 2) { chrome.toggleFullScreen() }

            if model.isBuffering {
                ProgressView().controlSize(.large).tint(.white)
                    .allowsHitTesting(false)
            }

            if case .failed(let message) = model.phase {
                failure(message)
            } else {
                controls
                    .opacity(chrome.controlsVisible ? 1 : 0)
                    .animation(.easeOut(duration: 0.2), value: chrome.controlsVisible)
                    .allowsHitTesting(chrome.controlsVisible)
                if model.isEnded, let next = playback.next {
                    nextUpCard(next)
                        .transition(.opacity)
                }
            }
        }
        .ignoresSafeArea()
        .onAppear {
            model.start(url: url, title: title, startAt: playback.effectiveStartAt)
            recorder.begin(model: model, context: playback.watch, store: watchStore)
            // O chrome chama o finish também no ⌘W (onDisappear pode não vir com a janela fechando).
            chrome.attach(model) { [recorder] in recorder.finish() }
        }
        .onDisappear {
            recorder.finish() // grava, recarrega o histórico e fecha a mpv (idempotente)
            chrome.detach(model)
        }
        .onChange(of: model.isPaused) {
            chrome.showControls()
            if model.isPaused { recorder.save() }
        }
        // Se abrir demorar mais que o auto-esconder, agenda de novo quando começar a tocar.
        .onChange(of: model.phase) { if model.phase == .playing { chrome.showControls() } }
        .onChange(of: model.isEnded) {
            chrome.showControls()
            if model.isEnded { recorder.save() }
        }
        .onChange(of: scrubValue != nil) { _, scrubbing in chrome.isScrubbing = scrubbing }
        .animation(.easeOut(duration: 0.2), value: model.isEnded)
        .alert(
            "Não foi possível abrir no IINA",
            isPresented: Binding(get: { iinaError != nil }, set: { if !$0 { iinaError = nil } }),
            presenting: iinaError
        ) { _ in
            Button("OK", role: .cancel) {}
        } message: { Text($0) }
    }

    /// Fim do episódio: cartão com o próximo (sem tocar sozinho; o usuário decide).
    private func nextUpCard(_ next: Playback.Next) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("A seguir")
                .font(Theme.meta.weight(.semibold))
                .foregroundStyle(Theme.tungsten)
            Text(next.label)
                .font(Theme.section)
                .foregroundStyle(.white)
                .lineLimit(2)
            HStack(spacing: 10) {
                Button(action: onNext) {
                    Label("Próximo episódio", systemImage: "forward.end.fill")
                }
                .buttonStyle(TungstenButtonStyle())
                Button("Voltar") { chrome.requestClose() }
                    .buttonStyle(OutlineButtonStyle())
            }
            .padding(.top, 4)
        }
        .padding(20)
        .frame(width: 340, alignment: .leading)
        .background(.black.opacity(0.72), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .environment(\.colorScheme, .dark)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomTrailing)
        .padding(.trailing, 28)
        .padding(.bottom, 120) // acima da barra de controles
    }

    private func failure(_ message: String) -> some View {
        CinemaEmptyState(symbol: "exclamationmark.triangle", title: "Não foi possível reproduzir", message: message) {
            VStack(spacing: 14) {
                HStack(spacing: 12) {
                    Button("Voltar") { chrome.requestClose() }
                        .buttonStyle(TungstenButtonStyle())
                    if findAlternative != nil, playback.lookup != nil {
                        Button {
                            tryAlternative()
                        } label: {
                            if alternative == .searching {
                                HStack(spacing: 6) {
                                    ProgressView().controlSize(.small)
                                    Text("Procurando…")
                                }
                            } else {
                                Label("Tentar em outra lista", systemImage: "arrow.triangle.branch")
                            }
                        }
                        .buttonStyle(.bordered)
                        .controlSize(.large)
                        .disabled(alternative == .searching)
                    }
                    Button("Abrir no IINA") { openInIINA() }
                        .buttonStyle(.bordered)
                        .controlSize(.large)
                }
                if alternative == .notFound {
                    Text("Não encontramos este título nas outras listas.")
                        .font(.callout)
                        .foregroundStyle(Theme.dim)
                }
            }
        }
        .background(Theme.velvet)
    }

    private enum AlternativeState { case idle, searching, notFound }

    private func tryAlternative() {
        guard let findAlternative, alternative != .searching else { return }
        alternative = .searching
        Task {
            // Achou: a PlayerView troca de sessão (esta some). Não achou: avisa aqui mesmo.
            if let found = await findAlternative(playback) {
                onAlternative(found)
            } else {
                alternative = .notFound
            }
        }
    }

    // MARK: - Controles

    private var controls: some View {
        VStack(spacing: 0) {
            topBar
            Spacer(minLength: 0)
            bottomBar
        }
        .foregroundStyle(.white)
        .environment(\.colorScheme, .dark)
    }

    private var topBar: some View {
        HStack(spacing: 14) {
            Button { chrome.requestClose() } label: {
                Label("Voltar", systemImage: "chevron.left")
                    .font(.system(size: 13, weight: .semibold))
                    .padding(.horizontal, 12).padding(.vertical, 6)
                    .background(.black.opacity(0.45), in: Capsule())
                    .contentShape(Capsule())
            }
            .buttonStyle(.plain)
            .help("Voltar (Esc)")

            Text(title)
                .font(Theme.section)
                .lineLimit(1)
            if let source = playback.sourceListName {
                Label("Da lista \(source)", systemImage: "arrow.triangle.branch")
                    .font(.caption.weight(.semibold))
                    .lineLimit(1)
                    .padding(.horizontal, 8).padding(.vertical, 3)
                    .background(.black.opacity(0.45), in: Capsule())
                    .help("A lista em uso não abriu este vídeo; ele está tocando pela lista \(source).")
            }
            Spacer()
            if let next = playback.next {
                Button { onNext() } label: {
                    Label("Próximo episódio", systemImage: "forward.end.fill")
                }
                .help("Próximo: \(next.label)")
            }
            Button("Abrir no IINA") { openInIINA() }
                .help("Abre no IINA")
        }
        // Fora da tela cheia, o conteúdo fica sob a barra de título: deixa espaço para os botões da janela.
        .padding(.leading, chrome.isFullScreen ? 16 : 84)
        .padding(.trailing, 16)
        .padding(.top, chrome.isFullScreen ? 12 : 8)
        .padding(.bottom, 24)
        .background(LinearGradient(colors: [.black.opacity(0.7), .clear], startPoint: .top, endPoint: .bottom))
        .onHover { chrome.hoveringControls = $0; chrome.showControls() }
    }

    private var bottomBar: some View {
        VStack(spacing: 8) {
            HStack(spacing: 10) {
                Text(Self.format(scrubValue ?? model.position))
                    .monospacedDigit().frame(minWidth: 56, alignment: .trailing)
                Slider(
                    value: Binding(
                        get: { scrubValue ?? model.position },
                        set: { scrubValue = $0 }
                    ),
                    in: 0...max(duration, 1),
                    onEditingChanged: { editing in
                        // Seek só ao soltar: em HTTP cada seek é uma requisição nova.
                        if !editing, let value = scrubValue {
                            model.seek(to: value)
                            scrubValue = nil
                        }
                        chrome.showControls()
                    }
                )
                .disabled(duration <= 0)
                Text(Self.format(duration))
                    .monospacedDigit().frame(minWidth: 56, alignment: .leading)
            }

            HStack(spacing: 16) {
                iconButton(model.isPaused || model.isEnded ? "play.fill" : "pause.fill",
                           help: "Reproduzir/pausar (espaço)") { model.togglePause() }
                iconButton("gobackward.10", help: "Voltar 10s (←)") { model.seek(by: -10) }
                iconButton("goforward.10", help: "Avançar 10s (→)") { model.seek(by: 10) }

                Spacer()

                iconButton(volumeIcon, help: "Mudo") { model.toggleMute() }
                Slider(value: Binding(get: { model.isMuted ? 0 : model.volume },
                                      set: { model.setVolume($0) }),
                       in: 0...100)
                    .frame(width: 100)

                audioMenu
                subtitleMenu

                iconButton(chrome.isFullScreen ? "arrow.down.right.and.arrow.up.left"
                                               : "arrow.up.left.and.arrow.down.right",
                           help: "Tela cheia (F)") { chrome.toggleFullScreen() }
            }
        }
        .padding(.horizontal, 16).padding(.vertical, 12)
        .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 12))
        .padding(16)
        .onHover { chrome.hoveringControls = $0; chrome.showControls() }
    }

    /// Duração só se for sensata (stream corrompido pode mandar 1e20).
    private var duration: Double {
        model.duration.isFinite && model.duration > 0 && model.duration < Self.maxSeconds ? model.duration : 0
    }

    private var volumeIcon: String {
        if model.isMuted || model.volume == 0 { return "speaker.slash.fill" }
        return model.volume < 50 ? "speaker.wave.1.fill" : "speaker.wave.3.fill"
    }

    private var audioMenu: some View {
        Menu {
            if model.audioTracks.isEmpty {
                Text("Sem faixas de áudio")
            }
            ForEach(model.audioTracks) { track in
                Toggle(track.label, isOn: Binding(get: { track.selected },
                                                  set: { if $0 { model.selectAudio(track.id) } }))
            }
        } label: {
            Image(systemName: "waveform")
        }
        .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize()
        .help("Faixa de áudio")
    }

    private var subtitleMenu: some View {
        Menu {
            Toggle("Desligada", isOn: Binding(get: { !model.subtitleTracks.contains { $0.selected } },
                                              set: { if $0 { model.selectSubtitle(nil) } }))
            ForEach(model.subtitleTracks) { track in
                Toggle(track.label, isOn: Binding(get: { track.selected },
                                                  set: { if $0 { model.selectSubtitle(track.id) } }))
            }
        } label: {
            Image(systemName: "captions.bubble")
        }
        .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize()
        .help("Legenda")
    }

    private func iconButton(_ systemName: String, help: String, action: @escaping () -> Void) -> some View {
        Button(action: { action(); chrome.showControls() }) {
            Image(systemName: systemName).font(.title3).frame(width: 28, height: 28)
        }
        .buttonStyle(.plain)
        .help(help)
    }

    private func openInIINA() {
        model.pause()
        Task { iinaError = await IINALauncher.open(url) }
    }

    /// Limite de exibição: 999 horas. Acima disso o valor é lixo do stream.
    private static let maxSeconds: Double = 999 * 3600

    static func format(_ seconds: Double) -> String {
        guard seconds.isFinite, seconds > 0 else { return "0:00" }
        let total = Int(min(seconds, maxSeconds)) // nunca converte Double fora da faixa de Int
        let h = total / 3600, m = (total % 3600) / 60, s = total % 60
        return h > 0 ? String(format: "%d:%02d:%02d", h, m, s) : String(format: "%d:%02d", m, s)
    }
}

// MARK: - Progresso

/// Grava o progresso de uma sessão e a encerra. Classe (não a struct da View) para o chrome
/// conseguir encerrar a sessão no ⌘W, e para a tarefa periódica não reter a `Playback`
/// (a URL com a senha): aqui só ficam o modelo e o `WatchContext`.
@MainActor
private final class ProgressRecorder {
    private weak var model: PlayerModel?
    private var context: WatchContext?
    private weak var store: WatchStore?
    private var saveTask: Task<Void, Never>?
    private var finished = false

    nonisolated init() {}

    func begin(model: PlayerModel, context: WatchContext?, store: WatchStore?) {
        guard !finished else { return }
        self.model = model
        self.context = context
        self.store = store
        guard context != nil, store != nil else { return }
        saveTask?.cancel()
        saveTask = Task { @MainActor [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(10))
                guard !Task.isCancelled, let self, !self.finished, let model = self.model else { return }
                if !model.isPaused, !model.isEnded { self.save() }
            }
        }
    }

    /// Grava no histórico (o SQLite roda no actor, fora da main). Só depois que o vídeo começou
    /// de verdade: sair durante o carregamento não pode apagar a posição salva com um zero.
    /// No fim do vídeo grava como visto (vale para qualquer chamada, não só a do fim).
    func save() {
        guard !finished, let context, let store, let model, model.phase == .playing else { return }
        let duration = model.duration.isFinite && model.duration > 0 ? model.duration : 0
        var position = model.position
        if model.isEnded, duration > 0 { position = max(position, duration) }
        guard position.isFinite, position > 0 else { return }
        store.record(context, position: position, duration: duration)
    }

    /// Fim da sessão (Voltar, Esc, próximo episódio ou janela fechando). Idempotente: grava a
    /// posição final, recarrega o histórico depois dessa gravação (capas, faixa e detalhes
    /// atualizados) e fecha a mpv. Depois disso não grava mais nada.
    func finish() {
        guard !finished else { return }
        saveTask?.cancel()
        saveTask = nil
        save() // antes do close: a posição ainda é a do vídeo
        finished = true
        if context != nil { store?.reload() }
        model?.close()
        model = nil
        context = nil
        store = nil
    }
}

// MARK: - Janela, teclado e auto-esconder

/// Tudo que o player faz na janela principal: monitor de teclado/mouse, tela cheia, título e
/// auto-esconder dos controles. O monitor só segura `self` fraco (nunca a struct da View), e
/// `stop()` (onDisappear) ou o `deinit` desfazem tudo.
@MainActor
@Observable
final class PlayerChrome {
    enum Key: Equatable {
        case space, left, right, up, down, f, escape
        /// Usadas pelo modo ao vivo (troca de canal, número digitado, lista); o player de filmes ignora.
        case pageUp, pageDown, enter, l, digit(Int)
    }

    private(set) var isFullScreen = false
    private(set) var controlsVisible = true
    @ObservationIgnored var hoveringControls = false
    @ObservationIgnored var isScrubbing = false {
        didSet { if !isScrubbing { showControls() } }
    }
    /// Painel por cima do vídeo aberto (lista de canais do ao vivo): não esconde controles nem cursor.
    @ObservationIgnored var keepControlsVisible = false {
        didSet { if !keepControlsVisible { showControls() } }
    }

    @ObservationIgnored weak var window: NSWindow? {
        didSet {
            guard window !== oldValue else { return }
            // Depois do stop() a view ainda pode reentrar numa janela no meio da saída: ignora.
            guard !stopped || window == nil else { window = nil; return }
            restoreWindow(oldValue)
            observeWindow(window)
            guard let window else { return }
            window.acceptsMouseMovedEvents = true
            isFullScreen = window.styleMask.contains(.fullScreen)
            wasFullScreen = isFullScreen
            savedTitleVisibility = window.titleVisibility
            window.titleVisibility = .hidden // o título da janela não fica por cima do vídeo
        }
    }

    @ObservationIgnored private weak var model: PlayerModel?
    /// Modo ao vivo: decide a tecla antes do padrão. `true` = tratada (o padrão não roda).
    @ObservationIgnored var keyHandler: ((Key) -> Bool)?
    /// Encerra a sessão atual (grava o progresso e fecha a mpv); usado quando a janela fecha.
    @ObservationIgnored private var finishSession: (() -> Void)?
    @ObservationIgnored private var onClose: (() -> Void)?
    @ObservationIgnored private var hideTask: Task<Void, Never>?
    @ObservationIgnored private var wasFullScreen = false
    @ObservationIgnored private var stopped = false
    @ObservationIgnored private var savedTitleVisibility: NSWindow.TitleVisibility?
    /// Monitor e observers numa caixa Sendable para o `deinit` (nonisolated) conseguir remover.
    @ObservationIgnored private let tokens = Tokens()

    nonisolated init() {}

    deinit {
        tokens.removeAll()
    }

    // MARK: Ciclo de vida

    func start(onClose: @escaping () -> Void) {
        self.onClose = onClose
        installMonitor()
        showControls()
    }

    /// Sessão (vídeo) atual. Na troca de episódio a nova chega antes ou depois da saída da antiga.
    func attach(_ model: PlayerModel, finish: @escaping () -> Void) {
        self.model = model
        finishSession = finish
        // A sessão anterior pode sair sem o onHover(false): não herda hover nem arraste.
        hoveringControls = false
        isScrubbing = false // didSet já reagenda o auto-esconder
        showControls()
    }

    func detach(_ model: PlayerModel) {
        guard self.model === model else { return }
        self.model = nil
        finishSession = nil
    }

    /// Idempotente. Remove monitor e observers, devolve título e cursor, cancela o auto-esconder.
    func stop() {
        stopped = true
        hoveringControls = false
        isScrubbing = false // antes de cancelar: o didSet agenda um auto-esconder
        keepControlsVisible = false
        hideTask?.cancel()
        hideTask = nil
        tokens.removeMonitor()
        let current = window
        window = nil // didSet: remove observers e restaura o título
        if let current, current.styleMask.contains(.fullScreen), !wasFullScreen {
            current.toggleFullScreen(nil) // a tela cheia foi do player: sai dela junto
        }
        NSCursor.setHiddenUntilMouseMoves(false)
        onClose = nil
        finishSession = nil
        keyHandler = nil
        model = nil
    }

    /// Botão Voltar / Esc fora da tela cheia.
    func requestClose() {
        let close = onClose
        stop()
        close?()
    }

    func toggleFullScreen() {
        window?.toggleFullScreen(nil)
    }

    // MARK: Auto-esconder

    func showControls() {
        controlsVisible = true
        hideTask?.cancel()
        hideTask = Task { @MainActor [weak self] in
            try? await Task.sleep(for: .seconds(2.5))
            guard let self, !Task.isCancelled, let model = self.model,
                  !model.isPaused, !model.isEnded, model.phase == .playing,
                  !self.hoveringControls, !self.isScrubbing, !self.keepControlsVisible else { return }
            self.controlsVisible = false
            if self.window?.isKeyWindow == true { NSCursor.setHiddenUntilMouseMoves(true) }
        }
    }

    // MARK: Teclado e mouse

    private func installMonitor() {
        tokens.removeMonitor()
        tokens.monitor = NSEvent.addLocalMonitorForEvents(matching: [.keyDown, .mouseMoved, .leftMouseDragged]) {
            [weak self] event in
            // Só passa tipos Sendable para dentro do assumeIsolated (NSEvent não é).
            let isKey = event.type == .keyDown
            let key = isKey ? Self.key(for: event) : nil
            let eventWindow = event.window.map(ObjectIdentifier.init)
            let swallow = MainActor.assumeIsolated { () -> Bool in
                guard let self, let window = self.window, eventWindow == ObjectIdentifier(window) else {
                    return false
                }
                guard isKey else { self.showControls(); return false }
                guard let key, self.accepts(key) else { return false }
                self.handle(key)
                return true
            }
            return swallow ? nil : event
        }
    }

    /// Teclas do ao vivo só são engolidas quando há modo ao vivo; no filme seguem para a janela.
    private func accepts(_ key: Key) -> Bool {
        switch key {
        case .pageUp, .pageDown, .enter, .l, .digit: keyHandler != nil
        default: true
        }
    }

    private func handle(_ key: Key) {
        guard let model else { return }
        showControls()
        if let keyHandler, keyHandler(key) { return }
        switch key {
        case .space: model.togglePause()
        case .left: model.seek(by: -10)
        case .right: model.seek(by: 10)
        case .up: model.setVolume(model.volume + 5)
        case .down: model.setVolume(model.volume - 5)
        case .f: toggleFullScreen()
        case .escape:
            // Na janela única, Esc primeiro sai da tela cheia; só depois sai do player.
            if window?.styleMask.contains(.fullScreen) == true { toggleFullScreen() } else { requestClose() }
        case .pageUp, .pageDown, .enter, .l, .digit: break
        }
    }

    // MARK: Janela

    private func observeWindow(_ window: NSWindow?) {
        tokens.removeObservers()
        guard let window else { return }
        let center = NotificationCenter.default
        var list = [NSWindow.didEnterFullScreenNotification, NSWindow.didExitFullScreenNotification].map { name in
            center.addObserver(forName: name, object: window, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated {
                    self?.isFullScreen = self?.window?.styleMask.contains(.fullScreen) ?? false
                }
            }
        }
        // Janela fechada com o player aberto (⌘W): grava o progresso, cancela a gravação periódica
        // e para a mpv mesmo se o onDisappear não vier.
        list.append(center.addObserver(forName: NSWindow.willCloseNotification, object: window, queue: .main) {
            [weak self] _ in
            MainActor.assumeIsolated {
                self?.finishSession?()
                self?.model?.close()
                self?.stop()
            }
        })
        tokens.observers = list
    }

    private func restoreWindow(_ window: NSWindow?) {
        if let window, let savedTitleVisibility { window.titleVisibility = savedTitleVisibility }
        savedTitleVisibility = nil
    }

    private nonisolated static func key(for event: NSEvent) -> Key? {
        let mods = event.modifierFlags.intersection([.command, .control, .option])
        guard mods.isEmpty else { return nil } // deixa ⌘W, ⌘Q etc. com o sistema
        switch event.keyCode {
        case 49: return .space
        case 123: return .left
        case 124: return .right
        case 126: return .up
        case 125: return .down
        case 53: return .escape
        case 116: return .pageUp
        case 121: return .pageDown
        case 36, 76: return .enter
        default:
            switch event.charactersIgnoringModifiers?.lowercased() {
            case "f": return .f
            case "l": return .l
            case let c? where c.count == 1: return Int(c).map(Key.digit) // Int() só aceita 0-9 ASCII
            default: return nil
            }
        }
    }

    /// Tokens do NSEvent/NotificationCenter. As duas APIs de remoção aceitam qualquer thread
    /// (o deinit do PlayerChrome pode não rodar isolado na main).
    private final class Tokens: @unchecked Sendable {
        var monitor: Any?
        var observers: [NSObjectProtocol] = []

        func removeMonitor() {
            if let monitor { NSEvent.removeMonitor(monitor) }
            monitor = nil
        }

        func removeObservers() {
            observers.forEach { NotificationCenter.default.removeObserver($0) }
            observers = []
        }

        func removeAll() {
            removeMonitor()
            removeObservers()
        }
    }
}
