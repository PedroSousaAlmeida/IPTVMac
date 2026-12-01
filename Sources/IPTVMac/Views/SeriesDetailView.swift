import AppKit
import SwiftUI

/// Detalhes da série dentro da janela principal: o que já veio da lista (capa, sinopse, nota)
/// aparece na hora; temporadas e episódios chegam com `get_series_info` (cache em memória).
struct SeriesDetailView: View {
    let series: Series
    let store: SeriesInfoStore
    let client: XtreamClient
    let watch: WatchStore
    /// Vindo de "Continuar assistindo": tocar este episódio assim que a lista chegar.
    var resume: ResumeRequest?
    let onPlay: (Playback) -> Void
    let onOpenInIINA: (URL) -> Void
    var isFavorite = false
    var onToggleFavorite: () -> Void = {}

    private enum Load: Equatable {
        case loading
        case loaded(SeriesInfo)
        case failed
    }

    @State private var load: Load = .loading
    @State private var attempt = 0
    @State private var selectedSeason: Int?
    @State private var handledResume: UUID?
    @State private var poster: NSImage?
    @State private var backdrop: NSImage?
    @State private var backdropIsArt = false

    private static let heroHeight: CGFloat = 420

    private var info: SeriesInfo? {
        if case .loaded(let info) = load { return info }
        return nil
    }

    private var season: SeriesSeason? {
        guard let info else { return nil }
        return info.seasons.first { $0.number == selectedSeason } ?? info.seasons.first
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                hero
                VStack(alignment: .leading, spacing: 30) {
                    about
                    episodesSection
                }
                .padding(.horizontal, Theme.gutter + 4)
                .padding(.top, 28)
                .padding(.bottom, 48)
            }
        }
        .background(Theme.velvet)
        .task(id: LoadKey(id: series.id, attempt: attempt)) { await loadInfo() }
        .task(id: imageKey) { await loadImages() }
    }

    // MARK: - Topo

    private var hero: some View {
        HStack(alignment: .bottom, spacing: 28) {
            PosterArt(image: poster, title: series.name, isLoading: poster == nil && posterURL != nil, symbol: "tv")
                .frame(width: 180, height: 270)
                .clipShape(RoundedRectangle(cornerRadius: Theme.posterRadius))
                .overlay {
                    RoundedRectangle(cornerRadius: Theme.posterRadius)
                        .strokeBorder(Theme.screen.opacity(0.08), lineWidth: 1)
                }
                .shadow(color: .black.opacity(0.5), radius: 20, y: 12) // uma sombra, numa view só

            VStack(alignment: .leading, spacing: 14) {
                Text(series.name)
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

    private var metaLine: some View {
        let parts = metaParts
        return HStack(spacing: 8) {
            if let rating = info?.details.rating ?? series.displayRating {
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
            if let info, !info.playlist.isEmpty, info.playlist.allSatisfy({ isWatched($0) }) {
                WatchedPill()
            }
        }
        .font(.system(size: 13))
        .foregroundStyle(Theme.dim)
    }

    private var dot: some View { Text("·").foregroundStyle(Theme.dim.opacity(0.7)) }

    private var metaParts: [String] {
        var parts: [String] = []
        if let year = info?.details.year ?? series.year { parts.append(String(year)) }
        if let genre = info?.details.genre ?? series.genre { parts.append(genre) }
        if let info, !info.seasons.isEmpty {
            let regular = info.seasons.filter { $0.number != 0 }.count
            if regular > 0 { parts.append(regular == 1 ? "1 temporada" : "\(regular) temporadas") }
        }
        return parts
    }

    private var actions: some View {
        HStack(spacing: 10) {
            if let (episode, progress) = resumable {
                Button { play(episode, from: .at(progress.position)) } label: {
                    Label("Continuar \(episode.code) de \(PlayerView.format(progress.position))", systemImage: "play.fill")
                }
                .buttonStyle(TungstenButtonStyle())
                .keyboardShortcut(.defaultAction)
                .help("Continuar \(episode.code) · \(episode.title) (Enter)")
                Button("Assistir do início") { play(episode, from: .beginning) }
                    .buttonStyle(OutlineButtonStyle())
                    .help("\(episode.code) do começo")
            } else if let next = suggested {
                Button { play(next, from: .beginning) } label: {
                    Label("Assistir \(next.code)", systemImage: "play.fill")
                }
                .buttonStyle(TungstenButtonStyle())
                .keyboardShortcut(.defaultAction)
                .help("\(next.code) · \(next.title) (Enter)")
            } else if load == .loading {
                Button {} label: { Label("Carregando episódios…", systemImage: "play.fill") }
                    .buttonStyle(TungstenButtonStyle())
                    .disabled(true)
            }

            if let trailer = info?.details.trailerURL {
                Button {
                    NSWorkspace.shared.open(trailer)
                } label: {
                    Label("Trailer", systemImage: "play.rectangle")
                }
                .buttonStyle(OutlineButtonStyle())
                .help("Abre o trailer no navegador")
            }

            FavoriteToggleButton(isFavorite: isFavorite, action: onToggleFavorite)
        }
    }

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

    // MARK: - Sinopse e créditos

    @ViewBuilder
    private var about: some View {
        let plot = info?.details.plot ?? series.plot
        let cast = info?.details.cast ?? series.cast
        let director = info?.details.director ?? series.director
        if plot != nil || cast != nil || director != nil {
            VStack(alignment: .leading, spacing: 22) {
                if let plot {
                    section("Sinopse") {
                        Text(plot)
                            .font(.system(size: 14))
                            .lineSpacing(4)
                            .foregroundStyle(Theme.screen.opacity(0.9))
                    }
                }
                if let cast { section("Elenco") { credit(cast) } }
                if let director { section("Criação") { credit(director) } }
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
            .lineLimit(4)
            .foregroundStyle(Theme.dim)
    }

    // MARK: - Temporadas e episódios

    @ViewBuilder
    private var episodesSection: some View {
        switch load {
        case .loading:
            DetailSkeleton()
        case .failed:
            VStack(alignment: .leading, spacing: 12) {
                Label("Não foi possível carregar os episódios desta série.", systemImage: "wifi.exclamationmark")
                    .font(.callout)
                    .foregroundStyle(Theme.dim)
                    .labelStyle(TintedIconLabelStyle())
                Button("Tentar de novo") { attempt += 1 }
                    .buttonStyle(OutlineButtonStyle())
            }
        case .loaded(let info):
            if info.seasons.isEmpty {
                Text("O servidor não tem episódios para esta série.")
                    .font(.callout)
                    .foregroundStyle(Theme.dim)
            } else if let season {
                VStack(alignment: .leading, spacing: 16) {
                    HStack(alignment: .firstTextBaseline, spacing: 12) {
                        Text("Episódios")
                            .font(Theme.title)
                            .foregroundStyle(Theme.screen)
                        Text(season.episodes.count == 1 ? "1 episódio" : "\(season.episodes.count) episódios")
                            .font(Theme.meta)
                            .monospacedDigit()
                            .foregroundStyle(Theme.dim)
                    }
                    if info.seasons.count > 1 {
                        SeasonPicker(seasons: info.seasons, selected: season.number) { number in
                            withAnimation(.easeOut(duration: 0.15)) { selectedSeason = number }
                        }
                    }
                    LazyVStack(alignment: .leading, spacing: 4) {
                        ForEach(season.episodes) { episode in
                            let progress = watch.progress(for: key(episode))
                            EpisodeRow(episode: episode, fallbackImage: poster, progress: progress)
                                .onTapGesture { play(episode) }
                                .contextMenu {
                                    if let progress, progress.isResumable {
                                        Button("Continuar de \(PlayerView.format(progress.position))") { play(episode) }
                                        Button("Assistir do início") { play(episode, from: .beginning) }
                                    } else {
                                        Button("Assistir") { play(episode) }
                                    }
                                    Button("Abrir no IINA") { onOpenInIINA(client.streamURL(for: episode)) }
                                    Divider()
                                    Button(progress?.watched == true ? "Marcar como não visto" : "Marcar como visto") {
                                        setWatched(episode, !(progress?.watched ?? false))
                                    }
                                    if let progress, progress.isResumable {
                                        Button("Remover de Continuar assistindo") { watch.removeFromContinue(progress) }
                                    }
                                }
                        }
                    }
                    .frame(maxWidth: 900, alignment: .leading)
                    .id(season.number) // trocar de temporada não reaproveita linhas (nem miniaturas)
                }
            }
        }
    }

    // MARK: - Progresso

    private func key(_ episode: Episode) -> WatchKey { WatchKey(kind: .episode, id: episode.id) }

    private func isWatched(_ episode: Episode) -> Bool { watch.progress(for: key(episode))?.watched == true }

    /// Episódio desta série em andamento (o mais recente), se ainda estiver na lista.
    private var resumable: (Episode, WatchProgress)? {
        guard let info, let latest = watch.latestBySeries[series.id], latest.isResumable,
              let episode = info.playlist.first(where: { $0.id == latest.key.id }) else { return nil }
        return (episode, latest)
    }

    /// Próximo não visto depois do último visto; sem nada visto, o primeiro da temporada aberta.
    private var suggested: Episode? {
        guard let info else { return nil }
        let list = info.playlist
        if let last = list.lastIndex(where: { isWatched($0) }) {
            let rest = list.suffix(from: last + 1)
            return rest.first(where: { !isWatched($0) }) ?? season?.episodes.first
        }
        return season?.episodes.first
    }

    private func setWatched(_ episode: Episode, _ watched: Bool) {
        watch.setWatched(key(episode), watched, title: Self.historyTitle(series, episode),
                         posterURL: series.posterURL, seriesID: series.id)
    }

    private enum Start {
        /// Retoma se houver progresso; senão do início.
        case auto
        case beginning
        case at(Double)
    }

    private func play(_ episode: Episode, from start: Start = .auto) {
        guard let list = info?.playlist, let index = list.firstIndex(where: { $0.id == episode.id }) else { return }
        let start: Double? = switch start {
        case .beginning: nil
        case .at(let seconds): seconds
        case .auto: watch.progress(for: key(episode)).flatMap { $0.isResumable ? $0.position : nil }
        }
        onPlay(Self.playback(at: index, in: list, series: series, client: client, watch: watch, startAt: start))
    }

    static func historyTitle(_ series: Series, _ episode: Episode) -> String {
        "\(series.name) · \(episode.code) · \(episode.title)"
    }

    /// Monta o `Playback` do episódio com o próximo não visto encadeado (atravessa temporadas).
    /// Estático: a corrente não segura a View.
    @MainActor
    static func playback(at index: Int, in list: [Episode], series: Series, client: XtreamClient,
                         watch: WatchStore, startAt: Double?) -> Playback {
        let episode = list[index]
        let context = WatchContext(key: WatchKey(kind: .episode, id: episode.id),
                                   title: historyTitle(series, episode), posterURL: series.posterURL,
                                   seriesID: series.id, startAt: startAt)
        var result = Playback(title: historyTitle(series, episode), url: client.streamURL(for: episode),
                              watch: context)
        result.lookup = .episode(seriesTitle: series.name, season: episode.season, episode: episode.number)
        // Próximo = o primeiro não visto depois deste (se todos os seguintes já foram vistos, o seguinte mesmo).
        let after = list.indices.dropFirst(index + 1)
        let unwatched = after.first { watch.progress(for: WatchKey(kind: .episode, id: list[$0].id))?.watched != true }
        if let nextIndex = unwatched ?? after.first {
            let next = list[nextIndex]
            result.next = .init(label: "\(next.code) · \(next.title)") {
                let p = watch.progress(for: WatchKey(kind: .episode, id: next.id))
                return Self.playback(at: nextIndex, in: list, series: series, client: client, watch: watch,
                                     startAt: p?.isResumable == true ? p?.position : nil)
            }
        }
        return result
    }

    // MARK: - Carregamento

    private struct LoadKey: Hashable { let id: Int; let attempt: Int }

    private func loadInfo() async {
        if let cached = store.cached(series.id) { apply(cached, animated: false); return }
        load = .loading
        do {
            let info = try await store.info(for: series.id)
            guard !Task.isCancelled else { return }
            apply(info, animated: true)
        } catch {
            // Mensagem fixa: o erro de rede pode citar a URL (com a senha).
            guard !Task.isCancelled, !(error is CancellationError) else { return }
            load = .failed
        }
    }

    private func apply(_ info: SeriesInfo, animated: Bool) {
        if animated {
            withAnimation(.easeOut(duration: 0.2)) { load = .loaded(info) }
        } else {
            load = .loaded(info)
        }
        if selectedSeason == nil || !info.seasons.contains(where: { $0.number == selectedSeason }) {
            // Abre na temporada do episódio em andamento ou do próximo sugerido.
            let focus = resumable?.0 ?? suggested
            selectedSeason = focus?.season ?? info.seasons.first?.number
        }
        // "Continuar assistindo" pediu um episódio: toca uma vez, assim que a lista existe.
        if let resume, handledResume != resume.id {
            handledResume = resume.id
            if let episode = info.playlist.first(where: { $0.id == resume.episodeID }) {
                selectedSeason = episode.season
                play(episode, from: resume.startAt.map(Start.at) ?? .beginning)
            }
        }
    }

    private var posterURL: URL? { info?.details.coverURL ?? series.posterURL }
    private var backdropURL: URL? { info?.details.backdropURLs.first ?? series.backdropURL }

    private var imageKey: ImageKey { ImageKey(poster: posterURL, backdrop: backdropURL, loaded: info != nil) }
    private struct ImageKey: Hashable { let poster: URL?; let backdrop: URL?; let loaded: Bool }

    private func loadImages() async {
        if let url = posterURL, let image = await ImageCache.shared.image(for: url, maxPixel: 600) {
            guard !Task.isCancelled else { return }
            if poster == nil { withAnimation(.easeIn(duration: 0.2)) { poster = image } } else { poster = image }
        }
        guard !Task.isCancelled else { return }

        if let url = backdropURL,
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
}

// MARK: - Seletor de temporada

/// Fichas horizontais (rolam se houver muitas temporadas). A selecionada fica em tungstênio.
private struct SeasonPicker: View {
    let seasons: [SeriesSeason]
    let selected: Int
    let onSelect: (Int) -> Void

    var body: some View {
        ScrollView(.horizontal) {
            HStack(spacing: 8) {
                ForEach(seasons) { season in
                    let isSelected = season.number == selected
                    Button { onSelect(season.number) } label: {
                        Text(season.name)
                            .font(.system(size: 13, weight: isSelected ? .semibold : .medium))
                            .lineLimit(1)
                            .padding(.horizontal, 14)
                            .frame(height: 30)
                            .foregroundStyle(isSelected ? Theme.onTungsten : Theme.screen.opacity(0.85))
                            .background(isSelected ? Theme.tungsten : Theme.screen.opacity(0.05), in: Capsule())
                            .overlay {
                                Capsule().strokeBorder(Theme.screen.opacity(isSelected ? 0 : 0.18), lineWidth: 1)
                            }
                            .contentShape(Capsule())
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(isSelected ? .isSelected : [])
                }
            }
            .padding(.vertical, 2)
        }
        .scrollIndicators(.never)
    }
}

// MARK: - Linha do episódio

private struct EpisodeRow: View {
    let episode: Episode
    /// Capa da série, para episódio sem miniatura própria.
    let fallbackImage: NSImage?
    var progress: WatchProgress?

    @State private var image: NSImage?
    @State private var loaded = false
    @State private var hovering = false

    private static let thumbSize = CGSize(width: 192, height: 108)

    var body: some View {
        HStack(alignment: .top, spacing: 16) {
            thumbnail
            VStack(alignment: .leading, spacing: 5) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(episode.number > 0 ? "\(episode.number)" : "•")
                        .font(.system(size: 15, weight: .semibold, design: .serif))
                        .monospacedDigit()
                        .foregroundStyle(Theme.tungsten)
                    Text(episode.title)
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(Theme.screen)
                        .lineLimit(2)
                }
                Text(meta)
                    .font(Theme.meta)
                    .monospacedDigit()
                    .foregroundStyle(Theme.dim)
                if let plot = episode.plot {
                    Text(plot)
                        .font(.system(size: 12.5))
                        .lineSpacing(2)
                        .foregroundStyle(Theme.screen.opacity(0.75))
                        .lineLimit(2)
                        .padding(.top, 2)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.top, 4)
        }
        .padding(10)
        .background(Theme.screen.opacity(hovering ? 0.06 : 0), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .contentShape(Rectangle())
        .onHover { hovering = $0 }
        .animation(.easeOut(duration: 0.12), value: hovering)
        .help("Assistir \(episode.code)")
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .task(id: episode.imageURL) { await loadImage() }
    }

    private var meta: String {
        var parts = [episode.code]
        if let progress, progress.isResumable { parts.append("parou em \(PlayerView.format(progress.position))") }
        if let seconds = episode.durationSeconds { parts.append(MovieDetailView.formatDuration(seconds)) }
        if let rating = episode.rating { parts.append("★ " + rating.formatted(.number.precision(.fractionLength(1)))) }
        return parts.joined(separator: " · ")
    }

    private var thumbnail: some View {
        ZStack {
            Theme.velvetRaised
            if let shown = image ?? (loaded ? fallbackImage : nil) {
                Image(nsImage: shown)
                    .resizable()
                    .scaledToFill()
                    .opacity(image == nil ? 0.35 : 1) // capa da série no lugar: apagada
                    .transition(.opacity)
            }
            // Play só no hover (sem sombra nem blur: é uma linha da lista).
            Image(systemName: "play.fill")
                .font(.system(size: 18))
                .foregroundStyle(.white)
                .frame(width: 40, height: 40)
                .background(.black.opacity(0.55), in: Circle())
                .opacity(hovering ? 1 : 0)
        }
        .overlay(alignment: .topLeading) { if progress?.watched == true { WatchedBadge() } }
        .overlay(alignment: .bottom) {
            if let progress, progress.isResumable { ProgressStrip(fraction: progress.fraction) }
        }
        .frame(width: Self.thumbSize.width, height: Self.thumbSize.height)
        .clipShape(RoundedRectangle(cornerRadius: Theme.posterRadius))
        .overlay {
            RoundedRectangle(cornerRadius: Theme.posterRadius)
                .strokeBorder(hovering ? Theme.tungsten.opacity(0.5) : Theme.screen.opacity(0.07), lineWidth: 1)
        }
    }

    private func loadImage() async {
        guard let url = episode.imageURL else { loaded = true; return }
        let result = await ImageCache.shared.image(for: url, maxPixel: 400)
        guard !Task.isCancelled else { return }
        loaded = true
        withAnimation(.easeIn(duration: 0.15)) { image = result }
    }
}
