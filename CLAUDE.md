# IPTVMac

App pessoal de IPTV para macOS. **Escopo: filmes e séries (VOD) via Xtream Codes**, com detalhes, player mpv embutido, continuar assistindo e configurações.
Requisito principal: rodar liso, sem travar, mesmo com listas de dezenas de milhares de filmes.

Projeto pessoal.

## Stack

| Camada | Escolha | Por quê |
|---|---|---|
| Linguagem | Swift 6 (strict concurrency) | Nativo, seguro com async/await |
| UI | SwiftUI, macOS 14+ | `@Observable`, `NavigationSplitView`, `ContentUnavailableView` |
| Build | Swift Package Manager (`Package.swift`) | Compila só com Command Line Tools; Xcode opcional |
| Rede | `URLSession` + `async/await` | Sem dependência externa |
| Fonte de dados | API Xtream Codes (`player_api.php`) | Padrão dos provedores IPTV |
| Credenciais | Keychain (`ListsRepository`: N listas num item só) | Nunca em UserDefaults/arquivo/log |
| Imagens | `ImageCache` (actor + NSCache + URLCache, downsample via ImageIO) | Grade fluida |
| Player | libmpv (motor do IINA) via render API OpenGL num `CAOpenGLLayer` (target ObjC `MpvRender`), hwdec VideoToolbox, controles próprios em SwiftUI, toca dentro da janela principal (Voltar/Esc) + botão "Abrir no IINA" | Toca mp4/mkv/avi/HEVC; AVPlayer travava nos HTTP do provedor |
| Testes | XCTest em `Tests/` | **Precisa do Xcode instalado** para rodar `swift test` |

**Única dependência externa: libmpv do Homebrew.** A máquina precisa de `brew install mpv` (a dylib não é empacotada no .app; `scripts/bundle.sh` checa). Prefixo do Homebrew: `HOMEBREW_PREFIX`, senão `brew --prefix` (bundle.sh) / primeiro de `/opt/homebrew` e `/usr/local` com a mpv (Package.swift). Assinatura: `CODESIGN_IDENTITY` opcional.

## Estrutura

```
Sources/IPTVMac/
  App/        IPTVMacApp (entry point), RootView
  Models/     Credentials, VODCategory, Movie (decoder tolerante a tipos inconsistentes)
  Services/   XtreamClient, SessionStore (@MainActor @Observable: listas, lista em uso, failover),
              SavedLists (ListsSnapshot, ListsRepository/Keychain, Failover), AlternativeFinder
              ("Tentar em outra lista", TitleMatcher), ImageCache, MovieCatalog (filtro/ordem/busca),
              CatalogCache (JSON em disco)
  Player/     MpvCore (mpv_handle + thread de eventos), PlayerModel (@MainActor @Observable),
              MpvVideoView (NSView com a camada GL)
  Views/      LoginView, ServerLinkParser, ListsViews (seletor, aviso de failover, aba Listas),
              MoviesView (+PosterCell), MovieDetailView (get_vod_info),
              PlayerView (player por cima da janela principal + controles), Theme, CinemaComponents, IINALauncher
Sources/CMpv/       system library (module map dos headers da mpv)
Sources/MpvRender/  MPVVideoLayer (ObjC): CAOpenGLLayer + mpv_render_context
scripts/bundle.sh   gera build/IPTVMac.app assinado ad-hoc (com Resources/AppIcon.icns)
scripts/make-icon.swift  desenha o ícone em código e gera Resources/AppIcon.icns
windows/  app de Windows: interface de notebook estilo streaming em windows/ui/ (destaque + fileiras, Categoria em lista suspensa; React, reusa api/data/player do tv/) + Electron 45 + mpv/uosc em janela própria; ver windows/README.md
```

## Comandos

```bash
brew install mpv            # pré-requisito do player
swift build                 # compila (debug)
./scripts/bundle.sh         # gera build/IPTVMac.app (release)
open build/IPTVMac.app      # abre o app
swift test                  # testes (requer Xcode)
```

Prefira rodar pelo `.app` (o `swift run` abre a janela sem foco/ícone corretos).

## API Xtream (referência)

- Login/infos: `GET {server}/player_api.php?username=U&password=P` → `user_info.auth == 1`
- Categorias: `...&action=get_vod_categories`
- Filmes: `...&action=get_vod_streams[&category_id=X]`
- Detalhes: `...&action=get_vod_info&vod_id=ID` (sinopse, elenco, duração, backdrop)
- Stream: `{server}/movie/{U}/{P}/{stream_id}.{container_extension}`

Servidores retornam tipos inconsistentes (`"42"` vs `42`, `null`, `""`). Todo decoder novo deve ser tolerante.

## Regras de desempenho ("não travar")

- Nada de rede, JSON ou imagem na main thread. Só estado de UI é `@MainActor`.
- Grade sempre `LazyVGrid`, nunca `VStack`/`Grid` não-lazy.
- Capas sempre via `ImageCache` (downsample ~400px). Nunca `AsyncImage` em grade grande.
- Busca: debounce de ~250ms e filtro fora da main thread quando a lista passar de ~5k itens.
- Lista completa de filmes: cachear em disco (JSON em Application Support) e mostrar o cache na hora, atualizando em background.
- Medir com Instruments (Time Profiler / SwiftUI) antes de otimizar no chute.

## Segurança

- Credenciais só no Keychain. A URL de stream contém a senha: **nunca logar URLs**.
- `NSAllowsArbitraryLoads` está ligado no Info.plist porque muitos servidores IPTV são HTTP puro.

Decisões e padrões detalhados: `docs/DECISOES.md`.

## Roteiro

**Fase 1: MVP (hoje)**: esqueleto pronto
- [x] Login Xtream + Keychain
- [x] Categorias na sidebar, grade de capas, busca
- [x] Player nativo (MP4/HLS) + abrir no IINA
- [x] Testar com a lista real e ajustar decoder (21k filmes)
- [x] Cache em disco da lista de filmes (`CatalogCache`)
- [x] Debounce na busca + filtro fora da main thread (`MovieCatalog`)
- [x] Login refinado (link M3U, erros claros) e crash do player corrigido

**Fase 2: player universal**
- [x] libmpv embutida (via `brew install mpv` + module map), toca MKV/HEVC/AC3 dentro do app
- Empacotar as dylibs da mpv no .app (hoje depende do Homebrew)
- [x] Tela de detalhes (`get_vod_info`): sinopse, backdrop, duração

**Fase 3: uso diário**
- [x] Continuar assistindo (salvar posição), favoritos, histórico
- [x] Várias listas, failover automático e "Tentar em outra lista"
- Atalhos de teclado, PiP, tela cheia

**Fase 4: TV e Windows (pedidos de 2026-11-30)**
- "Enviar lista pelo celular": a TV/notebook mostra um código e a lista chega por uma página na internet (sem digitar no controle, sem depender do Mac na mesma rede)
- Failover automático na TV e no Windows (hoje só troca manual em "Minhas listas"; o Mac já tem)
