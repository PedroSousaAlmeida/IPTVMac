// IMPORTANTE: este arquivo importa AVKit mas NÃO importa SwiftUI.
// Quando AVKit e SwiftUI são importados no mesmo arquivo, o Swift puxa o overlay
// `_AVKit_SwiftUI`, que causa SIGABRT (swift_initClassMetadata) em executáveis
// compilados via SwiftPM/Command Line Tools. Mantendo os imports separados, o
// overlay nem é linkado.
import AppKit
import AVFoundation
import AVKit

@MainActor
enum AVPlayerViewFactory {
    static func make(player: AVPlayer) -> NSView {
        let view = AVPlayerView()
        view.player = player
        view.controlsStyle = .floating
        view.showsFullScreenToggleButton = true
        view.allowsPictureInPicturePlayback = true
        view.videoGravity = .resizeAspect
        return view
    }

    static func update(_ view: NSView, player: AVPlayer) {
        guard let view = view as? AVPlayerView, view.player !== player else { return }
        view.player = player
    }

    static func detach(_ view: NSView) {
        (view as? AVPlayerView)?.player = nil
    }
}
