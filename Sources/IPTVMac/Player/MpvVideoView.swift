import AppKit
import MpvRender
import SwiftUI

/// NSView com a camada OpenGL da mpv como backing layer.
final class MpvVideoNSView: NSView {
    let videoLayer = MPVVideoLayer()
    var onWindowChange: ((NSWindow?) -> Void)?

    override init(frame: NSRect) {
        super.init(frame: frame)
        wantsLayer = true
        layerContentsRedrawPolicy = .duringViewResize
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) não usado") }

    override func makeBackingLayer() -> CALayer { videoLayer }

    override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        updateScale()
        onWindowChange?(window)
    }

    override func viewDidChangeBackingProperties() {
        super.viewDidChangeBackingProperties()
        updateScale()
    }

    private func updateScale() {
        // Renderiza em resolução nativa (Retina).
        videoLayer.contentsScale = window?.backingScaleFactor ?? NSScreen.main?.backingScaleFactor ?? 2
        videoLayer.setNeedsDisplay()
    }
}

struct MpvVideoView: NSViewRepresentable {
    let model: PlayerModel
    var onWindowChange: (NSWindow?) -> Void

    func makeNSView(context: Context) -> MpvVideoNSView {
        let view = MpvVideoNSView(frame: .zero)
        view.onWindowChange = onWindowChange
        model.attach(view.videoLayer)
        return view
    }

    func updateNSView(_ nsView: MpvVideoNSView, context: Context) {
        nsView.onWindowChange = onWindowChange
    }

    static func dismantleNSView(_ nsView: MpvVideoNSView, coordinator: ()) {
        nsView.onWindowChange = nil
        // Sem travar a main: o render context é liberado na fila de render da camada.
        nsView.videoLayer.shutdownAsync(completion: nil)
    }
}
