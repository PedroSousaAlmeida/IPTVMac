import SwiftUI

/// Canal pedido pela lista: o canal e a lista em que ele estava (categoria/busca), para o zapping.
struct LiveTune: Identifiable {
    let id = UUID()
    let channel: LiveChannel
    let channels: [LiveChannel]
}

/// Player em modo AO VIVO, por cima da janela principal. Uma mpv só para a sessão inteira:
/// trocar de canal é `PlayerModel.load` (loadfile replace), sem recriar a camada nem a interface.
/// Sem barra de seek; selo "AO VIVO", programa atual/próximo no topo, ↑/↓ e Page Up/Down trocam
/// de canal dentro da lista, número digitado vai direto, L abre a lista por cima do vídeo.
/// Não grava nada no histórico de filmes/séries (só o "último canal", nos favoritos).
struct LivePlayerView: View {
    let client: XtreamClient
    let catalog: LiveCatalog
    let guide: EPGStore
    let onClose: () -> Void

    @State private var current: LiveChannel
    /// Canal passado ao último `model.load`/`start`. No debounce do zapping `current` já é o novo
    /// enquanto a mpv ainda abre o anterior: o "último canal" e o fallback usam este, não `current`.
    @State private var loaded: LiveChannel
    /// Lista do zapping/painel. Guardada (não computada no body): só troca para o catálogo inteiro
    /// quando um número digitado leva a um canal fora dela.
    @State private var zapList: [LiveChannel]
    @State private var format: LiveFormat = .ts
    @State private var model = PlayerModel()
    @State private var chrome = PlayerChrome()
    @State private var showList = false
    /// Número sendo digitado (OSD) e a espera para confirmar.
    @State private var typed = ""
    @State private var typedTask: Task<Void, Never>?
    /// Zapping: o OSD muda na hora; o stream só troca quando o usuário para de apertar.
    @State private var tuneTask: Task<Void, Never>?
    /// Espera o guia do canal atual (separada do `tuneTask`, que zera antes do download).
    @State private var guideTask: Task<Void, Never>?
    @State private var iinaError: String?

    init(tune: LiveTune, client: XtreamClient, catalog: LiveCatalog, guide: EPGStore, onClose: @escaping () -> Void) {
        self.client = client
        self.catalog = catalog
        self.guide = guide
        self.onClose = onClose
        _current = State(initialValue: tune.channel)
        _loaded = State(initialValue: tune.channel)
        _zapList = State(initialValue: tune.channels)
    }

    /// Opções da mpv para ao vivo: cache curto (entra rápido e fica perto do "agora") e
    /// reconexão automática quando o servidor derruba a conexão do stream.
    static let liveOptions: [(String, String)] = [
        ("cache", "yes"),
        ("cache-secs", "8"),
        ("demuxer-max-bytes", "32MiB"),
        ("demuxer-max-back-bytes", "4MiB"),
        ("demuxer-readahead-secs", "8"),
        ("stream-lavf-o", "reconnect=1,reconnect_streamed=1,reconnect_delay_max=5"),
        ("network-timeout", "15"),
        // Sem "parar no último quadro": EOF limpo do servidor vira `isEnded` e a tela oferece reconectar.
        ("keep-open", "no"),
    ]

    var body: some View {
        ZStack {
            Color.black
            MpvVideoView(model: model) { [chrome] window in if let window { chrome.window = window } }
                .onTapGesture(count: 2) { chrome.toggleFullScreen() }

            if model.isBuffering, tuneTask == nil {
                ProgressView().controlSize(.large).tint(.white)
                    .allowsHitTesting(false)
            }

            if case .failed = model.phase, tuneTask == nil {
                failure
            } else if model.isEnded, tuneTask == nil {
                ended
            }

            controls
                .opacity(chrome.controlsVisible || showList ? 1 : 0)
                .animation(.easeOut(duration: 0.2), value: chrome.controlsVisible)
                .allowsHitTesting(chrome.controlsVisible || showList)

            if !typed.isEmpty { typedOSD }

            if showList {
                ChannelPanel(channels: zapList, current: current.id, guide: guide, catalog: catalog,
                             onSelect: { tune($0, immediately: true) },
                             onClose: { showList = false })
                    .transition(.move(edge: .trailing).combined(with: .opacity))
            }
        }
        .ignoresSafeArea()
        .environment(\.colorScheme, .dark)
        .animation(.easeOut(duration: 0.18), value: showList)
        .onAppear {
            chrome.start(onClose: onClose)
            chrome.keyHandler = { [self] key in handleKey(key) }
            chrome.attach(model) { [self] in finishSession() }
            loaded = current
            model.start(url: streamURL(current, .ts), title: current.name, extraOptions: Self.liveOptions)
            loadGuide(current)
        }
        .onDisappear {
            finishSession()
            typedTask?.cancel()
            chrome.detach(model)
            chrome.stop()
        }
        .onChange(of: showList) { _, open in chrome.keepControlsVisible = open }
        .onChange(of: model.phase) { _, phase in
            switch phase {
            case .playing:
                catalog.lastChannelID = loaded.id // quem de fato começou a tocar
                chrome.showControls()
            case .failed:
                // .ts recusado: tenta o HLS (.m3u8) uma vez antes de mostrar o erro.
                // Falha fatal (mpv/vídeo não subiu) não é problema de formato: mostra o erro direto.
                guard tuneTask == nil, format == .ts, model.canRetry else { return }
                format = .m3u8
                load(loaded, .m3u8)
            case .loading:
                break
            }
        }
        .alert(
            "Não foi possível abrir no IINA",
            isPresented: Binding(get: { iinaError != nil }, set: { if !$0 { iinaError = nil } }),
            presenting: iinaError
        ) { _ in
            Button("OK", role: .cancel) {}
        } message: { Text($0) }
    }

    // MARK: Sintonia

    /// A URL tem a senha: montada na hora, só vai para a mpv (ou o IINA), nunca para log ou tela.
    private func streamURL(_ channel: LiveChannel, _ format: LiveFormat) -> URL {
        client.liveStreamURL(for: channel, format: format)
    }

    /// Troca de canal. Zapping com as setas: o OSD (nome, programa) atualiza na hora e o stream
    /// só é pedido depois de ~300ms sem nova troca, para não abrir conexão a cada tecla.
    private func tune(_ channel: LiveChannel, immediately: Bool = false) {
        guard channel.id != current.id || model.phase != .playing else { return }
        // Número digitado fora da lista atual: o zapping passa a andar pelo catálogo inteiro (uma vez).
        if !zapList.contains(where: { $0.id == channel.id }) {
            zapList = catalog.channels(in: .all)
        }
        current = channel
        format = .ts
        chrome.showControls()
        tuneTask?.cancel()
        guideTask?.cancel()
        let delay: Duration = immediately ? .zero : .milliseconds(300)
        tuneTask = Task { @MainActor in
            if delay > .zero { try? await Task.sleep(for: delay) }
            guard !Task.isCancelled else { return }
            load(channel, .ts)
            tuneTask = nil
            loadGuide(channel)
        }
    }

    private func load(_ channel: LiveChannel, _ format: LiveFormat) {
        loaded = channel
        model.load(url: streamURL(channel, format), title: channel.name)
    }

    private func loadGuide(_ channel: LiveChannel) {
        guideTask?.cancel()
        guideTask = Task { await guide.load(channel.id) }
    }

    /// Saída do player (onDisappear ou ⌘W): nada de task pendurada depois de a mpv fechar.
    private func finishSession() {
        tuneTask?.cancel()
        tuneTask = nil
        guideTask?.cancel()
        guideTask = nil
        model.close()
    }

    private func step(_ offset: Int) {
        let list = zapList
        guard !list.isEmpty else { return }
        let index = list.firstIndex { $0.id == current.id } ?? 0
        let next = ((index + offset) % list.count + list.count) % list.count // circular
        tune(list[next])
    }

    private func retry() {
        tuneTask?.cancel()
        tuneTask = nil
        format = .ts
        load(current, .ts)
    }

    // MARK: Teclado

    private func handleKey(_ key: PlayerChrome.Key) -> Bool {
        switch key {
        case .up: step(-1)
        case .down: step(1)
        case .pageUp: step(-10)
        case .pageDown: step(10)
        case .left, .right: break // ao vivo não tem seek
        case .l: showList.toggle()
        case .digit(let d): typeDigit(d)
        case .enter:
            guard !typed.isEmpty else { return false }
            commitTyped()
        case .escape:
            if !typed.isEmpty { typed = ""; typedTask?.cancel() } else if showList { showList = false } else { return false }
        case .space:
            // Ao vivo encerrado: espaço reconecta (o padrão tentaria "seek 0", que não existe aqui).
            guard model.isEnded else { return false }
            retry()
        case .f: return false
        }
        return true
    }

    private func typeDigit(_ digit: Int) {
        guard typed.count < 5 else { return }
        typed += String(digit)
        typedTask?.cancel()
        typedTask = Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(1300))
            guard !Task.isCancelled else { return }
            commitTyped()
        }
    }

    private func commitTyped() {
        typedTask?.cancel()
        let number = Int(typed)
        typed = ""
        guard let number, let channel = catalog.channel(number: number) else { return }
        tune(channel, immediately: true)
    }

    private var typedOSD: some View {
        let match = Int(typed).flatMap(catalog.channel(number:))
        return VStack(alignment: .trailing, spacing: 4) {
            Text(typed + "_")
                .font(.system(size: 44, weight: .bold, design: .rounded))
                .monospacedDigit()
                .foregroundStyle(.white)
            Text(match?.name ?? "Canal não encontrado")
                .font(Theme.meta)
                .foregroundStyle(match == nil ? .white.opacity(0.5) : Theme.tungsten)
                .lineLimit(1)
        }
        .padding(.horizontal, 20).padding(.vertical, 12)
        .background(.black.opacity(0.7), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topTrailing)
        .padding(.top, 90)
        .padding(.trailing, showList ? 380 : 28)
        .allowsHitTesting(false)
    }

    // MARK: Erro

    private var failure: some View {
        CinemaEmptyState(symbol: "antenna.radiowaves.left.and.right.slash",
                         title: "Não foi possível sintonizar \(current.name)",
                         message: failureMessage) {
            HStack(spacing: 12) {
                if model.canRetry {
                    Button("Tentar de novo") { retry() }
                        .buttonStyle(TungstenButtonStyle())
                }
                Button("Voltar") { chrome.requestClose() }
                    .buttonStyle(OutlineButtonStyle())
                Button("Abrir no IINA") { openInIINA() }
                    .buttonStyle(.bordered)
                    .controlSize(.large)
            }
        }
        .background(Theme.velvet.opacity(0.92))
    }

    /// Texto fixo: nunca a mensagem da mpv (pode citar a URL com a senha).
    private var failureMessage: String {
        if !model.canRetry {
            return "O player de vídeo não pôde ser iniciado. Feche e abra o canal de novo; se continuar, reinicie o app."
        }
        return "O canal pode estar fora do ar ou o servidor recusou a conexão. Use ↑/↓ para tentar outro canal."
    }

    /// O servidor encerrou o stream (EOF limpo): ao vivo não tem "voltar ao início", só reconectar.
    private var ended: some View {
        CinemaEmptyState(symbol: "antenna.radiowaves.left.and.right",
                         title: "A transmissão de \(current.name) foi encerrada",
                         message: "O servidor parou de enviar o sinal. Reconecte ou use ↑/↓ para outro canal.") {
            HStack(spacing: 12) {
                Button("Reconectar") { retry() }
                    .buttonStyle(TungstenButtonStyle())
                Button("Voltar") { chrome.requestClose() }
                    .buttonStyle(OutlineButtonStyle())
            }
        }
        .background(Theme.velvet.opacity(0.92))
    }

    // MARK: Controles

    private var controls: some View {
        VStack(spacing: 0) {
            topBar
            Spacer(minLength: 0)
            bottomBar
        }
        .foregroundStyle(.white)
        .padding(.trailing, showList ? 360 : 0)
    }

    private var topBar: some View {
        HStack(alignment: .top, spacing: 14) {
            Button { chrome.requestClose() } label: {
                Label("Voltar", systemImage: "chevron.left")
                    .font(.system(size: 13, weight: .semibold))
                    .padding(.horizontal, 12).padding(.vertical, 6)
                    .background(.black.opacity(0.45), in: Capsule())
                    .contentShape(Capsule())
            }
            .buttonStyle(.plain)
            .help("Voltar (Esc)")

            ChannelLogo(channel: current, onDark: true)
                .frame(width: 72, height: 50)

            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 10) {
                    LiveBadge()
                    if let number = current.num {
                        Text(String(number))
                            .font(.system(size: 15, weight: .bold, design: .rounded))
                            .monospacedDigit()
                            .foregroundStyle(Theme.tungsten)
                    }
                    Text(current.name)
                        .font(Theme.section)
                        .lineLimit(1)
                }
                TimelineView(.periodic(from: .now, by: 30)) { context in
                    ProgramLine(guide: guide.nowNext(for: current.id, at: context.date), now: context.date, onDark: true)
                        .frame(maxWidth: 420, alignment: .leading)
                }
            }
            Spacer()
            Button("Abrir no IINA") { openInIINA() }
                .help("Abre este canal no IINA")
        }
        .padding(.leading, chrome.isFullScreen ? 16 : 84)
        .padding(.trailing, 16)
        .padding(.top, chrome.isFullScreen ? 12 : 8)
        .padding(.bottom, 28)
        .background(LinearGradient(colors: [.black.opacity(0.75), .clear], startPoint: .top, endPoint: .bottom))
        .onHover { chrome.hoveringControls = $0; chrome.showControls() }
    }

    private var bottomBar: some View {
        HStack(spacing: 16) {
            if model.isEnded {
                iconButton("arrow.clockwise", help: "Reconectar (espaço)") { retry() }
            } else {
                iconButton(model.isPaused ? "play.fill" : "pause.fill", help: "Reproduzir/pausar (espaço)") {
                    model.togglePause()
                }
            }
            iconButton("chevron.up", help: "Canal anterior (↑)") { step(-1) }
            iconButton("chevron.down", help: "Próximo canal (↓)") { step(1) }
            iconButton(catalog.isFavorite(current.id) ? "star.fill" : "star",
                       help: catalog.isFavorite(current.id) ? "Remover dos favoritos" : "Adicionar aos favoritos") {
                catalog.toggleFavorite(current.id)
            }
            iconButton("list.bullet.rectangle", help: "Lista de canais (L)") { showList.toggle() }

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
        .padding(.horizontal, 16).padding(.vertical, 12)
        .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 12))
        .padding(16)
        .onHover { chrome.hoveringControls = $0; chrome.showControls() }
    }

    private var volumeIcon: String {
        if model.isMuted || model.volume == 0 { return "speaker.slash.fill" }
        return model.volume < 50 ? "speaker.wave.1.fill" : "speaker.wave.3.fill"
    }

    private var audioMenu: some View {
        Menu {
            if model.audioTracks.isEmpty { Text("Sem faixas de áudio") }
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
        let url = streamURL(current, format)
        Task { iinaError = await IINALauncher.open(url) }
    }
}

/// Selo vermelho "AO VIVO".
struct LiveBadge: View {
    var body: some View {
        HStack(spacing: 5) {
            Circle().fill(.white).frame(width: 6, height: 6)
            Text("AO VIVO")
                .font(.system(size: 10.5, weight: .heavy, design: .rounded))
                .tracking(0.6)
        }
        .foregroundStyle(.white)
        .padding(.horizontal, 8).padding(.vertical, 4)
        .background(Color(hex: 0xD7263D), in: Capsule())
        .accessibilityLabel("Ao vivo")
    }
}

/// Painel lateral (tecla L) com a lista de canais por cima do vídeo. Fundo sólido translúcido
/// (sem blur ao vivo sobre o vídeo). Clique troca o canal na hora.
private struct ChannelPanel: View {
    let channels: [LiveChannel]
    let current: Int
    let guide: EPGStore
    let catalog: LiveCatalog
    let onSelect: (LiveChannel) -> Void
    let onClose: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text("Canais")
                    .font(Theme.section)
                Text(CatalogKind.live.countText(channels.count))
                    .font(Theme.meta)
                    .foregroundStyle(.white.opacity(0.55))
                Spacer()
                Button(action: onClose) {
                    Image(systemName: "xmark").font(.system(size: 12, weight: .bold))
                        .frame(width: 26, height: 26)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .help("Fechar lista (L)")
            }
            .padding(.horizontal, 16)
            .padding(.top, 44)
            .padding(.bottom, 10)

            ScrollViewReader { proxy in
                ScrollView {
                    TimelineView(.periodic(from: .now, by: 30)) { context in
                        LazyVStack(spacing: 2) {
                            ForEach(channels) { channel in
                                PanelRow(channel: channel, isCurrent: channel.id == current, now: context.date,
                                         guide: guide, catalog: catalog, onSelect: onSelect)
                                    .onAppear { guide.request(channel.id) }
                                    // O guia do canal atual é o do topo do player: não cancela ao
                                    // rolar a linha para fora nem ao fechar o painel.
                                    .onDisappear { if channel.id != current { guide.cancel(channel.id) } }
                            }
                        }
                        .padding(.horizontal, 8)
                        .padding(.bottom, 16)
                    }
                }
                .onAppear { proxy.scrollTo(current, anchor: .center) }
                .onChange(of: current) { withAnimation { proxy.scrollTo(current, anchor: .center) } }
            }
        }
        .foregroundStyle(.white)
        .frame(width: 360)
        .frame(maxHeight: .infinity)
        .background(.black.opacity(0.82))
        .frame(maxWidth: .infinity, alignment: .trailing)
    }

}

/// Linha do painel. Lê o guia no próprio body: a resposta de EPG de 1 canal não refaz o painel todo.
private struct PanelRow: View {
    let channel: LiveChannel
    let isCurrent: Bool
    let now: Date
    let guide: EPGStore
    let catalog: LiveCatalog
    let onSelect: (LiveChannel) -> Void

    var body: some View {
        Button { onSelect(channel) } label: {
            HStack(spacing: 10) {
                Text(channel.num.map(String.init) ?? "")
                    .font(.system(size: 12, weight: .semibold, design: .rounded))
                    .monospacedDigit()
                    .foregroundStyle(isCurrent ? Theme.tungsten : .white.opacity(0.5))
                    .frame(width: 34, alignment: .trailing)
                ChannelLogo(channel: channel, onDark: true)
                    .frame(width: 48, height: 34)
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 4) {
                        Text(channel.name)
                            .font(.system(size: 13, weight: .semibold))
                            .lineLimit(1)
                        if catalog.isFavorite(channel.id) {
                            Image(systemName: "star.fill").font(.system(size: 9)).foregroundStyle(Theme.tungsten)
                        }
                    }
                    if let program = guide.nowNext(for: channel.id, at: now)?.now {
                        Text(program.title)
                            .font(.system(size: 11))
                            .foregroundStyle(.white.opacity(0.6))
                            .lineLimit(1)
                        TimeProgress(fraction: program.progress(at: now))
                    }
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 8).padding(.vertical, 6)
            .background(isCurrent ? Theme.tungsten.opacity(0.18) : .clear,
                        in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}
