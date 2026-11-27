import SwiftUI

struct MoviesView: View {
    let client: XtreamClient
    @Environment(SessionStore.self) private var session
    @State private var catalog: MovieCatalog?

    var body: some View {
        Group {
            if let catalog {
                MoviesBrowser(catalog: catalog, client: client) { session.logout() }
            } else {
                ProgressView()
            }
        }
        // Um catálogo por conta: se as credenciais mudarem, recria (e lê o cache da nova conta).
        .task(id: client.credentials) {
            let catalog = MovieCatalog(client: client)
            self.catalog = catalog
            await catalog.start()
        }
    }
}

private struct MoviesBrowser: View {
    @Bindable var catalog: MovieCatalog
    let client: XtreamClient
    let onLogout: () -> Void

    @State private var playing: Movie?
    @State private var selectedID: Movie.ID?
    @State private var columnCount = 1
    @FocusState private var gridFocused: Bool

    private static let minCellWidth: CGFloat = 150
    private static let spacing: CGFloat = 16
    private static let padding: CGFloat = 16

    var body: some View {
        NavigationSplitView {
            sidebar
        } detail: {
            grid
                .overlay { emptyState }
                .searchable(text: $catalog.query, placement: .toolbar, prompt: "Buscar filme")
                .onSubmit(of: .search) {
                    // Enter na busca leva o foco para a grade, já no primeiro resultado
                    // (depois de aplicar o filtro, sem esperar o debounce).
                    Task {
                        await catalog.commitSearch()
                        selectedID = catalog.visible.first?.id
                        gridFocused = true
                    }
                }
                .navigationTitle(catalog.title(for: catalog.scope))
                .navigationSubtitle(subtitle)
                .toolbar { detailToolbar }
        }
        .sheet(item: $playing) { movie in
            PlayerView(movie: movie, url: client.streamURL(for: movie))
        }
    }

    // MARK: Sidebar

    private var sidebar: some View {
        List(selection: Binding<CatalogScope?>(
            get: { catalog.scope },
            set: { catalog.scope = $0 ?? .all }
        )) {
            Label("Todos os filmes", systemImage: "film.stack")
                .badge(catalog.totalCount)
                .tag(CatalogScope.all)

            if !catalog.categories.isEmpty {
                Section("Categorias") {
                    ForEach(catalog.categories) { category in
                        Text(category.name)
                            .badge(catalog.counts[category.id] ?? 0)
                            .tag(CatalogScope.category(category.id))
                    }
                }
            }
        }
        .navigationTitle("Categorias")
        .navigationSplitViewColumnWidth(min: 200, ideal: 240)
        .toolbar { Button("Sair", action: onLogout) }
    }

    // MARK: Grade

    private var grid: some View {
        ScrollViewReader { proxy in
            ScrollView {
                Color.clear.frame(height: 0).id(Self.topAnchor)
                LazyVGrid(
                    columns: [GridItem(.adaptive(minimum: Self.minCellWidth, maximum: 230), spacing: Self.spacing)],
                    spacing: 20
                ) {
                    ForEach(catalog.visible) { movie in
                        // Sem `.id()` aqui: o id do ForEach já serve ao scrollTo, e `.id` extra atrapalha o lazy.
                        PosterCell(movie: movie, isSelected: movie.id == selectedID)
                            .onTapGesture(count: 2) { playing = movie }
                            .simultaneousGesture(TapGesture().onEnded {
                                selectedID = movie.id
                                gridFocused = true
                            })
                            .contextMenu {
                                Button("Reproduzir") { playing = movie }
                            }
                    }
                }
                .padding(Self.padding)
            }
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width in
                let usable = width - Self.padding * 2 + Self.spacing
                columnCount = max(1, Int(usable / (Self.minCellWidth + Self.spacing)))
            }
            .focusable()
            .focused($gridFocused)
            .focusEffectDisabled()
            .onKeyPress(.return) {
                guard let movie = selectedMovie else { return .ignored }
                playing = movie
                return .handled
            }
            .onKeyPress(keys: [.leftArrow, .rightArrow, .upArrow, .downArrow]) { press in
                moveSelection(press.key, proxy: proxy)
            }
            .onChange(of: catalog.scope) { proxy.scrollTo(Self.topAnchor, anchor: .top) }
            .onChange(of: catalog.sort) { proxy.scrollTo(Self.topAnchor, anchor: .top) }
        }
    }

    private static let topAnchor = "grid-top"

    private var selectedMovie: Movie? {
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

    // MARK: Estados vazios / erro

    @ViewBuilder
    private var emptyState: some View {
        if !catalog.hasData {
            if let error = catalog.refreshError {
                ContentUnavailableView {
                    Label("Não foi possível carregar os filmes", systemImage: "wifi.exclamationmark")
                } description: {
                    Text(error)
                } actions: {
                    Button("Tentar de novo") { Task { await catalog.refresh() } }
                        .keyboardShortcut(.defaultAction)
                        .disabled(catalog.isRefreshing)
                }
            } else {
                ProgressView("Carregando filmes…")
            }
        } else if catalog.visible.isEmpty && !catalog.isFiltering {
            if !catalog.query.isEmpty {
                ContentUnavailableView {
                    Label("Nenhum resultado para “\(catalog.query)”", systemImage: "magnifyingglass")
                } description: {
                    Text(catalog.scope == .all ? "Confira a ortografia ou tente outro termo."
                                               : "Nada nesta categoria.")
                } actions: {
                    if catalog.scope != .all {
                        Button("Buscar em todos os filmes") { catalog.scope = .all }
                    }
                }
            } else {
                ContentUnavailableView("Nenhum filme nesta categoria", systemImage: "film")
            }
        }
    }

    // MARK: Toolbar

    private var subtitle: String {
        guard catalog.hasData else { return "" }
        let count = catalog.visible.count
        return count == 1 ? "1 filme" : "\(count.formatted()) filmes"
    }

    @ToolbarContentBuilder
    private var detailToolbar: some ToolbarContent {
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
                    ForEach(MovieSort.allCases) { Text($0.title).tag($0) }
                }
                .pickerStyle(.inline)
            } label: {
                Label("Ordenar: \(catalog.sort.title)", systemImage: "arrow.up.arrow.down")
            }
            .help("Ordenar por \(catalog.sort.title.lowercased())")
        }
    }

    private var lastUpdatedHelp: String {
        guard let date = catalog.lastUpdated else { return "Atualizar catálogo" }
        return "Atualizado \(date.formatted(.relative(presentation: .named))). Clique para atualizar."
    }
}

// MARK: - Célula

struct PosterCell: View {
    let movie: Movie
    var isSelected = false

    @State private var image: NSImage?
    @State private var loadedURL: URL?
    @State private var hovering = false

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Color.clear
                .aspectRatio(2 / 3, contentMode: .fit)
                .overlay { poster }
                .overlay(alignment: .topTrailing) { ratingBadge }
                .clipShape(RoundedRectangle(cornerRadius: 8))
                .overlay {
                    RoundedRectangle(cornerRadius: 8)
                        .strokeBorder(isSelected ? Color.accentColor : .clear, lineWidth: 3)
                }
                .shadow(color: .black.opacity(hovering ? 0.35 : 0), radius: hovering ? 8 : 0, y: hovering ? 4 : 0)
                .scaleEffect(hovering ? 1.03 : 1)

            Text(movie.name)
                .font(.callout)
                .lineLimit(2, reservesSpace: true)
                .foregroundStyle(hovering || isSelected ? .primary : .secondary)
        }
        .contentShape(Rectangle())
        .onHover { hovering = $0 }
        .animation(.easeOut(duration: 0.12), value: hovering)
        // `.task` é cancelada quando a célula sai da tela: a requisição da capa é cancelada junto.
        .task(id: movie.posterURL) { await loadPoster() }
    }

    @ViewBuilder
    private var poster: some View {
        if let image {
            Image(nsImage: image)
                .resizable()
                .scaledToFill()
                .transition(.opacity)
        } else {
            ZStack {
                Rectangle().fill(.quaternary)
                VStack(spacing: 8) {
                    Image(systemName: "film").font(.largeTitle)
                    if movie.posterURL == nil || loadedURL == movie.posterURL {
                        // Sem capa (ou falhou): mostra o título no lugar.
                        Text(movie.name)
                            .font(.caption)
                            .multilineTextAlignment(.center)
                            .lineLimit(4)
                            .padding(.horizontal, 8)
                    }
                }
                .foregroundStyle(.secondary)
            }
        }
    }

    @ViewBuilder
    private var ratingBadge: some View {
        if let rating = movie.displayRating {
            Label(rating.formatted(.number.precision(.fractionLength(1))), systemImage: "star.fill")
                .labelStyle(RatingLabelStyle())
                .font(.caption2.weight(.semibold))
                .monospacedDigit()
                .foregroundStyle(.white)
                .padding(.horizontal, 6)
                .padding(.vertical, 3)
                .background(.black.opacity(0.65), in: Capsule())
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

private struct RatingLabelStyle: LabelStyle {
    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: 2) {
            configuration.icon.foregroundStyle(.yellow)
            configuration.title
        }
    }
}
