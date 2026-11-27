import AppKit
import SwiftUI

/// Detalhes do filme dentro da janela principal (área de detalhe do NavigationSplitView).
/// Mostra na hora o que já veio da lista (capa, título, nota) e completa com `get_vod_info`.
struct MovieDetailView: View {
    let movie: Movie
    let store: MovieInfoStore
    /// Do mapa em memória do `WatchStore`.
    var progress: WatchProgress?
    /// Posição de onde começar (nil = do início).
    let onPlay: (Double?) -> Void
    let onOpenInIINA: () -> Void
    var onToggleWatched: () -> Void = {}
    var isFavorite = false
    var onToggleFavorite: () -> Void = {}

    private enum Load: Equatable {
        case loading
        case loaded(MovieInfo)
        case failed
    }

    @State private var load: Load = .loading
    @State private var attempt = 0
    @State private var poster: NSImage?
    @State private var backdrop: NSImage?
    /// O fundo é um backdrop de verdade (nítido) ou a capa desfocada.
    @State private var backdropIsArt = false

    private static let heroHeight: CGFloat = 460

    private var info: MovieInfo? {
        if case .loaded(let info) = load { return info }
        return nil
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                hero
                content(for: load)
                    .padding(.horizontal, Theme.gutter + 4)
                    .padding(.top, 28)
                    .padding(.bottom, 48)
            }
        }
        .background(Theme.velvet)
        .task(id: LoadKey(id: movie.id, attempt: attempt)) { await loadInfo() }
        .task(id: imageKey) { await loadImages() }
    }

    // MARK: - Topo

    private var hero: some View {
        HStack(alignment: .bottom, spacing: 28) {
            PosterArt(image: poster, title: movie.name, isLoading: poster == nil && posterURL != nil)
                .frame(width: 200, height: 300)
                .clipShape(RoundedRectangle(cornerRadius: Theme.posterRadius))
                .overlay {
                    RoundedRectangle(cornerRadius: Theme.posterRadius)
                        .strokeBorder(Theme.screen.opacity(0.08), lineWidth: 1)
                }
                .shadow(color: .black.opacity(0.5), radius: 20, y: 12) // uma sombra, numa view só

            VStack(alignment: .leading, spacing: 14) {
                Text(movie.name)
                    .font(Theme.display)
                    .foregroundStyle(Theme.screen)
                    .lineLimit(3)
                    .minimumScaleFactor(0.75)
                    .fixedSize(horizontal: false, vertical: true)
                    .textSelection(.enabled)
                metaLine
                actions.padding(.top, 6)
            }
            .frame(maxWidth: 620, alignment: .leading)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, Theme.gutter + 4)
        .padding(.bottom, 8)
        .frame(maxWidth: .infinity, minHeight: Self.heroHeight, alignment: .bottomLeading)
        .background { backdropLayer }
        .clipped()
    }

    @ViewBuilder
    private var metaLine: some View {
        let parts = metaParts
        HStack(spacing: 8) {
            if progress?.watched == true {
                WatchedPill()
            }
            if let rating = info?.rating ?? movie.displayRating {
                Label(rating.formatted(.number.precision(.fractionLength(1))), systemImage: "star.fill")
                    .labelStyle(RatingLabelStyle())
                    .monospacedDigit()
                    .foregroundStyle(Theme.screen)
                if !parts.isEmpty { dot }
            }
            ForEach(Array(parts.enumerated()), id: \.offset) { index, part in
                if index > 0 { dot }
                Text(part).lineLimit(1)
            }
            if load == .loading && parts.isEmpty {
                SkeletonBar(width: 180, height: 11)
            }
        }
        .font(.system(size: 13))
        .foregroundStyle(Theme.dim)
    }

    private var dot: some View {
        Text("·").foregroundStyle(Theme.dim.opacity(0.7))
    }

    private var metaParts: [String] {
        guard let info else { return [] }
        var parts: [String] = []
        if let year = info.year { parts.append(String(year)) }
        if let seconds = info.durationSeconds { parts.append(Self.formatDuration(seconds)) }
        if let genre = info.genre { parts.append(genre) }
        return parts
    }

    private var actions: some View {
        HStack(spacing: 10) {
            if let progress, progress.isResumable {
                Button { onPlay(progress.position) } label: {
                    Label("Continuar de \(PlayerView.format(progress.position))", systemImage: "play.fill")
                }
                .buttonStyle(TungstenButtonStyle())
                .keyboardShortcut(.defaultAction)
                .help("Continuar de onde parou (Enter)")

                Button("Assistir do início") { onPlay(nil) }
                    .buttonStyle(OutlineButtonStyle())
            } else {
                Button { onPlay(nil) } label: {
                    Label("Assistir", systemImage: "play.fill")
                }
                .buttonStyle(TungstenButtonStyle())
                .keyboardShortcut(.defaultAction)
                .help("Assistir (Enter)")
            }

            Button("Abrir no IINA", action: onOpenInIINA)
                .buttonStyle(OutlineButtonStyle())
                .help("Abre este filme no IINA")

            if let trailer = info?.trailerURL {
                Button {
                    NSWorkspace.shared.open(trailer)
                } label: {
                    Label("Trailer", systemImage: "play.rectangle")
                }
                .buttonStyle(OutlineButtonStyle())
                .help("Abre o trailer no navegador")
            }

            WatchedToggleButton(watched: progress?.watched == true, action: onToggleWatched)
            FavoriteToggleButton(isFavorite: isFavorite, action: onToggleFavorite)
        }
    }

    /// Imagem pronta (backdrop nítido ou capa desfocada uma vez) + dois gradientes simples.
    private var backdropLayer: some View {
        ZStack {
            Theme.velvet
            if let backdrop {
                Image(nsImage: backdrop)
                    .resizable()
                    .scaledToFill()
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                    .opacity(backdropIsArt ? 0.7 : 0.55)
                    .transition(.opacity)
            } else {
                LinearGradient(colors: [Theme.curtain.opacity(0.35), .clear],
                               startPoint: .topLeading, endPoint: .bottomTrailing)
            }
            LinearGradient(colors: [Theme.velvet.opacity(0.92), Theme.velvet.opacity(0.15)],
                           startPoint: .leading, endPoint: .trailing)
            LinearGradient(colors: [.clear, Theme.velvet], startPoint: .center, endPoint: .bottom)
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    // MARK: - Corpo

    @ViewBuilder
    private func content(for load: Load) -> some View {
        switch load {
        case .loading:
            DetailSkeleton()
        case .failed:
            VStack(alignment: .leading, spacing: 12) {
                Label("Não foi possível carregar os detalhes deste filme.", systemImage: "wifi.exclamationmark")
                    .font(.callout)
                    .foregroundStyle(Theme.dim)
                    .labelStyle(TintedIconLabelStyle())
                Button("Tentar de novo") { attempt += 1 }
                    .buttonStyle(OutlineButtonStyle())
            }
        case .loaded(let info):
            if info.plot == nil && info.cast == nil && info.director == nil {
                Text("O servidor não tem sinopse nem elenco para este filme.")
                    .font(.callout)
                    .foregroundStyle(Theme.dim)
            } else {
                VStack(alignment: .leading, spacing: 26) {
                    if let plot = info.plot {
                        section("Sinopse") {
                            Text(plot)
                                .font(.system(size: 14))
                                .lineSpacing(4)
                                .foregroundStyle(Theme.screen.opacity(0.9))
                        }
                    }
                    if let cast = info.cast {
                        section("Elenco") { credit(cast) }
                    }
                    if let director = info.director {
                        section("Direção") { credit(director) }
                    }
                }
            }
        }
    }

    private func section<Content: View>(_ title: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title)
                .font(Theme.section)
                .foregroundStyle(Theme.screen)
            content()
                .fixedSize(horizontal: false, vertical: true)
                .textSelection(.enabled)
        }
        .frame(maxWidth: 720, alignment: .leading)
    }

    private func credit(_ text: String) -> some View {
        Text(text)
            .font(.system(size: 13))
            .lineSpacing(3)
            .foregroundStyle(Theme.dim)
    }

    // MARK: - Carregamento

    private struct LoadKey: Hashable { let id: Int; let attempt: Int }

    private func loadInfo() async {
        if let cached = store.cached(movie.id) { load = .loaded(cached); return }
        load = .loading
        do {
            let info = try await store.info(for: movie.id)
            guard !Task.isCancelled else { return }
            withAnimation(.easeOut(duration: 0.2)) { load = .loaded(info) }
        } catch {
            // Mensagem fixa: o erro de rede pode citar a URL (com a senha).
            guard !Task.isCancelled, !(error is CancellationError) else { return }
            load = .failed
        }
    }

    private var posterURL: URL? { info?.coverURL ?? movie.posterURL }

    /// Recarrega imagens quando as infos chegam (podem trazer backdrop e capa melhor).
    private var imageKey: ImageKey { ImageKey(poster: posterURL, backdrop: info?.backdropURLs.first, loaded: info != nil) }
    private struct ImageKey: Hashable { let poster: URL?; let backdrop: URL?; let loaded: Bool }

    private func loadImages() async {
        if let url = posterURL, let image = await ImageCache.shared.image(for: url, maxPixel: 600) {
            guard !Task.isCancelled else { return }
            if poster == nil { withAnimation(.easeIn(duration: 0.2)) { poster = image } } else { poster = image }
        }
        guard !Task.isCancelled else { return }

        if let url = info?.backdropURLs.first,
           let image = await ImageCache.shared.image(for: url, maxPixel: 1600), !Task.isCancelled {
            withAnimation(.easeIn(duration: 0.35)) { backdrop = image; backdropIsArt = true }
            return
        }
        // Sem backdrop: a capa desfocada vira a luz do fundo (desfoque feito uma vez, fora da main).
        guard backdrop == nil, load != .loading, let cg = poster?.cgImage(forProposedRect: nil, context: nil, hints: nil)
        else { return }
        let blurred = await Task.detached(priority: .utility) { Backdrop.blur(cg) }.value
        guard let blurred, !Task.isCancelled else { return }
        withAnimation(.easeIn(duration: 0.4)) { backdrop = NSImage(cgImage: blurred, size: .zero); backdropIsArt = false }
    }

    static func formatDuration(_ seconds: Int) -> String {
        let minutes = max(seconds / 60, 1)
        let h = minutes / 60, m = minutes % 60
        if h == 0 { return "\(m) min" }
        return m == 0 ? "\(h)h" : "\(h)h \(m)min"
    }
}

// MARK: - Skeleton

/// Linhas vazias no lugar de sinopse/elenco. Uma animação para o conjunto, parada com "reduzir movimento".
struct DetailSkeleton: View {
    @State private var dimmed = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            SkeletonBar(width: 90, height: 15).padding(.bottom, 4)
            ForEach([1.0, 0.96, 0.98, 0.9, 0.62], id: \.self) { fraction in
                SkeletonBar(width: 720 * fraction, height: 11)
            }
            SkeletonBar(width: 80, height: 15).padding(.top, 18).padding(.bottom, 4)
            SkeletonBar(width: 520, height: 11)
        }
        .frame(maxWidth: 720, alignment: .leading)
        .opacity(dimmed ? 0.45 : 1)
        .onAppear {
            guard !reduceMotion else { return }
            withAnimation(.easeInOut(duration: 1.1).repeatForever(autoreverses: true)) { dimmed = true }
        }
        .accessibilityLabel("Carregando detalhes")
    }
}

struct SkeletonBar: View {
    let width: CGFloat
    let height: CGFloat

    var body: some View {
        RoundedRectangle(cornerRadius: 3)
            .fill(Theme.velvetRaised)
            .frame(maxWidth: width, minHeight: height, maxHeight: height)
    }
}

struct TintedIconLabelStyle: LabelStyle {
    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: 8) {
            configuration.icon.foregroundStyle(Theme.tungsten)
            configuration.title
        }
    }
}

// MARK: - Visto

/// Selo "Visto" na linha de metadados (detalhes de filme e de série).
struct WatchedPill: View {
    var body: some View {
        Label("Visto", systemImage: "checkmark")
            .font(.system(size: 11, weight: .semibold))
            .foregroundStyle(Theme.onTungsten)
            .padding(.horizontal, 8)
            .padding(.vertical, 3)
            .background(Theme.tungsten, in: Capsule())
    }
}

/// Botão quadrado "adicionar / remover dos favoritos" (detalhes de filme e de série).
struct FavoriteToggleButton: View {
    let isFavorite: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: isFavorite ? "heart.fill" : "heart")
                .font(.system(size: 15))
                .foregroundStyle(isFavorite ? Theme.tungsten : Theme.screen.opacity(0.9))
                .frame(width: 20)
                .contentTransition(.symbolEffect(.replace))
        }
        .buttonStyle(OutlineButtonStyle())
        .help(isFavorite ? "Remover dos favoritos" : "Adicionar aos favoritos")
        .accessibilityLabel(isFavorite ? "Remover dos favoritos" : "Adicionar aos favoritos")
    }
}

/// Botão quadrado "marcar como visto / não visto" (ícone só, com dica).
struct WatchedToggleButton: View {
    let watched: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: watched ? "checkmark.circle.fill" : "checkmark.circle")
                .font(.system(size: 16))
                .foregroundStyle(watched ? Theme.tungsten : Theme.screen.opacity(0.9))
                .frame(width: 20)
        }
        .buttonStyle(OutlineButtonStyle())
        .help(watched ? "Marcar como não visto" : "Marcar como visto")
        .accessibilityLabel(watched ? "Marcar como não visto" : "Marcar como visto")
    }
}
