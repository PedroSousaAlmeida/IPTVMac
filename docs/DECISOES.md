# IPTVMac: padrões e decisões

Registro vivo. Cada decisão tem data, o que foi decidido e o porquê.

## Padrões (valem para todo código novo)

- **Swift 6 strict concurrency.** Só estado de UI é `@MainActor`. Rede, JSON, filtro e imagem rodam fora da main thread.
- **Decoder tolerante sempre.** Servidores Xtream mandam `"42"` ou `42`, `null`, `""`. Use `decodeFlexibleInt` / `decodeFlexibleString`; campo opcional nunca derruba o item inteiro.
- **Grade grande = `LazyVGrid` + `ImageCache`.** Nunca `AsyncImage`, `VStack` ou `Grid` não-lazy.
- **Segurança.** Credenciais só no Keychain. A URL de stream contém a senha: nunca logar, nunca mostrar na UI, nunca usar no nome de arquivo de cache.
- **Dependência externa só a libmpv** (Homebrew, `brew install mpv`). Qualquer outra precisa de decisão registrada.
- **Rede com credencial = sessão efêmera.** Chamadas à `player_api.php` (usuário e senha na query) usam `URLSessionConfiguration.ephemeral` sem URLCache nem cookies: nada da URL vai parar em disco.
- **Mensagem de erro é fixa, por código.** Nunca mostrar `localizedDescription` cru de erro de rede/AVFoundation: pode conter a URL com a senha.
- **Montar URL de stream com `appending(component:)`**, nunca `appending(path:)`: senha com `/` quebraria o path. Extensão do arquivo só alfanumérica.
- **Número vindo do servidor é suspeito.** `Int(exactly:)` em vez de `Int(d)`; datas validadas (finitas, faixa sensata) antes de virar `Date`.
- **Efeito caro só uma vez na tela.** Blur só pré-renderizado ou num fundo único (nunca por célula da grade); sombra só no item com hover; skeleton anima o conjunto, não cada célula, e respeita "reduzir movimento".
- **Player = libmpv.** Nada de AVKit/`VideoPlayer`. mpv sempre com `config=no`, `terminal=no`, `msg-level=all=no` e sem `mpv_request_log_messages` (o log cita a URL com a senha). `mpv_render_context_free` sempre antes de `mpv_terminate_destroy`.

## Decisões

### 2026-11-27: player usa `AVPlayerView` (AppKit), não `VideoPlayer` (SwiftUI)
- **Problema:** abrir um filme derrubava o app (SIGABRT em `_AVKit_SwiftUI`, `getSuperclassMetadata`).
- **Causa:** o overlay SwiftUI do AVKit falha ao inicializar metadata em executável compilado por SwiftPM.
- **Decisão:** embrulhar `AVPlayerView` num `NSViewRepresentable`. Erro de reprodução vira tela com botão "Abrir no IINA".

### 2026-11-27: lista completa baixada uma vez, filtro de categoria local
- **Dados reais:** 21.167 filmes, 27 categorias, 21.150 em `.mp4` (só 17 mkv/avi).
- **Decisão:** um único `get_vod_streams`, filtro por categoria em memória. Cache JSON em `Application Support/IPTVMac/`, mostrado na hora e atualizado em background.
- **Por quê:** trocar de categoria fica instantâneo e o app abre sem esperar a rede.

### 2026-11-27: busca com debounce de 250ms e filtro fora da main thread
- Nome pré-normalizado (sem acento e sem diferença de maiúsculas) para a busca não refazer trabalho a cada tecla.

### 2026-11-27: login aceita o link M3U inteiro
- O usuário cola `get.php?username=…&password=…` e o app extrai servidor, usuário e senha. Campos manuais ficam como alternativa.
- Conta com `user_info.status != Active` mostra erro claro em vez de falhar depois.

### 2026-11-27: persistência em JSON, sem banco por enquanto
- **Decisão:** catálogo do provedor fica em arquivo JSON (Application Support). Nada de MongoDB (servidor externo, exagero para app desktop pessoal).
- **Por quê:** o catálogo é lido e trocado inteiro (~7 MB, 21k itens); JSON é mais simples e rápido para isso.
- **Futuro (Fase 3):** dados do usuário (continuar assistindo, favoritos, histórico) vão para SQLite via `import SQLite3` (nativo, sem dependência). SwiftData só para coisa pequena, nunca para o catálogo. FTS5 do SQLite só se a busca ficar lenta.

### 2026-11-27: player nativo basta para o MVP
- Com 99,9% da lista em mp4, o AVPlayer cobre quase tudo. libmpv/VLCKit (Fase 2) fica para os poucos mkv/avi; até lá, IINA.

### 2026-11-27: revisão cruzada com outro modelo antes de publicar
- Gemini (Antigravity) revisou o código feito pela equipe Claude e achou 11 problemas reais (senha no cache HTTP, corrida cache × rede, Enter na busca antes do debounce, overflow no decoder, etc.). Todos corrigidos.
- **Padrão:** antes de publicar/abrir PR, pedir revisão a um modelo diferente do que escreveu o código.

### 2026-11-27: repositório público no GitHub
- Sem credenciais, servidores reais ou referências pessoais/de trabalho no código e nos docs. Dados de teste reais ficam fora do repo.

### 2026-11-27: libmpv (motor do IINA) embutido como player, adiantando a Fase 2
- **Problema:** no AVPlayer os filmes HTTP do provedor ficavam com spinner/travando; no IINA rodavam lisos.
- **Decisão:** trocar o AVPlayer pela libmpv (render API OpenGL, hwdec VideoToolbox), com controles próprios em SwiftUI e janela própria para o player. Toca também mkv/avi.
- **Custo aceito:** primeira dependência externa. Por enquanto o app depende de `brew install mpv` na máquina (dylib não empacotada no .app).
- **Segurança:** sem log do mpv que possa conter a URL; o valor da janela do player guarda só id/nome/extensão do filme, nunca a URL.
- **Camada de vídeo em Objective-C** (`Sources/MpvRender`): `CAOpenGLLayer` e OpenGL são deprecated e o Swift avisa em cada uso sem jeito de silenciar; em ObjC o aviso fica desligado só nesse target.
- **Sem `pkgConfig: "mpv"` no Package.swift:** o mpv.pc do Homebrew exige pacotes keg-only (libarchive) e o SwiftPM avisava a cada build. Caminhos fixos de `/opt/homebrew` (Apple Silicon).
- **Threads:** eventos da mpv numa thread própria, entregues em ordem na main (`DispatchQueue.main`); render numa fila serial própria (como o IINA); comandos sempre `mpv_command_async`; o handle é destruído só pela thread de eventos, depois do `quit`.

### 2026-11-27: detalhes e player dentro da janela principal
- **Decisão:** clique no filme abre os detalhes (`get_vod_info`: sinopse, elenco, backdrop) na própria janela; Assistir toca por cima da janela principal, com Voltar/Esc. Sai a janela separada do player.
- **Por quê:** o usuário quer ver informações antes de tocar e não gostou de uma janela extra; é o padrão de apps de streaming no Mac.

### 2026-11-27: TV Samsung (Tizen) fica fora deste código
- Tizen só aceita app web (HTML/JS) ou .NET; não há Swift nem SwiftUI lá. Swift roda em Windows/Linux, mas SwiftUI/AppKit/Keychain são só Apple.
- Se um dia houver versão para a TV, será um projeto separado (app web Tizen) reaproveitando a lógica (API Xtream, cache, busca), não o código. Alternativas sem código: AirPlay 2 do Mac para a TV, ou um Fire TV/Google TV.

### 2026-11-27: arquitetura do render da mpv (revisão Gemini)
- Camada GL (`CAOpenGLLayer`) com contexto CGL fixo criado no init; `mpv_render_context` criado antes do `loadfile`; desenho (`[self display]`) numa fila serial própria com o contexto travado, como o IINA. Main thread livre durante o vídeo.
- Título do vídeo passado como opção de inicialização (nunca derivado da URL, que tem a senha).

### 2026-11-27: séries de TV entram no escopo
- Navegação de topo Filmes | Séries, com a mesma experiência (categorias, busca, cache em disco, detalhe na janela). Detalhe da série com temporadas e episódios via `get_series_info`; episódio toca no mesmo player.
- Stream de episódio: `{server}/series/{U}/{P}/{episode_id}.{ext}`, montado com `appending(component:)`.

### 2026-11-27: tela de Configurações (⌘,)
- Abas Conta (status, expiração, conexões, trocar de conta), Reprodução (idiomas de áudio/legenda, hwdec, abrir no IINA), Biblioteca (atualizar, limpar cache) e Sobre. Preferências em UserDefaults (nada sensível).
- Keychain é lido fora da main thread na abertura: o app nunca abre congelado esperando permissão do Keychain.

### 2026-11-27: assinatura local estável
- Build ad-hoc muda a assinatura a cada compilação e o macOS volta a pedir permissão do Keychain. Criamos um certificado autoassinado "IPTVMac Local Signing" (só nesta máquina, válido para assinatura de código) e o `scripts/bundle.sh` usa ele quando existe; sem ele, cai para ad-hoc. A chave privada fica só no Keychain do usuário, nunca no repositório.

### 2026-11-27: continuar assistindo e "já vi" em SQLite (Fase 3 adiantada)
- `WatchHistory` (actor, `import SQLite3`, sem dependência): um banco por conta em `Application Support/IPTVMac/history-<hash>.sqlite`, com chave `movie:<id>` / `episode:<id>`, posição, duração, visto e data.
- Visto automático a partir de 92% (créditos de fora); retomar só depois de 60s. Rever o começo nunca desmarca o "visto".
- O player recebe a posição inicial como opção `start` da mpv (junto com as opções das Configurações via `extraOptions`), nunca pela URL.

### 2026-11-27: primeira release (v0.1.0)
- Distribuída como `IPTVMac-<versão>-arm64.zip` (ditto, sem `__MACOSX`) anexado à release do GitHub. Não notarizada: as notas explicam `brew install mpv` e o "botão direito → Abrir".
- Antes de anexar: conferir o conteúdo do zip e rodar `strings` no executável procurando credenciais.
