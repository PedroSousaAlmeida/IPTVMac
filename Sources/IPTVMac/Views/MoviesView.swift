import SwiftUI

/// Tela principal (depois do login): seletor Filmes | Séries | TV ao vivo no topo da sidebar, lembrando a
/// última escolha. O nome continua `MoviesView` porque é o que o `RootView` monta.
struct MoviesView: View {
    let client: XtreamClient
    @Environment(SessionStore.self) private var session
    @State private var library: Library?

    var body: some View {
        Group {
            if let library {
                LibraryBrowser(library: library)
                    // Biblioteca nova (outra conta) = navegador novo: zera detalhes, player e caches de infos.
                    .id(ObjectIdentifier(library))
            } else {
                Theme.velvet.ignoresSafeArea()
            }
        }
        // Uma biblioteca por conta: se as credenciais mudarem, recria (e lê o cache da nova conta).
        .task(id: client.credentials) {
            library?.cancelLoads()
            let credentials = client.credentials
            // Catálogo que falha ao atualizar avisa a sessão, que confere se a lista caiu (failover).
            library = Library(client: client) { [weak session] in session?.reportFailure(of: credentials) }
        }
    }
}

/// Catálogos e caches de detalhes de uma conta. Cada seção só começa a carregar quando é aberta.
@MainActor
final class Library {
    let client: XtreamClient
    let movies: MovieCatalog
    let series: SeriesCatalog
    let movieInfo: MovieInfoStore
    let seriesInfo: SeriesInfoStore
    /// Histórico da conta (continuar assistindo / já vi). Mesmo hash do cache: nunca a senha.
    let watch: WatchStore
    /// TV ao vivo: canais (com favoritos e último canal, no SQLite da conta) e guia (EPG).
    let live: LiveCatalog
    let guide: EPGStore
    private var loads: [Task<Void, Never>] = []

    init(client: XtreamClient, onFailure: (@MainActor () -> Void)? = nil) {
        self.client = client
        watch = WatchStore(accountKey: CatalogCache.key(for: client.credentials))
        watch.reload()
        // Favoritos de filmes e séries no mesmo SQLite da conta (kinds "movie" e "series").
        movies = MovieCatalog(client: client, history: watch.history)
        series = SeriesCatalog(client: client, history: watch.history)
        movieInfo = MovieInfoStore(client: client)
        seriesInfo = SeriesInfoStore(client: client)
        live = LiveCatalog(client: client, history: watch.history)
        guide = EPGStore(client: client)
        movies.onRefreshFailure = onFailure
        series.onRefreshFailure = onFailure
        live.onRefreshFailure = onFailure
    }

    /// Task própria (não a `.task` da View): trocar de seção no meio do download não cancela a
    /// primeira carga, que só acontece uma vez.
    func start(_ section: LibrarySection) {
        switch section {
        case .movies: guard !movies.wasStarted else { return }; let c = movies; loads.append(Task { await c.start() })
        case .series: guard !series.wasStarted else { return }; let c = series; loads.append(Task { await c.start() })
        case .live: guard !live.wasStarted else { return }; let c = live; loads.append(Task { await c.start() })
        }
    }

    /// "Atualizar agora" das Configurações: atualiza o que já foi aberto.
    func refreshStarted() {
        if movies.wasStarted { let c = movies; loads.append(Task { await c.refresh() }) }
        if series.wasStarted { let c = series; loads.append(Task { await c.refresh() }) }
        if live.wasStarted { let c = live; loads.append(Task { await c.refresh() }) }
    }

    /// Conta encerrada (logout/troca): cancela as cargas e fecha os catálogos, para que nenhum
    /// refresh em curso grave o cache em disco depois.
    func cancelLoads() {
        loads.forEach { $0.cancel() }
        loads = []
        movies.close()
        series.close()
        live.close()
        guide.cancelAll()
    }
}

/// Seção visível + player por cima da janela inteira.
private struct LibraryBrowser: View {
    let library: Library

    @Environment(SessionStore.self) private var session
    @AppStorage("library.section") private var section: LibrarySection = .movies
    /// O que está tocando por cima de sidebar e grade.
    @State private var playing: Playback?
    /// Canal ao vivo tocando (player próprio, sem histórico).
    @State private var tuned: LiveTune?
    @State private var iinaError: String?

    private var client: XtreamClient { library.client }

    var body: some View {
        ZStack {
            browser
                .allowsHitTesting(!isPlaying)
                .accessibilityHidden(isPlaying)
                // Desliga também os atalhos (⌘1, ⌘2, ⌘R) dos botões escondidos atrás do player.
                .disabled(isPlaying)

            if let playing {
                // Por cima de sidebar e grade, sem toolbar. Sair volta para detalhes ou grade.
                // O histórico é recarregado pela própria sessão do player, depois da gravação final.
                PlayerView(playback: playing, watchStore: library.watch,
                           findAlternative: session.lists.count > 1 ? alternativeSearch : nil) {
                    self.playing = nil
                }
                    .id(playing.id)
                    .zIndex(1)
            }

            if let tuned {
                // Uma sessão (uma mpv) para todo o zapping; trocar de canal não recria a view.
                LivePlayerView(tune: tuned, client: client, catalog: library.live, guide: library.guide) {
                    self.tuned = nil
                }
                    .id(tuned.id)
                    .zIndex(1)
            }
        }
        .toolbar(isPlaying ? .hidden : .automatic, for: .windowToolbar)
        .onChange(of: section, initial: true) { library.start(section) }
        .onChange(of: session.catalogRefreshRequest) { library.refreshStarted() }
        // O failover automático espera o vídeo acabar (nunca troca de lista no meio dele).
        .onChange(of: isPlaying, initial: true) { session.isPlaybackActive = isPlaying }
        .onDisappear {
            library.cancelLoads()
            session.isPlaybackActive = false
        }
        .alert(
            "Não foi possível abrir no IINA",
            isPresented: Binding(get: { iinaError != nil }, set: { if !$0 { iinaError = nil } }),
            presenting: iinaError
        ) { _ in
            Button("OK", role: .cancel) {}
        } message: { Text($0) }
    }

    private var isPlaying: Bool { playing != nil || tuned != nil }

    @ViewBuilder
    private var browser: some View {
        switch section {
        case .movies:
            CatalogBrowser(catalog: library.movies, section: $section, watch: library.watch,
                           isPlaying: isPlaying,
                           quickPlay: { movie, startAt in play(moviePlayback(movie, startAt: startAt)) }) { movie, _ in
                let progress = library.watch.progress(for: WatchKey(kind: .movie, id: movie.id))
                MovieDetailView(movie: movie, store: library.movieInfo, progress: progress,
                                onPlay: { play(moviePlayback(movie, startAt: $0)) },
                                onOpenInIINA: { openInIINA(client.streamURL(for: movie)) },
                                onToggleWatched: { library.watch.setWatched(movie, !(progress?.watched ?? false)) },
                                isFavorite: library.movies.isFavorite(movie.id),
                                onToggleFavorite: { library.movies.toggleFavorite(movie.id) })
            }
        case .series:
            CatalogBrowser(catalog: library.series, section: $section, watch: library.watch,
                           isPlaying: isPlaying, quickPlay: nil) { series, resume in
                SeriesDetailView(series: series, store: library.seriesInfo, client: client,
                                 watch: library.watch, resume: resume,
                                 onPlay: { play($0) },
                                 onOpenInIINA: { openInIINA($0) },
                                 isFavorite: library.series.isFavorite(series.id),
                                 onToggleFavorite: { library.series.toggleFavorite(series.id) })
            }
        case .live:
            LiveBrowser(catalog: library.live, epg: library.guide, section: $section,
                        isPlaying: isPlaying) { channel, list in
                playLive(channel, in: list)
            }
        }
    }

    /// Ao vivo: player próprio (sem histórico). "Sempre abrir no IINA" manda o .ts direto para lá.
    private func playLive(_ channel: LiveChannel, in list: [LiveChannel]) {
        guard !isPlaying else { return }
        if PlayerPreferences.current.alwaysOpenInIINA {
            library.live.lastChannelID = channel.id
            openInIINA(client.liveStreamURL(for: channel, format: .ts))
        } else {
            tuned = LiveTune(channel: channel, channels: list)
        }
    }

    /// A URL (com a senha) é montada na hora e só vive em memória, no player.
    private func moviePlayback(_ movie: Movie, startAt: Double?) -> Playback {
        let context = WatchContext(key: WatchKey(kind: .movie, id: movie.id), title: movie.name,
                                   posterURL: movie.posterURL, seriesID: nil, startAt: startAt)
        var playback = Playback(title: movie.name, url: client.streamURL(for: movie), watch: context)
        playback.lookup = .movie(title: movie.name)
        return playback
    }

    /// "Tentar em outra lista": o mesmo título nas outras listas, por prioridade (cache em disco;
    /// sem cache, baixa com limite). O vídeo de outra lista não grava histórico (os ids são de lá).
    private var alternativeSearch: AlternativeSearch {
        { [session] playback in await Self.findAlternative(for: playback, session: session) }
    }

    private static func findAlternative(for playback: Playback, session: SessionStore) async -> Playback? {
        guard let lookup = playback.lookup else { return nil }
        var tried = playback.triedListIDs
        if let active = session.activeListID { tried.insert(active) }
        let lists = session.lists.filter { !tried.contains($0.id) }
        guard !lists.isEmpty,
              let hit = await Task.detached(priority: .userInitiated, operation: {
                  await AlternativeFinder().find(lookup, in: lists)
              }).value
        else { return nil }
        var result = Playback(title: playback.title, url: hit.streamURL)
        result.startAt = playback.effectiveStartAt
        result.lookup = lookup
        result.triedListIDs = tried.union([hit.list.id])
        result.sourceListName = hit.list.name
        return result
    }

    private func play(_ playback: Playback) {
        // Enter/duplo clique repetido enquanto já toca não reinicia o player.
        guard !isPlaying else { return }
        // Preferência "sempre abrir no IINA": não passa pelo player embutido, então não grava histórico.
        if PlayerPreferences.current.alwaysOpenInIINA {
            openInIINA(playback.url)
        } else {
            playing = playback
        }
    }

    private func openInIINA(_ url: URL) {
        Task { iinaError = await IINALauncher.open(url) }
    }
}

private enum BrowserLayout {
    static let minCellWidth: CGFloat = 160
    static let spacing: CGFloat = 20
    static let padding: CGFloat = Theme.gutter
    static let newestCount = 21
    static let topAnchor = "grid-top"
}

/// Sidebar de categorias + grade + detalhes, igual para filmes e séries.
private struct CatalogBrowser<Item: CatalogItem, Detail: View>: View {
    @Bindable var catalog: MediaCatalog<Item>
    @Binding var section: LibrarySection
    let watch: WatchStore
    let isPlaying: Bool
    /// Duplo clique/Assistir direto da grade (filmes), com a posição de onde retomar.
    /// nil (séries): abre os detalhes.
    let quickPlay: ((Item, Double?) -> Void)?
    /// Detalhes do item; o pedido de retomada vem da faixa "Continuar assistindo" (episódio).
    @ViewBuilder let detailView: (Item, ResumeRequest?) -> Detail

    @State private var selectedID: Item.ID?
    /// Filme com os detalhes abertos (a grade fica montada por baixo: rolagem e seleção ficam).
    @State private var detail: Item?
    @State private var resumeRequest: ResumeRequest?
    @State private var columnCount = 1
    /// Os mais novos do catálogo inteiro (destaque + prateleira), e de qual versão do catálogo vieram.
    @State private var newest: [Item] = []
    @State private var newestFrom: Date?
    @FocusState private var gridFocused: Bool

    private static var minCellWidth: CGFloat { BrowserLayout.minCellWidth }
    private static var spacing: CGFloat { BrowserLayout.spacing }
    private static var padding: CGFloat { BrowserLayout.padding }
    private static var newestCount: Int { BrowserLayout.newestCount }

    var body: some View {
        browser
            .onChange(of: isPlaying) { if !isPlaying, detail == nil { gridFocused = true } }
    }

    private var browser: some View {
        NavigationSplitView {
            sidebar
        } detail: {
            ZStack {
                grid
                    .background(Theme.velvet)
                    .overlay { emptyState }
                    // Escondida, não desmontada: ao voltar dos detalhes a rolagem está onde ficou.
                    .opacity(detail == nil ? 1 : 0)
                    .allowsHitTesting(detail == nil)
                    .accessibilityHidden(detail != nil)

                if let detail {
                    detailView(detail, resumeRequest)
                        .id(detail.id)
                        .transition(.opacity)
                }
            }
            .searchable(text: $catalog.query, placement: .toolbar, prompt: Item.kind.searchPrompt)
            .onSubmit(of: .search) {
                // Enter na busca leva o foco para a grade, já no primeiro resultado
                // (depois de aplicar o filtro, sem esperar o debounce).
                Task {
                    await catalog.commitSearch()
                    closeDetail(select: false)
                    selectedID = catalog.visible.first?.id
                    gridFocused = true
                }
            }
            .navigationTitle(detail?.name ?? catalog.title(for: catalog.scope))
            .toolbar { detailToolbar }
        }
        .tint(Theme.tungsten)
        .task(id: newestSourceKey) { await computeNewest() }
        // "Assistidos recentemente" vem do histórico (recarregado ao voltar do player).
        .onChange(of: watch.recentIDs(for: Item.kind.section), initial: true) { _, ids in catalog.setRecent(ids) }
        // Trocar de categoria ou buscar volta para a grade.
        .onChange(of: catalog.scope) { closeDetail(select: false) }
        .onChange(of: catalog.query) { closeDetail(select: false) }
    }

    // MARK: Sidebar

    private var sidebar: some View {
        List(selection: Binding<CatalogScope?>(
            get: { catalog.scope },
            set: { catalog.scope = $0 ?? .all }
        )) {
            SidebarRow(title: catalog.title(for: .favorites), symbol: "heart.fill",
                       count: catalog.hasData ? catalog.favoritesCount : nil)
                .tag(CatalogScope.favorites)
            SidebarRow(title: catalog.title(for: .recent), symbol: "clock.arrow.circlepath",
                       count: catalog.hasData ? catalog.recentCount : nil)
                .tag(CatalogScope.recent)
            SidebarRow(title: Item.kind.allTitle, symbol: Item.kind.section == .movies ? "film.stack" : "tv",
                       count: catalog.hasData ? catalog.totalCount : nil)
                .tag(CatalogScope.all)

            if !catalog.categories.isEmpty {
                Section("Categorias") {
                    ForEach(catalog.categories) { category in
                        SidebarRow(title: category.name,
                                   symbol: CategoryIcon.symbol(for: category.name),
                                   count: catalog.counts[category.id] ?? 0)
                            .tag(CatalogScope.category(category.id))
                    }
                }
            }
        }
        .safeAreaInset(edge: .top, spacing: 0) { SectionPicker(section: $section) }
        .navigationTitle("Categorias")
        .navigationSplitViewColumnWidth(min: 240, ideal: 280, max: 360)
        .toolbar {
            SettingsButton()
        }
    }

    // MARK: Grade

    /// Destaque e prateleira só na vitrine: "Todos os filmes"/"Todas as séries" sem busca.
    private var showsMarquee: Bool {
        catalog.scope == .all && catalog.query.isEmpty && !newest.isEmpty
    }

    private var grid: some View {
        ScrollViewReader { proxy in
            ScrollView {
                Color.clear.frame(height: 0).id(Self.topAnchor)
                VStack(alignment: .leading, spacing: 0) {
                    if showsContinue {
                        ContinueShelf(items: continueItems,
                                      onResume: { resume($0, restart: false) },
                                      onRestart: { resume($0, restart: true) },
                                      onRemove: { watch.removeFromContinue($0) })
                        .padding(.top, 24)
                        .padding(.bottom, showsMarquee || showsFavoriteShelf ? 4 : 12)
                    }
                    if showsFavoriteShelf {
                        PosterShelf(title: "Seus favoritos", movies: catalog.favoriteShelf,
                                    progress: { watch.badge(for: $0) }, isFavorite: { _ in true },
                                    onOpen: { openDetail($0) }, onPlay: quickPlay == nil ? nil : { play($0) },
                                    menu: { itemMenu($0) })
                        .padding(.top, showsContinue ? 0 : 24)
                        .padding(.bottom, showsMarquee ? 28 : 12)
                    }
                    if showsMarquee, let first = newest.first {
                        FeaturedHero(movie: first, onOpen: { openDetail(first) },
                                     onPlay: quickPlay == nil ? nil : { play(first) })
                        if newest.count > 4 {
                            PosterShelf(title: Item.kind.shelfTitle, movies: Array(newest.dropFirst()),
                                        progress: { watch.badge(for: $0) },
                                        isFavorite: { catalog.isFavorite($0.id) },
                                        onOpen: { openDetail($0) }, onPlay: quickPlay == nil ? nil : { play($0) },
                                        menu: { itemMenu($0) })
                            .padding(.bottom, 36)
                        }
                    }

                    if catalog.hasData { gridHeader }

                    LazyVGrid(
                        columns: [GridItem(.adaptive(minimum: Self.minCellWidth, maximum: 230), spacing: Self.spacing)],
                        spacing: 26
                    ) {
                        ForEach(catalog.visible) { movie in
                            // Sem `.id()` aqui: o id do ForEach já serve ao scrollTo, e `.id` extra atrapalha o lazy.
                            PosterCell(movie: movie, isSelected: movie.id == selectedID,
                                       progress: watch.badge(for: movie),
                                       isFavorite: catalog.isFavorite(movie.id))
                                // Duplo clique toca; o simples abre os detalhes (depois de descartar o duplo).
                                .gesture(TapGesture(count: 2).onEnded { play(movie) }
                                    .exclusively(before: TapGesture().onEnded { openDetail(movie) }))
                                // Seleção na hora, sem esperar o intervalo do duplo clique.
                                .simultaneousGesture(TapGesture().onEnded {
                                    selectedID = movie.id
                                    gridFocused = true
                                })
                                .contextMenu {
                                    Button("Ver detalhes") { openDetail(movie) }
                                    if quickPlay != nil { Button("Assistir") { play(movie) } }
                                    itemMenu(movie)
                                    if catalog.scope == .recent {
                                        Button("Remover do histórico") { watch.removeFromRecent(movie) }
                                    }
                                }
                        }
                    }
                    .padding(.horizontal, Self.padding)
                    .padding(.bottom, Self.padding)
                }
            }
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width in
                let usable = width - Self.padding * 2 + Self.spacing
                columnCount = max(1, Int(usable / (Self.minCellWidth + Self.spacing)))
            }
            .focusable()
            .focused($gridFocused)
            .focusEffectDisabled()
            .onKeyPress(.return) {
                guard detail == nil, !isPlaying, let movie = selectedMovie else { return .ignored }
                openDetail(movie)
                return .handled
            }
            .onKeyPress(keys: [.leftArrow, .rightArrow, .upArrow, .downArrow]) { press in
                moveSelection(press.key, proxy: proxy)
            }
            .onChange(of: catalog.scope) { proxy.scrollTo(Self.topAnchor, anchor: .top) }
            .onChange(of: catalog.sort) { proxy.scrollTo(Self.topAnchor, anchor: .top) }
        }
    }

    /// Título da seção: grande (cartela) quando não há destaque acima; menor sob o destaque.
    private var gridHeader: some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            Text(catalog.title(for: catalog.scope))
                .font(showsMarquee ? Theme.title : Theme.display)
                .foregroundStyle(Theme.screen)
                .lineLimit(1)
            Text(countText)
                .font(Theme.meta)
                .monospacedDigit()
                .foregroundStyle(Theme.dim)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, Self.padding)
        .padding(.top, showsMarquee ? 0 : 30)
        .padding(.bottom, 18)
    }

    private var countText: String {
        let count = catalog.visible.count
        if !catalog.query.isEmpty {
            return count == 1 ? "1 resultado" : "\(count.formatted()) resultados"
        }
        return Item.kind.countText(count)
    }

    private static var topAnchor: String { BrowserLayout.topAnchor }

    // MARK: Navegação (grade → detalhes → player)

    private func openDetail(_ movie: Item, resume: ResumeRequest? = nil) {
        guard !isPlaying else { return }
        resumeRequest = resume
        selectedID = movie.id
        gridFocused = false
        withAnimation(.easeOut(duration: 0.15)) { detail = movie }
    }

    /// Volta para a grade com o filme dos detalhes selecionado (a rolagem não mudou).
    private func closeDetail(select: Bool = true) {
        guard let current = detail else { return }
        if select { selectedID = current.id }
        withAnimation(.easeOut(duration: 0.15)) { detail = nil }
        resumeRequest = nil
        gridFocused = true
    }

    /// Duplo clique: toca direto (filmes) ou abre os detalhes (séries, que escolhem o episódio lá).
    private func play(_ movie: Item) {
        guard let quickPlay else { openDetail(movie); return }
        guard !isPlaying else { return }
        if detail == nil { selectedID = movie.id }
        gridFocused = false
        let progress = watch.badge(for: movie)
        quickPlay(movie, progress?.isResumable == true ? progress?.position : nil)
    }

    // MARK: Continuar assistindo / já vi

    /// "Seus favoritos" na vitrine, abaixo de "Continuar assistindo"; some se não houver favoritos.
    private var showsFavoriteShelf: Bool {
        catalog.scope == .all && catalog.query.isEmpty && !catalog.favoriteShelf.isEmpty
    }

    /// Faixa só na vitrine (sem categoria nem busca) e se houver algo.
    private var showsContinue: Bool {
        catalog.scope == .all && catalog.query.isEmpty && !continueItems.isEmpty
    }

    /// Só o que ainda existe no catálogo (o provedor pode ter tirado o título ou mudado o id):
    /// card sem item não teria o que abrir. Antes de carregar o catálogo, mostra tudo.
    private var continueItems: [WatchProgress] {
        let items = watch.continueItems(for: Item.kind.section)
        guard catalog.hasData else { return items }
        return items.filter { progress in
            switch progress.key.kind {
            case .movie: catalog.item(id: progress.key.id) != nil
            case .episode: progress.seriesID.map { catalog.item(id: $0) != nil } ?? false
            }
        }
    }

    /// Filme: toca direto (retomando ou do início). Episódio: abre a série e o detalhe toca o episódio.
    private func resume(_ progress: WatchProgress, restart: Bool) {
        guard !isPlaying else { return }
        switch progress.key.kind {
        case .movie:
            guard let quickPlay, let item = catalog.item(id: progress.key.id) else { return }
            gridFocused = false
            quickPlay(item, restart ? nil : progress.position)
        case .episode:
            guard let seriesID = progress.seriesID, let item = catalog.item(id: seriesID) else { return }
            openDetail(item, resume: ResumeRequest(episodeID: progress.key.id,
                                                   startAt: restart ? nil : progress.position))
        }
    }

    /// Menu de contexto comum da capa (grade e faixas): favoritos + visto / continuar assistindo.
    @ViewBuilder
    private func itemMenu(_ item: Item) -> some View {
        Divider()
        if catalog.isFavorite(item.id) {
            Button("Remover dos favoritos") { catalog.toggleFavorite(item.id) }
        } else {
            Button("Adicionar aos favoritos") { catalog.toggleFavorite(item.id) }
        }
        watchMenu(item)
    }

    @ViewBuilder
    private func watchMenu(_ item: Item) -> some View {
        let progress = watch.badge(for: item)
        if let movie = item as? Movie {
            Divider()
            if progress?.watched == true {
                Button("Marcar como não visto") { watch.setWatched(movie, false) }
            } else {
                Button("Marcar como visto") { watch.setWatched(movie, true) }
            }
            if let progress, progress.isResumable {
                Button("Remover de Continuar assistindo") { watch.removeFromContinue(progress) }
            }
        } else if progress != nil {
            Divider()
            Button("Remover de Continuar assistindo") { watch.removeFromContinue(seriesID: item.id) }
        }
    }

    private var selectedMovie: Item? {
        guard let selectedID else { return nil }
        return catalog.visible.first { $0.id == selectedID }
    }

    private func moveSelection(_ key: KeyEquivalent, proxy: ScrollViewProxy) -> KeyPress.Result {
        let movies = catalog.visible
        guard !movies.isEmpty else { return .ignored }
        let current = selectedID.flatMap { id in movies.firstIndex { $0.id == id } }
        let step = switch key {
        case .leftArrow: -1
        case .rightArrow: 1
        case .upArrow: -columnCount
        default: columnCount
        }
        let next = current.map { min(max($0 + step, 0), movies.count - 1) } ?? 0
        selectedID = movies[next].id
        proxy.scrollTo(movies[next].id)
        return .handled
    }

    // MARK: Mais novos

    /// Só quando `visible` é o catálogo inteiro (todos, sem busca, filtro aplicado):
    /// a chave é a versão do catálogo. Fora disso é nil e a lista anterior fica guardada.
    private var newestSourceKey: Date? {
        guard catalog.hasData, catalog.scope == .all, catalog.query.isEmpty, !catalog.isFiltering else { return nil }
        return catalog.lastUpdated
    }

    private func computeNewest() async {
        guard let key = newestSourceKey, key != newestFrom else { return }
        let movies = catalog.visible
        let count = Self.newestCount
        // Ordenar 21 mil itens fora da main thread.
        let result = await Task.detached(priority: .utility) {
            movies.filter { $0.added != nil }
                .sorted { ($0.added ?? .distantPast) > ($1.added ?? .distantPast) }
                .prefix(count)
        }.value
        guard !Task.isCancelled else { return }
        newest = Array(result)
        newestFrom = key
    }

    // MARK: Estados vazios / erro

    @ViewBuilder
    private var emptyState: some View {
        if !catalog.hasData {
            if let error = catalog.refreshError {
                CinemaEmptyState(symbol: "wifi.exclamationmark",
                                 title: Item.kind.loadFailedTitle,
                                 message: error) {
                    Button("Tentar de novo") { Task { await catalog.refresh() } }
                        .buttonStyle(TungstenButtonStyle())
                        .keyboardShortcut(.defaultAction)
                        .disabled(catalog.isRefreshing)
                }
                .background(Theme.velvet)
            } else {
                SkeletonGrid(minCellWidth: Self.minCellWidth, spacing: Self.spacing,
                             label: "Carregando \(Item.kind.plural)")
                    .background(Theme.velvet)
            }
        } else if catalog.visible.isEmpty && !catalog.isFiltering {
            if !catalog.query.isEmpty {
                CinemaEmptyState(symbol: "magnifyingglass",
                                 title: "Nada encontrado para “\(catalog.query)”",
                                 message: catalog.scope == .all ? "Confira a ortografia ou tente outro termo."
                                                                : "Nada nesta categoria com esse nome.") {
                    if catalog.scope != .all {
                        Button(Item.kind.searchAllButton) { catalog.scope = .all }
                            .buttonStyle(TungstenButtonStyle())
                    }
                }
            } else if catalog.scope == .favorites {
                CinemaEmptyState(symbol: "heart", title: "Nenhum favorito ainda",
                                 message: "Use o coração nos detalhes ou o menu da capa (clique com o botão direito) para guardar aqui.")
            } else if catalog.scope == .recent {
                CinemaEmptyState(symbol: "clock.arrow.circlepath", title: "Nada assistido ainda",
                                 message: "O que você assistir aparece aqui, do mais recente para o mais antigo.")
            } else {
                CinemaEmptyState(symbol: Item.kind.symbol, title: Item.kind.emptyCategory,
                                 message: "Escolha outra categoria na barra lateral.")
            }
        }
    }

    // MARK: Toolbar

    @ToolbarContentBuilder
    private var detailToolbar: some ToolbarContent {
        ToolbarItem(placement: .navigation) {
            if detail != nil {
                Button("Voltar", systemImage: "chevron.left") { closeDetail() }
                    .keyboardShortcut(.cancelAction)
                    .help("Voltar para a lista (Esc)")
            }
        }
        ToolbarItem {
            if catalog.isRefreshing {
                ProgressView()
                    .controlSize(.small)
                    .help("Atualizando catálogo…")
            } else if let error = catalog.refreshError, catalog.hasData {
                Button("Falha ao atualizar", systemImage: "exclamationmark.triangle") {
                    Task { await catalog.refresh() }
                }
                .foregroundStyle(.orange)
                .help("\(error) Clique para tentar de novo.")
            } else {
                Button("Atualizar", systemImage: "arrow.clockwise") {
                    Task { await catalog.refresh() }
                }
                .keyboardShortcut("r", modifiers: .command)
                .help(lastUpdatedHelp)
            }
        }
        ToolbarItem {
            Menu {
                Picker("Ordenar por", selection: $catalog.sort) {
                    ForEach(CatalogSort.allCases) { Text($0.title).tag($0) }
                }
                .pickerStyle(.inline)
            } label: {
                Label("Ordenar: \(catalog.sort.title)", systemImage: "arrow.up.arrow.down")
            }
            // Assistidos recentemente segue a ordem do histórico.
            .disabled(catalog.scope == .recent)
            .help(catalog.scope == .recent ? "Em ordem do mais recente assistido"
                                           : "Ordenar por \(catalog.sort.title.lowercased())")
        }
    }

    private var lastUpdatedHelp: String {
        guard let date = catalog.lastUpdated else { return "Atualizar catálogo" }
        return "Atualizado \(date.formatted(.relative(presentation: .named))). Clique para atualizar."
    }
}

/// Pedido da faixa "Continuar assistindo" para o detalhe da série tocar um episódio ao abrir.
struct ResumeRequest: Equatable {
    let id = UUID()
    let episodeID: Int
    let startAt: Double?
}

// MARK: - Sidebar

/// Navegação de topo: Filmes | Séries | TV ao vivo (⌘1 / ⌘2 / ⌘3). A escolha fica no UserDefaults.
struct SectionPicker: View {
    @Binding var section: LibrarySection

    var body: some View {
        VStack(spacing: 8) {
            ListSwitcher()
            Picker("Seção", selection: $section) {
                ForEach(LibrarySection.allCases) { Text($0.title).tag($0) }
            }
            .pickerStyle(.segmented)
            .labelsHidden()
        }
        .padding(.horizontal, 12)
        .padding(.top, 4)
        .padding(.bottom, 8)
        .background {
            // Atalhos de teclado para as seções (botões invisíveis).
            ZStack {
                Button("Filmes") { section = .movies }.keyboardShortcut("1", modifiers: .command)
                Button("Séries") { section = .series }.keyboardShortcut("2", modifiers: .command)
                Button("TV ao vivo") { section = .live }.keyboardShortcut("3", modifiers: .command)
            }
            .opacity(0)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
        }
    }
}

struct SidebarRow: View {
    let title: String
    let symbol: String
    let count: Int?

    var body: some View {
        HStack(spacing: 8) {
            Label(title, systemImage: symbol)
                .lineLimit(1)
            Spacer(minLength: 6)
            if let count {
                Text(count.formatted())
                    .font(.caption)
                    .monospacedDigit()
                    .foregroundStyle(.tertiary)
            }
        }
    }
}

// MARK: - Célula

struct PosterCell<Item: CatalogItem>: View {
    let movie: Item
    var isSelected = false
    /// Do mapa em memória do `WatchStore` (nunca consulta ao banco por célula).
    var progress: WatchProgress?
    /// Do Set em memória do catálogo (nunca consulta ao banco por célula).
    var isFavorite = false

    @State private var image: NSImage?
    @State private var loadedURL: URL?
    @State private var hovering = false

    private var shape: RoundedRectangle { RoundedRectangle(cornerRadius: Theme.posterRadius) }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Color.clear
                .aspectRatio(2 / 3, contentMode: .fit)
                .overlay {
                    PosterArt(image: image, title: movie.name,
                              isLoading: movie.posterURL != nil && loadedURL != movie.posterURL,
                              symbol: Item.kind.symbol)
                }
                .overlay(alignment: .topTrailing) { ratingBadge }
                .overlay(alignment: .topLeading) {
                    HStack(spacing: -8) {
                        if progress?.watched == true { WatchedBadge() }
                        if isFavorite { FavoriteBadge() }
                    }
                }
                .overlay(alignment: .bottom) {
                    if let progress, progress.isResumable { ProgressStrip(fraction: progress.fraction) }
                }
                .overlay { sheen }
                .clipShape(shape)
                .overlay {
                    shape.strokeBorder(borderColor, lineWidth: isSelected ? 2.5 : 1)
                }
                // Sombra só na célula sob o mouse (no máximo uma por vez), nunca em todas.
                .background {
                    if hovering {
                        shape.fill(.black).shadow(color: .black.opacity(0.5), radius: 14, y: 8)
                    }
                }
                .scaleEffect(hovering ? 1.04 : 1)

            Text(movie.name)
                .font(Theme.posterTitle)
                .lineLimit(2, reservesSpace: true)
                .foregroundStyle(hovering || isSelected ? Theme.screen : Theme.dim)
        }
        .contentShape(Rectangle())
        .zIndex(hovering ? 1 : 0)
        .onHover { hovering = $0 }
        .animation(.easeOut(duration: 0.14), value: hovering)
        // `.task` é cancelada quando a célula sai da tela: a requisição da capa é cancelada junto.
        .task(id: movie.posterURL) { await loadPoster() }
    }

    private var borderColor: Color {
        if isSelected { return Theme.tungsten }
        if hovering { return Theme.tungsten.opacity(0.45) }
        return Theme.screen.opacity(0.07)
    }

    /// Brilho de luz de projetor batendo na capa no hover (gradiente simples, sem blur).
    private var sheen: some View {
        LinearGradient(colors: [.white.opacity(0.16), .clear], startPoint: .topLeading, endPoint: .center)
            .opacity(hovering ? 1 : 0)
            .allowsHitTesting(false)
    }

    @ViewBuilder
    private var ratingBadge: some View {
        if let rating = movie.displayRating {
            Label(rating.formatted(.number.precision(.fractionLength(1))), systemImage: "star.fill")
                .labelStyle(RatingLabelStyle())
                .font(.system(size: 10.5, weight: .semibold, design: .rounded))
                .monospacedDigit()
                .foregroundStyle(.white)
                .padding(.horizontal, 6)
                .padding(.vertical, 3)
                .background(.black.opacity(0.62), in: Capsule())
                .padding(6)
        }
    }

    private func loadPoster() async {
        guard let url = movie.posterURL else { image = nil; loadedURL = nil; return }
        if loadedURL == url, image != nil { return } // já carregada (célula voltou para a tela)
        image = nil
        let loaded = await ImageCache.shared.image(for: url)
        guard !Task.isCancelled else { return }
        loadedURL = url
        withAnimation(.easeIn(duration: 0.15)) { image = loaded }
    }
}
