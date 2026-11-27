import AppKit
import AVFoundation
import SwiftUI

// NÃO importar AVKit aqui (ver AVPlayerViewFactory.swift): AVKit + SwiftUI no mesmo
// arquivo puxa o overlay `_AVKit_SwiftUI`, que crasha em builds SwiftPM.

/// Player nativo via `AVPlayerView` (AppKit). AVFoundation toca MP4/MOV/HLS;
/// MKV/AVI vão para o IINA (fase 2: libmpv ou VLCKit embutido).
struct PlayerView: View {
    let movie: Movie
    let url: URL
    @Environment(\.dismiss) private var dismiss
    @State private var model = PlayerModel()
    @State private var iinaError: String?

    private var nativelySupported: Bool {
        ["mp4", "m4v", "mov", "m3u8"].contains((movie.containerExtension ?? "mp4").lowercased())
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text(movie.name).font(.headline).lineLimit(1)
                Spacer()
                Button("Abrir no IINA") { openInIINA() }
                Button("Fechar") { dismiss() }.keyboardShortcut(.cancelAction)
            }
            .padding(10)

            content
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(.black)
        }
        .frame(minWidth: 960, minHeight: 600)
        .onAppear { if nativelySupported { model.start(url: url) } }
        .onDisappear { model.stop() }
        .alert(
            "Não foi possível abrir no IINA",
            isPresented: Binding(get: { iinaError != nil }, set: { if !$0 { iinaError = nil } }),
            presenting: iinaError
        ) { _ in
            Button("OK", role: .cancel) {}
        } message: { Text($0) }
    }

    @ViewBuilder
    private var content: some View {
        if !nativelySupported {
            ContentUnavailableView {
                Label("Formato .\(movie.containerExtension ?? "?") não suportado pelo player nativo",
                      systemImage: "play.slash")
            } description: {
                Text("Use o IINA para assistir este filme.")
            } actions: {
                Button("Abrir no IINA") { openInIINA() }
            }
        } else {
            switch model.state {
            case .failed(let message):
                ContentUnavailableView {
                    Label("Não foi possível reproduzir", systemImage: "exclamationmark.triangle")
                } description: {
                    Text(message)
                } actions: {
                    Button("Abrir no IINA") { openInIINA() }
                }
            case .idle, .loading, .ready:
                ZStack {
                    if let player = model.player {
                        AVPlayerViewRepresentable(player: player)
                    }
                    if model.state != .ready {
                        ProgressView().controlSize(.large).tint(.white)
                    }
                }
            }
        }
    }

    private func openInIINA() {
        guard let iina = NSWorkspace.shared.urlForApplication(withBundleIdentifier: "com.colliderli.iina") else {
            iinaError = "O IINA não está instalado. Instale com `brew install --cask iina` ou em iina.io."
            return
        }
        model.pause()
        NSWorkspace.shared.open([url], withApplicationAt: iina, configuration: NSWorkspace.OpenConfiguration()) { _, error in
            guard error != nil else { return }
            // Não repassa error.localizedDescription: pode conter a URL (com a senha).
            Task { @MainActor in iinaError = "O IINA não conseguiu abrir o filme." }
        }
    }
}

// MARK: - Model

@MainActor
@Observable
final class PlayerModel {
    enum State: Equatable {
        case idle, loading, ready
        case failed(String)
    }

    private(set) var state: State = .idle
    private(set) var player: AVPlayer?
    @ObservationIgnored private var observeTasks: [Task<Void, Never>] = []

    func start(url: URL) {
        guard player == nil else { return }
        let item = AVPlayerItem(url: url)
        let player = AVPlayer(playerItem: item)
        self.player = player
        state = .loading

        observeTasks = [
            Task { [weak self] in
                for await status in item.publisher(for: \.status).values {
                    guard let self, !Task.isCancelled else { return }
                    switch status {
                    case .readyToPlay:
                        if self.state == .loading { self.state = .ready }
                    case .failed:
                        self.fail(item.error, url: url)
                        return
                    default:
                        break
                    }
                }
            },
            Task { [weak self] in
                // Falha no meio da reprodução (ex.: conexão caiu).
                let name = AVPlayerItem.failedToPlayToEndTimeNotification
                for await note in NotificationCenter.default.notifications(named: name, object: item) {
                    guard let self, !Task.isCancelled else { return }
                    let error = note.userInfo?[AVPlayerItemFailedToPlayToEndTimeErrorKey] as? NSError
                    self.fail(error ?? item.error, url: url)
                    return
                }
            },
        ]
        player.play()
    }

    func pause() { player?.pause() }

    func stop() {
        observeTasks.forEach { $0.cancel() }
        observeTasks = []
        player?.pause()
        player?.replaceCurrentItem(with: nil)
        player = nil
        state = .idle
    }

    private func fail(_ error: Error?, url: URL) {
        player?.pause()
        state = .failed(Self.safeMessage(for: error, url: url))
    }

    /// Mensagem fixa por código de erro. Nunca usa o texto do sistema, que pode conter a URL
    /// do stream (com usuário e senha no path).
    private static func safeMessage(for error: Error?, url _: URL) -> String {
        guard let error else { return "O servidor não respondeu ou o formato não é suportado." }
        let ns = error as NSError
        if ns.domain == NSURLErrorDomain {
            switch ns.code {
            case NSURLErrorNotConnectedToInternet, NSURLErrorNetworkConnectionLost:
                return "Sem conexão com a internet."
            case NSURLErrorTimedOut:
                return "O servidor demorou demais para responder."
            case NSURLErrorCannotFindHost, NSURLErrorCannotConnectToHost, NSURLErrorDNSLookupFailed:
                return "Não foi possível conectar ao servidor."
            case NSURLErrorFileDoesNotExist, NSURLErrorResourceUnavailable:
                return "O filme não está disponível no servidor."
            case NSURLErrorUserAuthenticationRequired, NSURLErrorNoPermissionsToReadFile:
                return "O servidor recusou o acesso a este filme."
            default: break
            }
        }
        if ns.domain == AVFoundationErrorDomain {
            switch ns.code {
            case AVError.Code.fileFormatNotRecognized.rawValue, AVError.Code.decoderNotFound.rawValue,
                 AVError.Code.formatUnsupported.rawValue:
                return "Formato não suportado pelo player nativo. Use \"Abrir no IINA\"."
            case AVError.Code.contentIsUnavailable.rawValue, AVError.Code.noLongerPlayable.rawValue:
                return "O filme não está disponível no servidor."
            default: break
            }
        }
        return "Falha ao carregar o filme (\(ns.domain) \(ns.code))."
    }
}

// MARK: - AppKit bridge

private struct AVPlayerViewRepresentable: NSViewRepresentable {
    let player: AVPlayer

    func makeNSView(context: Context) -> NSView { AVPlayerViewFactory.make(player: player) }
    func updateNSView(_ nsView: NSView, context: Context) { AVPlayerViewFactory.update(nsView, player: player) }
    static func dismantleNSView(_ nsView: NSView, coordinator: ()) { AVPlayerViewFactory.detach(nsView) }
}
