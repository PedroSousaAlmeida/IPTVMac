import AppKit
import CoreImage
import CoreImage.CIFilterBuiltins
import SwiftUI

// MARK: - Destaque ("Chegou por último")

/// Faixa de abertura da vitrine ("Todos os filmes"/"Todas as séries"): o item mais novo, iluminado pela própria capa
/// desfocada. O desfoque é feito uma vez só, com Core Image fora da main thread; nada de
/// `.blur` ao vivo (que seria refeito a cada quadro da rolagem).
struct FeaturedHero<Item: CatalogItem>: View {
    let movie: Item
    let onOpen: () -> Void
    /// nil (séries): o botão principal abre os detalhes, onde ficam os episódios.
    let onPlay: (() -> Void)?

    @State private var poster: NSImage?
    @State private var backdrop: NSImage?

    var body: some View {
        HStack(alignment: .bottom, spacing: 28) {
            PosterArt(image: poster, title: movie.name, isLoading: poster == nil && movie.posterURL != nil,
                      symbol: Item.kind.symbol)
                .frame(width: 168, height: 252) // 2:3 fixo; só a largura deixava o HStack esticar a altura
                .clipShape(RoundedRectangle(cornerRadius: Theme.posterRadius))
                .shadow(color: .black.opacity(0.45), radius: 18, y: 10) // uma sombra só, numa view só
                .onTapGesture(perform: onOpen)

            VStack(alignment: .leading, spacing: 12) {
                Text(Item.kind.featuredEyebrow)
                    .font(Theme.meta.weight(.semibold))
                    .foregroundStyle(Theme.tungsten)
                Text(movie.name)
                    .font(Theme.display)
                    .foregroundStyle(Theme.screen)
                    .lineLimit(2)
                    .minimumScaleFactor(0.8)
                    .fixedSize(horizontal: false, vertical: true)
                metaLine
                HStack(spacing: 10) {
                    if let onPlay {
                        Button(action: onPlay) {
                            Label("Assistir", systemImage: "play.fill")
                        }
                        .buttonStyle(TungstenButtonStyle())
                        Button("Detalhes", action: onOpen)
                            .buttonStyle(OutlineButtonStyle())
                    } else {
                        Button(action: onOpen) {
                            Label("Ver episódios", systemImage: "list.and.film")
                        }
                        .buttonStyle(TungstenButtonStyle())
                    }
                }
                .padding(.top, 6)
            }
            .frame(maxWidth: 560, alignment: .leading)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, Theme.gutter + 4)
        .padding(.top, 36)
        .padding(.bottom, 28)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background { backdropLayer }
        .clipped()
        .task(id: movie.posterURL) { await load() }
    }

    @ViewBuilder
    private var metaLine: some View {
        HStack(spacing: 14) {
            if let rating = movie.displayRating {
                Label(rating.formatted(.number.precision(.fractionLength(1))), systemImage: "star.fill")
                    .labelStyle(RatingLabelStyle())
                    .monospacedDigit()
            }
            if let added = movie.added {
                Text("\(Item.kind.addedVerb) \(added.formatted(.relative(presentation: .named)))")
            }
        }
        .font(Theme.meta)
        .foregroundStyle(Theme.dim)
    }

    private var backdropLayer: some View {
        ZStack {
            Theme.velvet
            if let backdrop {
                Image(nsImage: backdrop)
                    .resizable()
                    .scaledToFill()
                    .opacity(0.55)
                    .transition(.opacity)
            } else {
                LinearGradient(colors: [Theme.curtain.opacity(0.35), .clear],
                               startPoint: .topLeading, endPoint: .bottomTrailing)
            }
            // Escurece para o fundo da sala embaixo e à esquerda (texto legível, emenda com a grade).
            LinearGradient(colors: [Theme.velvet.opacity(0.9), Theme.velvet.opacity(0.2)],
                           startPoint: .leading, endPoint: .trailing)
            LinearGradient(colors: [.clear, Theme.velvet], startPoint: .center, endPoint: .bottom)
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    private func load() async {
        poster = nil
        backdrop = nil
        guard let url = movie.posterURL else { return }
        guard let image = await ImageCache.shared.image(for: url), !Task.isCancelled else { return }
        withAnimation(.easeIn(duration: 0.2)) { poster = image }
        guard let cg = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else { return }
        let blurred = await Task.detached(priority: .utility) { Backdrop.blur(cg) }.value
        guard let blurred, !Task.isCancelled else { return }
        withAnimation(.easeIn(duration: 0.4)) { backdrop = NSImage(cgImage: blurred, size: .zero) }
    }
}

enum Backdrop {
    /// Desfoque forte + um pouco mais de saturação: vira "luz" da capa, não imagem.
    static func blur(_ cg: CGImage, radius: Float = 36) -> CGImage? {
        let input = CIImage(cgImage: cg)
        let blur = CIFilter.gaussianBlur()
        blur.inputImage = input.clampedToExtent()
        blur.radius = radius
        let color = CIFilter.colorControls()
        color.inputImage = blur.outputImage
        color.saturation = 1.25
        guard let output = color.outputImage?.cropped(to: input.extent) else { return nil }
        return CIContext(options: [.cacheIntermediates: false]).createCGImage(output, from: input.extent)
    }
}

// MARK: - Faixa horizontal

/// Prateleira horizontal (LazyHStack). Os ids são strings próprias para não colidir com os
/// ids da grade no `ScrollViewReader` (a navegação por setas usa `scrollTo(movie.id)`).
struct PosterShelf<Item: CatalogItem, MenuItems: View>: View {
    let title: String
    let movies: [Item]
    /// Progresso já em memória (mapa do `WatchStore`), nunca consulta ao banco por célula.
    var progress: (Item) -> WatchProgress? = { _ in nil }
    /// Do Set em memória do catálogo (selo de favorito na capa).
    var isFavorite: (Item) -> Bool = { _ in false }
    let onOpen: (Item) -> Void
    /// nil (séries): duplo clique também abre os detalhes.
    let onPlay: ((Item) -> Void)?
    /// Itens extras do menu de contexto (visto / continuar assistindo).
    @ViewBuilder var menu: (Item) -> MenuItems

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(title)
                .font(Theme.section)
                .foregroundStyle(Theme.screen)
                .padding(.horizontal, Theme.gutter)
            ScrollView(.horizontal) {
                LazyHStack(alignment: .top, spacing: 16) {
                    ForEach(movies, id: \.shelfKey) { movie in
                        PosterCell(movie: movie, progress: progress(movie), isFavorite: isFavorite(movie))
                            .frame(width: 132)
                            // Duplo clique toca; o simples só abre os detalhes depois de descartar o duplo.
                            .gesture(TapGesture(count: 2).onEnded { (onPlay ?? onOpen)(movie) }
                                .exclusively(before: TapGesture().onEnded { onOpen(movie) }))
                            .contextMenu {
                                Button("Ver detalhes") { onOpen(movie) }
                                if let onPlay { Button("Assistir") { onPlay(movie) } }
                                menu(movie)
                            }
                            .help(movie.name)
                    }
                }
                .padding(.horizontal, Theme.gutter)
                .padding(.vertical, 6) // espaço para o zoom do hover não cortar
            }
            .scrollIndicators(.never)
        }
    }
}

private extension CatalogItem {
    var shelfKey: String { "shelf-\(id)" }
}

// MARK: - Continuar assistindo

/// Faixa "Continuar assistindo": capa com a barrinha de progresso e quanto falta.
/// Os dados vêm prontos do `WatchStore` (memória); clique retoma.
struct ContinueShelf: View {
    let items: [WatchProgress]
    let onResume: (WatchProgress) -> Void
    let onRestart: (WatchProgress) -> Void
    let onRemove: (WatchProgress) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Continuar assistindo")
                .font(Theme.section)
                .foregroundStyle(Theme.screen)
                .padding(.horizontal, Theme.gutter)
            ScrollView(.horizontal) {
                LazyHStack(alignment: .top, spacing: 16) {
                    ForEach(items) { item in
                        ContinueCard(item: item)
                            .frame(width: 132)
                            .onTapGesture { onResume(item) }
                            .contextMenu {
                                Button("Continuar de \(PlayerView.format(item.position))") { onResume(item) }
                                Button("Assistir do início") { onRestart(item) }
                                Divider()
                                Button("Remover de Continuar assistindo") { onRemove(item) }
                            }
                            .help(item.title)
                    }
                }
                .padding(.horizontal, Theme.gutter)
                .padding(.vertical, 6)
            }
            .scrollIndicators(.never)
        }
    }
}

private struct ContinueCard: View {
    let item: WatchProgress

    @State private var image: NSImage?
    @State private var loaded = false
    @State private var hovering = false

    /// Episódio: "Série · T1E3 · Título" → nome da série e "T1E3 · Título".
    private var lines: (title: String, subtitle: String?) {
        let parts = item.title.components(separatedBy: " · ")
        guard item.key.kind == .episode, parts.count >= 2 else { return (item.title, nil) }
        return (parts[0], parts.dropFirst().joined(separator: " · "))
    }

    private var remaining: String? {
        guard item.duration > 0 else { return nil }
        let left = Int(max(item.duration - item.position, 0)) / 60
        return left < 1 ? "Quase no fim" : "Restam \(left) min"
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Color.clear
                .aspectRatio(2 / 3, contentMode: .fit)
                .overlay {
                    PosterArt(image: image, title: lines.title, isLoading: item.posterURL != nil && !loaded,
                              symbol: item.key.kind == .movie ? "film" : "tv")
                }
                .overlay {
                    Image(systemName: "play.fill")
                        .font(.system(size: 18))
                        .foregroundStyle(.white)
                        .frame(width: 42, height: 42)
                        .background(.black.opacity(0.55), in: Circle())
                        .opacity(hovering ? 1 : 0)
                }
                .overlay(alignment: .bottom) { ProgressStrip(fraction: item.fraction) }
                .clipShape(RoundedRectangle(cornerRadius: Theme.posterRadius))
                .overlay {
                    RoundedRectangle(cornerRadius: Theme.posterRadius)
                        .strokeBorder(hovering ? Theme.tungsten.opacity(0.45) : Theme.screen.opacity(0.07), lineWidth: 1)
                }
            Text(lines.title)
                .font(Theme.posterTitle)
                .lineLimit(1)
                .foregroundStyle(hovering ? Theme.screen : Theme.dim)
            if let detail = lines.subtitle ?? remaining {
                Text(detail)
                    .font(.system(size: 11))
                    .lineLimit(1)
                    .foregroundStyle(Theme.dim.opacity(0.85))
            }
        }
        .contentShape(Rectangle())
        .onHover { hovering = $0 }
        .animation(.easeOut(duration: 0.14), value: hovering)
        .task(id: item.posterURL) {
            guard let url = item.posterURL else { loaded = true; return }
            let result = await ImageCache.shared.image(for: url)
            guard !Task.isCancelled else { return }
            loaded = true
            withAnimation(.easeIn(duration: 0.15)) { image = result }
        }
    }
}

/// Barrinha fina de progresso na base da capa/miniatura.
struct ProgressStrip: View {
    let fraction: Double

    var body: some View {
        GeometryReader { geo in
            ZStack(alignment: .leading) {
                Rectangle().fill(.black.opacity(0.55))
                Rectangle().fill(Theme.tungsten)
                    .frame(width: geo.size.width * min(max(fraction, 0.02), 1))
            }
        }
        .frame(height: 3)
        .allowsHitTesting(false)
        .accessibilityLabel("\(Int(fraction * 100))% assistido")
    }
}

/// Selo discreto de "visto" no canto da capa.
struct WatchedBadge: View {
    var body: some View {
        Image(systemName: "checkmark")
            .font(.system(size: 9, weight: .bold))
            .foregroundStyle(Theme.onTungsten)
            .frame(width: 18, height: 18)
            .background(Theme.tungsten.opacity(0.92), in: Circle())
            .padding(6)
            .accessibilityLabel("Visto")
    }
}

/// Selo discreto de favorito na capa (filmes e séries): coração tungstênio sobre fundo escuro.
/// Coração, não estrela: a estrela da capa já é a nota.
struct FavoriteBadge: View {
    var body: some View {
        Image(systemName: "heart.fill")
            .font(.system(size: 8.5, weight: .bold))
            .foregroundStyle(Theme.tungsten)
            .frame(width: 18, height: 18)
            .background(.black.opacity(0.62), in: Circle())
            .padding(6)
            .accessibilityLabel("Favorito")
    }
}

// MARK: - Capa (imagem ou substituto)

/// Arte da capa sem estado próprio: imagem, skeleton (carregando) ou cartela com o título.
struct PosterArt: View {
    let image: NSImage?
    let title: String
    let isLoading: Bool
    var symbol = "film"

    var body: some View {
        ZStack {
            Theme.velvetRaised
            if let image {
                Image(nsImage: image)
                    .resizable()
                    .scaledToFill()
                    .transition(.opacity)
            } else if !isLoading {
                // Sem capa ou falhou: cartela de cinema com o título.
                VStack(spacing: 10) {
                    Image(systemName: symbol)
                        .font(.system(size: 22, weight: .light))
                        .foregroundStyle(Theme.tungsten.opacity(0.7))
                    Text(title)
                        .font(.system(size: 13, weight: .semibold, design: .serif))
                        .foregroundStyle(Theme.screen.opacity(0.85))
                        .multilineTextAlignment(.center)
                        .lineLimit(4)
                }
                .padding(12)
            }
        }
    }
}

struct RatingLabelStyle: LabelStyle {
    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: 3) {
            configuration.icon.foregroundStyle(Theme.tungsten)
            configuration.title
        }
    }
}

// MARK: - Carregando

/// Grade de capas vazias enquanto o catálogo chega. Uma única animação (opacidade do conjunto),
/// não uma por célula; parada se o usuário pediu menos movimento.
struct SkeletonGrid: View {
    let minCellWidth: CGFloat
    let spacing: CGFloat
    var label = "Carregando filmes"

    @State private var dimmed = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                RoundedRectangle(cornerRadius: 4)
                    .fill(Theme.velvetRaised)
                    .frame(width: 220, height: 26)
                LazyVGrid(columns: [GridItem(.adaptive(minimum: minCellWidth, maximum: 230), spacing: spacing)],
                          spacing: 22) {
                    ForEach(0..<24, id: \.self) { _ in
                        VStack(alignment: .leading, spacing: 8) {
                            RoundedRectangle(cornerRadius: Theme.posterRadius)
                                .fill(Theme.velvetRaised)
                                .aspectRatio(2 / 3, contentMode: .fit)
                            RoundedRectangle(cornerRadius: 3)
                                .fill(Theme.velvetRaised)
                                .frame(width: 90, height: 10)
                        }
                    }
                }
            }
            .padding(Theme.gutter)
        }
        .scrollDisabled(true)
        .opacity(dimmed ? 0.45 : 1)
        .onAppear {
            guard !reduceMotion else { return }
            withAnimation(.easeInOut(duration: 1.1).repeatForever(autoreverses: true)) { dimmed = true }
        }
        .accessibilityLabel(label)
    }
}

// MARK: - Estado vazio

/// Estado vazio/erro com a voz do app: ícone em luz de projetor, título em serifa, ação clara.
struct CinemaEmptyState<Actions: View>: View {
    let symbol: String
    let title: String
    var message: String?
    @ViewBuilder var actions: Actions

    var body: some View {
        VStack(spacing: 14) {
            Image(systemName: symbol)
                .font(.system(size: 34, weight: .light))
                .foregroundStyle(Theme.tungsten)
                .padding(.bottom, 4)
            Text(title)
                .font(Theme.title)
                .foregroundStyle(Theme.screen)
                .multilineTextAlignment(.center)
            if let message {
                Text(message)
                    .font(.callout)
                    .foregroundStyle(Theme.dim)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: 380)
            }
            actions.padding(.top, 6)
        }
        .padding(40)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityElement(children: .contain)
    }
}

extension CinemaEmptyState where Actions == EmptyView {
    init(symbol: String, title: String, message: String? = nil) {
        self.init(symbol: symbol, title: title, message: message) { EmptyView() }
    }
}
