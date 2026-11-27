# IPTVMac

App pessoal de IPTV para macOS. **Escopo do MVP: só filmes (VOD) via Xtream Codes.**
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
| Credenciais | Keychain (`KeychainStore`) | Nunca em UserDefaults/arquivo/log |
| Imagens | `ImageCache` (actor + NSCache + URLCache, downsample via ImageIO) | Grade fluida |
| Player | AVKit `AVPlayerView` via NSViewRepresentable (MP4/MOV/HLS); nunca o `VideoPlayer` do SwiftUI (crasha em build SwiftPM) + botão "Abrir no IINA" para MKV/AVI | MVP hoje; ver Fase 2 |
| Testes | XCTest em `Tests/` | **Precisa do Xcode instalado** para rodar `swift test` |

**Sem dependências externas no MVP.**

## Estrutura

```
Sources/IPTVMac/
  App/        IPTVMacApp (entry point), RootView
  Models/     Credentials, VODCategory, Movie (decoder tolerante a tipos inconsistentes)
  Services/   XtreamClient, SessionStore (@MainActor @Observable), KeychainStore, ImageCache,
              MovieCatalog (filtro/ordem/busca), CatalogCache (JSON em disco)
  Views/      LoginView, ServerLinkParser, MoviesView (+PosterCell), PlayerView, AVPlayerViewFactory
scripts/bundle.sh   gera build/IPTVMac.app assinado ad-hoc
```

## Comandos

```bash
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
- Embutir libmpv (via `brew install mpv` + module map / ou build próprio) ou VLCKit, para tocar MKV/HEVC/AC3 dentro do app
- Tela de detalhes (`get_vod_info`): sinopse, backdrop, duração

**Fase 3: uso diário**
- Continuar assistindo (salvar posição), favoritos, histórico
- Atalhos de teclado, PiP, tela cheia
