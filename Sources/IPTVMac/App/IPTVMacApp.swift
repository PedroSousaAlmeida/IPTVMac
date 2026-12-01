import SwiftUI

@main
struct IPTVMacApp: App {
    @State private var session = SessionStore()

    var body: some Scene {
        WindowGroup("IPTVMac") {
            RootView()
                .environment(session)
                .frame(minWidth: 900, minHeight: 600)
        }
        // Detalhes e player abrem dentro desta janela (ver MoviesBrowser); não há janela de player.

        // Configurações nativas (⌘, e menu IPTVMac › Ajustes…).
        Settings {
            SettingsView()
                .environment(session)
        }
    }
}

struct RootView: View {
    @Environment(SessionStore.self) private var session

    var body: some View {
        ZStack {
            switch session.phase {
            case .loading:
                AccountLoadingView()
                    .transition(.opacity)
            case .loggedOut:
                LoginView()
                    .transition(.opacity)
            case .loggedIn:
                if let client = session.client {
                    MoviesView(client: client)
                        .transition(.opacity)
                }
            }

            // Nunca por cima de um vídeo: o failover também espera o player fechar.
            if session.phase == .loggedIn, !session.isPlaybackActive {
                if session.allListsDown {
                    ListsOutageView()
                        .transition(.opacity)
                        .zIndex(2)
                } else if let notice = session.failoverNotice, !notice.isHidden {
                    FailoverBanner(notice: notice)
                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottom)
                        .transition(.move(edge: .bottom).combined(with: .opacity))
                        .zIndex(2)
                }
            }
        }
        .animation(.easeInOut(duration: 0.25), value: session.phase)
        .animation(.easeOut(duration: 0.25), value: session.failoverNotice)
        .animation(.easeOut(duration: 0.25), value: session.allListsDown)
        // A janela já está na tela; o Keychain é lido fora da main thread.
        .task { session.restore() }
    }
}

/// Enquanto o Keychain é lido. Se demorar (o macOS pedindo permissão), explica o porquê.
private struct AccountLoadingView: View {
    @State private var slow = false

    var body: some View {
        ZStack {
            CurtainBackdrop()
            VStack(spacing: 18) {
                AppGlyph()
                Text("Abrindo a sala…")
                    .font(Theme.title)
                    .foregroundStyle(Theme.screen)
                ProgressView()
                    .controlSize(.small)
                    .tint(Theme.tungsten)
                if slow {
                    Label("O macOS pode estar pedindo permissão para o IPTVMac ler o login salvo no Keychain. "
                          + "Procure um diálogo do sistema e clique em Permitir.",
                          systemImage: "lock.shield")
                        .font(.callout)
                        .foregroundStyle(Theme.dim)
                        .multilineTextAlignment(.center)
                        .frame(maxWidth: 380)
                        .transition(.opacity)
                }
            }
            .padding(40)
            .accessibilityElement(children: .combine)
            .accessibilityLabel("Carregando conta")
        }
        .environment(\.colorScheme, .dark)
        .animation(.easeOut(duration: 0.3), value: slow)
        .task {
            try? await Task.sleep(for: .seconds(3))
            slow = true
        }
    }
}
