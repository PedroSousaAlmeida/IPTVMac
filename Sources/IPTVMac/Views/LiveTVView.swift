import SwiftUI

/// Seção "TV ao vivo": categorias na sidebar (Favoritos no topo) e canais em LISTA (não grade):
/// logo, número, nome, programa atual com progresso e "a seguir". Clique toca no player ao vivo.
struct LiveBrowser: View {
    @Bindable var catalog: LiveCatalog
    let epg: EPGStore
    @Binding var section: LibrarySection
    let isPlaying: Bool
    let onLogout: () -> Void
    /// Canal escolhido + a lista em que ele está (categoria/busca atuais), para o zapping.
    let onPlay: (LiveChannel, [LiveChannel]) -> Void

    @State private var selectedID: Int?
    @FocusState private var listFocused: Bool

    private static let topAnchor = "live-top"

    var body: some View {
        NavigationSplitView {
            sidebar
        } detail: {
            list
                .background(Theme.velvet)
                .overlay { emptyState }
                .searchable(text: $catalog.query, placement: .toolbar, prompt: CatalogKind.live.searchPrompt)
                .onSubmit(of: .search) {
                    Task {
                        await catalog.commitSearch()
                        selectedID = catalog.visible.first?.id
                        listFocused = true
                    }
                }
                .navigationTitle(catalog.title(for: catalog.scope))
                .toolbar { toolbar }
        }
        .tint(Theme.tungsten)
        .onChange(of: isPlaying) { if !isPlaying { listFocused = true } }
    }

    // MARK: Sidebar

    private var sidebar: some View {
        List(selection: Binding<LiveScope?>(
            get: { catalog.scope },
            set: { catalog.scope = $0 ?? .all }
        )) {
            SidebarRow(title: "Favoritos", symbol: "star.fill",
                       count: catalog.hasData ? catalog.favoritesCount : nil)
                .tag(LiveScope.favorites)
            SidebarRow(title: CatalogKind.live.allTitle, symbol: CatalogKind.live.symbol,
                       count: catalog.hasData ? catalog.totalCount : nil)
                .tag(LiveScope.all)

            if !catalog.categories.isEmpty {
                Section("Categorias") {
                    ForEach(catalog.categories) { category in
                        SidebarRow(title: category.name,
                                   symbol: CategoryIcon.liveSymbol(for: category.name),
                                   count: catalog.counts[category.id] ?? 0)
                            .tag(LiveScope.category(category.id))
                    }
                }
            }
        }
        .safeAreaInset(edge: .top, spacing: 0) { SectionPicker(section: $section) }
        .navigationTitle("Categorias")
        .navigationSplitViewColumnWidth(min: 240, ideal: 280, max: 360)
        .toolbar {
            SettingsButton()
            Button("Sair", systemImage: "rectangle.portrait.and.arrow.right", action: onLogout)
                .help("Sair desta conta")
        }
    }

    // MARK: Lista

    private var list: some View {
        ScrollViewReader { proxy in
            ScrollView {
                Color.clear.frame(height: 0).id(Self.topAnchor)
                VStack(alignment: .leading, spacing: 0) {
                    if catalog.hasData { header }
                    // Um relógio só para a lista inteira: a barra de progresso e o "agora" andam
                    // sozinhos (o guia é recalculado da lista em memória, sem rede).
                    TimelineView(.periodic(from: .now, by: 30)) { context in
                        LazyVStack(spacing: 2) {
                            ForEach(catalog.visible) { channel in
                                // A linha lê o guia sozinha: a resposta de EPG de 1 canal
                                // invalida só as linhas visíveis, não o ForEach da lista inteira.
                                ChannelRow(channel: channel,
                                           epg: epg,
                                           now: context.date,
                                           isSelected: channel.id == selectedID,
                                           isFavorite: catalog.isFavorite(channel.id),
                                           onToggleFavorite: { catalog.toggleFavorite(channel.id) })
                                    .onTapGesture { play(channel) }
                                    .simultaneousGesture(TapGesture().onEnded {
                                        selectedID = channel.id
                                    })
                                    .contextMenu { menu(for: channel) }
                                    // EPG só de quem está na tela (o lazy só cria as linhas visíveis).
                                    .onAppear { epg.request(channel.id) }
                                    .onDisappear { epg.cancel(channel.id) }
                            }
                        }
                    }
                    .padding(.horizontal, Theme.gutter - 8)
                    .padding(.bottom, Theme.gutter)
                }
            }
            .focusable()
            .focused($listFocused)
            .focusEffectDisabled()
            .onKeyPress(.return) {
                guard !isPlaying, let channel = selectedChannel else { return .ignored }
                play(channel)
                return .handled
            }
            .onKeyPress(keys: [.upArrow, .downArrow]) { press in
                moveSelection(press.key == .upArrow ? -1 : 1, proxy: proxy)
            }
            .onChange(of: catalog.scope) { proxy.scrollTo(Self.topAnchor, anchor: .top) }
            .onChange(of: catalog.sort) { proxy.scrollTo(Self.topAnchor, anchor: .top) }
        }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .firstTextBaseline, spacing: 12) {
                Text(catalog.title(for: catalog.scope))
                    .font(Theme.display)
                    .foregroundStyle(Theme.screen)
                    .lineLimit(1)
                Text(countText)
                    .font(Theme.meta)
                    .monospacedDigit()
                    .foregroundStyle(Theme.dim)
                Spacer(minLength: 0)
            }
            if catalog.query.isEmpty, let last = catalog.lastChannelID.flatMap(catalog.channel(id:)) {
                Button { play(last) } label: {
                    Label("Voltar ao último canal: \(last.name)", systemImage: "arrow.uturn.backward")
                        .lineLimit(1)
                }
                .buttonStyle(OutlineButtonStyle())
                .help("Toca o último canal assistido")
            }
        }
        .padding(.horizontal, Theme.gutter)
        .padding(.top, 30)
        .padding(.bottom, 16)
    }

    private var countText: String {
        let count = catalog.visible.count
        if !catalog.query.isEmpty {
            return count == 1 ? "1 resultado" : "\(count.formatted()) resultados"
        }
        return CatalogKind.live.countText(count)
    }

    @ViewBuilder
    private func menu(for channel: LiveChannel) -> some View {
        Button("Assistir") { play(channel) }
        Divider()
        if catalog.isFavorite(channel.id) {
            Button("Remover dos favoritos") { catalog.toggleFavorite(channel.id) }
        } else {
            Button("Adicionar aos favoritos") { catalog.toggleFavorite(channel.id) }
        }
    }


    private var selectedChannel: LiveChannel? {
        guard let selectedID else { return nil }
        return catalog.visible.first { $0.id == selectedID }
    }

    private func play(_ channel: LiveChannel) {
        guard !isPlaying else { return }
        selectedID = channel.id
        listFocused = false
        let list = catalog.visible.contains { $0.id == channel.id }
            ? catalog.visible : catalog.channels(in: .all)
        onPlay(channel, list)
    }

    private func moveSelection(_ step: Int, proxy: ScrollViewProxy) -> KeyPress.Result {
        let channels = catalog.visible
        guard !channels.isEmpty else { return .ignored }
        let current = selectedID.flatMap { id in channels.firstIndex { $0.id == id } }
        let next = current.map { min(max($0 + step, 0), channels.count - 1) } ?? 0
        selectedID = channels[next].id
        proxy.scrollTo(channels[next].id)
        return .handled
    }

    // MARK: Estados vazios

    @ViewBuilder
    private var emptyState: some View {
        if !catalog.hasData {
            if let error = catalog.refreshError {
                CinemaEmptyState(symbol: "wifi.exclamationmark", title: "Não foi possível carregar os canais",
                                 message: error) {
                    Button("Tentar de novo") { Task { await catalog.refresh() } }
                        .buttonStyle(TungstenButtonStyle())
                        .keyboardShortcut(.defaultAction)
                        .disabled(catalog.isRefreshing)
                }
                .background(Theme.velvet)
            } else {
                ChannelListSkeleton().background(Theme.velvet)
            }
        } else if catalog.visible.isEmpty && !catalog.isFiltering {
            if !catalog.query.isEmpty {
                CinemaEmptyState(symbol: "magnifyingglass",
                                 title: "Nada encontrado para “\(catalog.query)”",
                                 message: catalog.scope == .all ? "Confira a ortografia ou tente outro termo."
                                                                : "Nada nesta lista com esse nome.") {
                    if catalog.scope != .all {
                        Button("Buscar em todos os canais") { catalog.scope = .all }
                            .buttonStyle(TungstenButtonStyle())
                    }
                }
            } else if catalog.scope == .favorites {
                CinemaEmptyState(symbol: "star", title: "Nenhum canal favorito",
                                 message: "Clique na estrela ao lado de um canal para ele aparecer aqui.")
            } else {
                CinemaEmptyState(symbol: CatalogKind.live.symbol, title: "Nenhum canal nesta categoria",
                                 message: "Escolha outra categoria na barra lateral.")
            }
        }
    }

    // MARK: Toolbar

    @ToolbarContentBuilder
    private var toolbar: some ToolbarContent {
        ToolbarItem {
            if catalog.isRefreshing {
                ProgressView()
                    .controlSize(.small)
                    .help("Atualizando canais…")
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
                    ForEach(LiveSort.allCases) { Text($0.title).tag($0) }
                }
                .pickerStyle(.inline)
            } label: {
                Label("Ordenar: \(catalog.sort.title)", systemImage: "arrow.up.arrow.down")
            }
            .help("Ordenar por \(catalog.sort.title.lowercased())")
        }
    }

    private var lastUpdatedHelp: String {
        guard let date = catalog.lastUpdated else { return "Atualizar canais" }
        return "Atualizado \(date.formatted(.relative(presentation: .named))). Clique para atualizar."
    }
}

// MARK: - Linha do canal

struct ChannelRow: View {
    let channel: LiveChannel
    /// Lido no body da linha (não no da lista) para isolar a observação de `listings`.
    let epg: EPGStore
    let now: Date
    var isSelected = false
    let isFavorite: Bool
    let onToggleFavorite: () -> Void

    @State private var hovering = false

    var body: some View {
        HStack(spacing: 14) {
            Text(channel.num.map(String.init) ?? "")
                .font(.system(size: 13, weight: .semibold, design: .rounded))
                .monospacedDigit()
                .foregroundStyle(Theme.dim)
                .frame(width: 40, alignment: .trailing)

            ChannelLogo(channel: channel)
                .frame(width: 64, height: 44)

            VStack(alignment: .leading, spacing: 4) {
                Text(channel.name)
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(Theme.screen)
                    .lineLimit(1)
                ProgramLine(guide: epg.nowNext(for: channel.id, at: now), now: now)
            }
            .frame(maxWidth: .infinity, alignment: .leading)

            FavoriteButton(isFavorite: isFavorite, visible: hovering || isFavorite, action: onToggleFavorite)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .frame(minHeight: 64)
        .background {
            RoundedRectangle(cornerRadius: 8, style: .continuous)
                .fill(Theme.screen.opacity(hovering ? 0.06 : isSelected ? 0.04 : 0))
        }
        .overlay {
            if isSelected {
                RoundedRectangle(cornerRadius: 8, style: .continuous)
                    .strokeBorder(Theme.tungsten.opacity(0.8), lineWidth: 1.5)
            }
        }
        .contentShape(Rectangle())
        .onHover { hovering = $0 }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
    }
}

/// "Agora" com barrinha de progresso do horário e "A seguir". Sem guia: linha discreta.
struct ProgramLine: View {
    let guide: NowNext?
    let now: Date
    var onDark = false

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            if let current = guide?.now {
                HStack(spacing: 8) {
                    Text(current.title)
                        .font(Theme.meta)
                        .foregroundStyle(onDark ? .white.opacity(0.9) : Theme.screen.opacity(0.85))
                        .lineLimit(1)
                    Text(LiveTime.range(current))
                        .font(.system(size: 11))
                        .monospacedDigit()
                        .foregroundStyle(onDark ? .white.opacity(0.55) : Theme.dim)
                        .layoutPriority(1)
                }
                TimeProgress(fraction: current.progress(at: now))
                    .frame(maxWidth: 260)
            } else {
                Text(guide == nil ? " " : "Sem guia de programação")
                    .font(Theme.meta)
                    .foregroundStyle(onDark ? .white.opacity(0.5) : Theme.dim.opacity(0.8))
            }
            if let next = guide?.next {
                Text("A seguir \(LiveTime.clock(next.start)) · \(next.title)")
                    .font(.system(size: 11))
                    .foregroundStyle(onDark ? .white.opacity(0.55) : Theme.dim)
                    .lineLimit(1)
            }
        }
    }
}

struct TimeProgress: View {
    let fraction: Double

    var body: some View {
        GeometryReader { geo in
            ZStack(alignment: .leading) {
                Capsule().fill(Theme.screen.opacity(0.12))
                Capsule().fill(Theme.tungsten)
                    .frame(width: geo.size.width * min(max(fraction.isFinite ? fraction : 0, 0), 1))
            }
        }
        .frame(height: 3)
        .accessibilityLabel("\(Int(min(max(fraction.isFinite ? fraction : 0, 0), 1) * 100))% do programa")
    }
}

private struct FavoriteButton: View {
    let isFavorite: Bool
    let visible: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: isFavorite ? "star.fill" : "star")
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(isFavorite ? Theme.tungsten : Theme.dim)
                .frame(width: 30, height: 30)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .opacity(visible ? 1 : 0.25)
        .help(isFavorite ? "Remover dos favoritos" : "Adicionar aos favoritos")
        .accessibilityLabel(isFavorite ? "Remover dos favoritos" : "Adicionar aos favoritos")
    }
}

/// Logo do canal pelo `ImageCache` (downsample), com iniciais quando não há logo ou falha.
struct ChannelLogo: View {
    let channel: LiveChannel
    var onDark = false

    @State private var image: NSImage?
    @State private var loadedURL: URL?

    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: 6, style: .continuous)
                .fill(onDark ? Color.white.opacity(0.08) : Theme.velvetRaised)
            if let image {
                Image(nsImage: image)
                    .resizable()
                    .scaledToFit()
                    .padding(4)
                    .transition(.opacity)
            } else if channel.iconURL == nil || loadedURL == channel.iconURL {
                Text(LiveTime.initials(channel.name))
                    .font(.system(size: 14, weight: .bold, design: .serif))
                    .foregroundStyle(Theme.tungsten.opacity(0.85))
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
        .task(id: channel.iconURL) { await load() }
        .accessibilityHidden(true)
    }

    private func load() async {
        guard let url = channel.iconURL else { image = nil; loadedURL = nil; return }
        if loadedURL == url, image != nil { return }
        image = nil
        let loaded = await ImageCache.shared.image(for: url)
        guard !Task.isCancelled else { return }
        loadedURL = url
        withAnimation(.easeIn(duration: 0.15)) { image = loaded }
    }
}

/// Linhas vazias enquanto a lista chega: uma animação só para o conjunto.
private struct ChannelListSkeleton: View {
    @State private var dimmed = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            RoundedRectangle(cornerRadius: 4).fill(Theme.velvetRaised)
                .frame(width: 220, height: 26)
                .padding(.bottom, 10)
            ForEach(0..<10, id: \.self) { _ in
                HStack(spacing: 14) {
                    RoundedRectangle(cornerRadius: 6).fill(Theme.velvetRaised).frame(width: 64, height: 44)
                    VStack(alignment: .leading, spacing: 6) {
                        RoundedRectangle(cornerRadius: 3).fill(Theme.velvetRaised).frame(width: 180, height: 12)
                        RoundedRectangle(cornerRadius: 3).fill(Theme.velvetRaised).frame(width: 260, height: 9)
                    }
                }
                .padding(.leading, 54)
            }
            Spacer(minLength: 0)
        }
        .padding(Theme.gutter)
        .padding(.top, 6)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .opacity(dimmed ? 0.45 : 1)
        .onAppear {
            guard !reduceMotion else { return }
            withAnimation(.easeInOut(duration: 1.1).repeatForever(autoreverses: true)) { dimmed = true }
        }
        .accessibilityLabel("Carregando canais")
    }
}

// MARK: - Utilidades

enum LiveTime {
    static func clock(_ date: Date) -> String {
        date.formatted(date: .omitted, time: .shortened)
    }

    static func range(_ program: EPGProgram) -> String {
        "\(clock(program.start))–\(clock(program.end))"
    }

    /// "Globo News" → "GN"; "ESPN" → "ES". Ignora "HD", "FHD", números soltos.
    static func initials(_ name: String) -> String {
        let skip: Set<String> = ["HD", "FHD", "SD", "UHD", "4K", "H265", "HEVC"]
        let words = name.uppercased()
            .split { !$0.isLetter && !$0.isNumber }
            .map(String.init)
            .filter { !skip.contains($0) && $0.first?.isLetter == true }
        if words.count >= 2 { return String(words[0].prefix(1) + words[1].prefix(1)) }
        if let first = words.first { return String(first.prefix(2)) }
        return "TV"
    }
}

extension CategoryIcon {
    /// Ícone de categoria de canais (nomes variam por provedor).
    static func liveSymbol(for name: String) -> String {
        let key = Movie.normalize(name)
        let table: [(keys: [String], symbol: String)] = [
            (["esporte", "sport", "futebol", "premiere", "espn"], "sportscourt"),
            (["noticia", "news", "jornal"], "newspaper"),
            (["infantil", "kids", "desenho", "crianca"], "balloon"),
            (["filme", "cinema", "telecine", "movie", "hbo"], "film"),
            (["serie"], "tv"),
            (["document", "discovery", "natgeo", "history"], "globe.americas"),
            (["music", "musica", "radio"], "music.note"),
            (["religi", "gospel"], "book"),
            (["aberto", "abertos", "globo", "sbt", "record", "band"], "antenna.radiowaves.left.and.right"),
            (["4k", "uhd"], "4k.tv"),
            (["adult", "xxx", "+18"], "eye.slash"),
            (["24h", "24 h"], "clock"),
            (["ppv", "evento"], "ticket"),
        ]
        return table.first { entry in entry.keys.contains { key.contains($0) } }?.symbol ?? "tv"
    }
}
