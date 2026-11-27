// swift-tools-version: 6.0
import Foundation
import PackageDescription

// O player usa a libmpv instalada na máquina: `brew install mpv` (a dylib não vai dentro do .app).
// Sem `pkgConfig: "mpv"` de propósito: o mpv.pc do Homebrew tem `Requires.private` com pacotes
// keg-only (libarchive) que o pkg-config não acha, e o SwiftPM emite um aviso a cada build.
// Os caminhos vêm direto do prefixo do Homebrew. O manifesto não pode rodar `brew --prefix`, então:
// HOMEBREW_PREFIX do ambiente (o `brew shellenv` exporta; o scripts/bundle.sh também), senão o
// primeiro prefixo padrão que tem a mpv: /opt/homebrew (Apple Silicon) ou /usr/local (Intel).
// O install name da dylib já é absoluto (<prefixo>/opt/mpv/lib/libmpv.2.dylib): não precisa de rpath.
let homebrew: String = {
    if let env = Context.environment["HOMEBREW_PREFIX"], !env.isEmpty { return env }
    let candidates = ["/opt/homebrew", "/usr/local"]
    return candidates.first { FileManager.default.fileExists(atPath: "\($0)/include/mpv/client.h") } ?? "/opt/homebrew"
}()

let package = Package(
    name: "IPTVMac",
    platforms: [.macOS(.v14)],
    targets: [
        .systemLibrary(
            name: "CMpv",
            path: "Sources/CMpv"
        ),
        // Camada OpenGL da mpv em Objective-C (CAOpenGLLayer/OpenGL são deprecated e o Swift
        // não deixa silenciar o aviso; aqui ele fica desligado só neste target).
        .target(
            name: "MpvRender",
            dependencies: ["CMpv"],
            path: "Sources/MpvRender",
            cSettings: [
                .define("GL_SILENCE_DEPRECATION"),
                .unsafeFlags(["-I\(homebrew)/include", "-Wno-deprecated-declarations"]),
            ],
            linkerSettings: [
                .linkedFramework("OpenGL"),
                .linkedFramework("QuartzCore"),
            ]
        ),
        .executableTarget(
            name: "IPTVMac",
            dependencies: ["CMpv", "MpvRender"],
            path: "Sources/IPTVMac",
            // GL_SILENCE_DEPRECATION também no importador do Clang: o header de MPVVideoLayer
            // herda de CAOpenGLLayer e o Swift avisaria em cada arquivo que o importa.
            swiftSettings: [.unsafeFlags(["-Xcc", "-I\(homebrew)/include", "-Xcc", "-DGL_SILENCE_DEPRECATION"])],
            linkerSettings: [.unsafeFlags(["-L\(homebrew)/lib"])]
        ),
        .testTarget(
            name: "IPTVMacTests",
            dependencies: ["IPTVMac"],
            path: "Tests/IPTVMacTests",
            // swiftSettings/linkerSettings não são herdados: o teste importa IPTVMac → CMpv.
            swiftSettings: [.unsafeFlags(["-Xcc", "-I\(homebrew)/include", "-Xcc", "-DGL_SILENCE_DEPRECATION"])],
            linkerSettings: [.unsafeFlags(["-L\(homebrew)/lib"])]
        ),
    ]
)
