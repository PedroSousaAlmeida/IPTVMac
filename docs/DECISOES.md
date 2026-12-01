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
- Um segundo modelo de IA, diferente do que escreveu o código, revisou e achou 11 problemas reais (senha no cache HTTP, corrida cache × rede, Enter na busca antes do debounce, overflow no decoder, etc.). Todos corrigidos.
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

### 2026-11-27: arquitetura do render da mpv (revisão cruzada)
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

### 2026-11-27: TV ao vivo entra no escopo
- Terceira seção (Filmes | Séries | TV ao vivo). Canais em lista (logo, número, nome, programa atual/próximo), não em grade de capas.
- Stream `{server}/live/{U}/{P}/{stream_id}.ts`, com `.m3u8` como alternativa automática se o `.ts` falhar.
- Guia (EPG) via `get_short_epg` só para canais visíveis, com concorrência limitada e cache curto; títulos em base64 decodificados com tolerância.
- Player em modo ao vivo: sem seek, troca rápida de canal (↑/↓, número digitado), favoritos e último canal. Ao vivo não entra no histórico de filmes/séries.

### 2026-11-27: favoritos e último canal no SQLite do histórico
- Favoritos de canais (e, no futuro, de filmes/séries: a tabela tem coluna de tipo) e o último canal assistido ficam no mesmo banco por conta do `WatchHistory`, seguindo a regra "dados do usuário em SQLite".
- Catálogo de canais próprio (`LiveCatalog`), não o de filmes: ordem pelo número do provedor, filtro de favoritos e listas por categoria pré-calculadas para o zapping custar quase nada na main thread. Digitar o número também busca o canal.
- Guia: no máximo 4 chamadas simultâneas, pedido mais recente primeiro, cancelado quando a linha sai da tela; cache de 5 min por canal (renovado se o último programa já acabou); 60 s de espera depois de falha; até 1.500 canais em memória. Base64 só é decodificado se o resultado for UTF-8 legível. Horários pelo timestamp; texto só como reserva (UTC).

### 2026-11-27: Favoritos e Assistidos recentemente em Filmes e Séries
- Mesma experiência da TV ao vivo: entradas no topo da sidebar com contagem. Favoritos na tabela `favorites` do SQLite com kind `movie`/`series`; Assistidos recentemente vem do histórico (inclui os já vistos), um item por série, mais recente primeiro.
- Favoritos: coração (não estrela: na capa a estrela já é a nota) nos detalhes, no menu de contexto e como selo discreto na capa. A lista segue busca e ordenação; a vitrine ganha a faixa "Seus favoritos" (até 20) abaixo de "Continuar assistindo", escondida se vazia. O `MediaCatalog` lê o Set de favoritos uma vez e as capas consultam a memória, nunca o banco.
- Assistidos recentemente: `WatchHistory.recent(kind:limit:)` (no máximo 200, por `updated_at`; série agrupada com `ROW_NUMBER() OVER (PARTITION BY series_id)`). Segue a ordem do histórico (o menu de ordenação fica desligado), com busca; itens fora do catálogo ficam de fora. Recarrega com o `WatchStore.reload()` ao voltar do player.
- "Remover do histórico" não apaga progresso nem "visto": grava em `recent_hidden (kind, id, hidden_at)` e o item volta se for tocado de novo depois. Apagar o progresso faria um clique errado perder os "vistos" de uma série inteira.

### 2026-11-27: histórico e favoritos separados por conta (como perfis)
- Decisão do usuário: cada conta (servidor + usuário) tem seu próprio histórico, favoritos e "continuar assistindo". Trocar de conta troca as listas; nada é apagado, voltar para a conta traz tudo de volta.

### 2026-11-27: troca de canal segura na mesma mpv (revisão cruzada)
- Cada `load` ganha uma geração (via `playlist_entry_id` da mpv); eventos de cargas antigas (início, falha, fim do arquivo anterior) são descartados. Trocar de canal zera a pausa.
- Comandos que mexem no handle da mpv (título → start → loadfile) passam por uma fila serial do `MpvCore`, na ordem, sem bloquear a main thread.
- Ao vivo: fim de stream mostra "Reconectar"; falha ao iniciar o player não deixa spinner infinito.

### 2026-11-27: app para TV Samsung (Tizen) na pasta `tv/` deste repositório
- **Por quê:** a TV de destino (Samsung 2020, Tizen 5.5) fica em outro endereço e precisa funcionar sozinha, pelo controle remoto. Tizen só roda app web, então é um app novo, mas no mesmo repositório (decisão: um repo só) e com as mesmas regras de API/decoder/segurança deste documento.
- **Stack** (seguindo os padrões aprovados do vault para web, mesmo sendo projeto pessoal): React + Vite + TypeScript `strict` sem `any`, Node 22, ESLint + Prettier, Vitest, arquivos em kebab-case. Build com alvo do Chromium do Tizen 5.5 (`chrome69`). Navegação espacial pelo controle (setas/OK/Voltar/números/coloridas) e listas virtualizadas.
- **Player:** `webapis.avplay` (player nativo da Samsung: mp4, mkv, ts, HLS com hardware). No navegador de desenvolvimento, `<video>` só como substituto para mp4.
- **Desenvolvimento:** roda no navegador do Mac via Vite; um proxy só de desenvolvimento contorna o CORS dos servidores Xtream (na TV o `config.xml` libera o acesso). Teste final no emulador do Tizen Studio e depois na TV, instalando pelo Modo Desenvolvedor.
- **Conta:** tela de login + preenchimento opcional no build via `tv/.env.local` (fora do git). O `.wgt` com conta embutida nunca vai para release pública.
- **Dados do usuário na TV:** histórico, favoritos e "continuar assistindo" no armazenamento local da TV (IndexedDB), por conta.

### 2026-11-27: Tizen Studio no Mac (Apple Silicon)
- Tizen Studio 6.1 (CLI) em `~/tizen-studio`, com TV Web app development 10.0, TV Extension Tools, Certificate Manager e Samsung Certificate Extension. As ferramentas são x86_64 e rodam pelo Rosetta 2.
- Sem emulador: o emulador de TV do Tizen não roda em Apple Silicon. Desenvolvimento e testes no navegador do Mac (Vite + servidor Xtream falso); teste final na TV real.
- O certificado Samsung (autor + distribuidor) precisa de login na conta Samsung e do DUID da TV: é feito com a TV conectada pelo `sdb`, no local da TV.

### 2026-11-27: app da TV se atualiza sozinho pelo GitHub Pages (casca + manifest assinado)
- **Problema:** atualizar o app da TV exigia o Mac na mesma rede e um `tizen install`. A TV fica em outra casa, sem loja e sem TizenBrew.
- **Decisão:** o `.wgt` vira uma casca estável (`tv/shell/`: carregador + versão de fábrica em `app/`). Ela baixa do GitHub Pages deste repositório (sem repositório novo) um manifest com versão, casca mínima e SHA-256 de cada arquivo, assinado com ECDSA P-256. A chave pública vai embutida na casca; a privada fica fora do git (cofre + segredo `TV_UPDATE_SIGNING_KEY` do Actions). Workflow `.github/workflows/tv-pages.yml` em push na `main` que mexa em `tv/` ou tag `tv-v*`.
- **Por quê assim:** manifest e assinatura num envelope só (payload em base64, assinatura sobre os bytes exatos): sem JSON canônico e sem par manifest/assinatura de deploys diferentes no CDN. A versão nova roda na próxima abertura (não na hora): a rede nunca segura a abertura e o app não troca de código com o usuário no meio de algo.
- **Rollback:** versão nova que não chama `iptvShell.ready()` em 20 s, dá erro de script ou passa 2 aberturas sem "pronto" vira ruim (nunca mais roda nem é baixada) e a casca volta para a última boa ou para a de fábrica. A última boa que falha ganha mais uma chance antes de virar ruim. Os arquivos guardados têm o hash conferido a cada abertura.
- **Cripto:** WebCrypto quando existe; senão SHA-256 e verificação P-256 puras em TypeScript (o Tizen roda de `file://` e `crypto.subtle` pode faltar), testadas contra NIST e `node:crypto`. Escolhida implementação própria (só verificação, ~150 linhas, sem segredo envolvido) em vez de dependência nova, porque libs atuais usam APIs mais novas que o Chromium 69.
- **Custo aceito (CSP):** `blob:` em `script-src`/`style-src`. Quem tiver a chave privada roda código em todas as TVs, com acesso à conta Xtream guardada. `connect-src *` já cobria o Pages.
- **Divergência do padrão do vault (Pipeline Padrão):** aqui é um workflow só, com deploy automático na `main`, sem `dev`/`qas`, release-rc nem `deploy.yml` manual. Projeto pessoal, um único "ambiente" (as TVs do dono), e a própria TV faz o gate (assinatura + rollback). Seguidos do padrão: actions fixadas por SHA, `permissions` mínimas por job, `concurrency` sem cancelar, entrada do usuário via `env:`, resumo no `$GITHUB_STEP_SUMMARY`, lint/prettier/typecheck/testes antes do build.

### 2026-11-27: assinatura e instalação do .wgt sem certificado Samsung
- TVs com Tizen abaixo de 7 (o alvo é 5.5) aceitam no Modo Desenvolvedor um .wgt assinado com certificado de autor Tizen comum + distribuidor público do Tizen (o mesmo esquema de projetos abertos como o TizenBrew). Sem conta Samsung e sem DUID. Perfil local `IPTVTV` no Tizen Studio; senha no Keychain; `.p12` fora do git.
- Tizen 7 ou mais novo exigiria certificado Samsung com DUID.
- Instalação pelo Windows: kit `tv/install-windows/` (`instalar.bat` + `IPTV.wgt`). O script baixa o `sdb.exe` oficial de download.tizen.org (não versionamos binário de terceiros), conecta na TV, envia o pacote para `/home/owner/share/tmp/sdk_tools/` e roda `0 vd_appinstall`.
- Atualizações chegam pelo GitHub Pages (CORS liberado). Release do GitHub serve para distribuir o .wgt/kit, não para a atualização automática (o download de release não manda cabeçalho de CORS).

### 2026-11-27: várias listas (contas Xtream) no app da TV
- **Problema:** quem usa a TV tem listas de provedores diferentes; o app guardava uma conta só e "Sair da conta" obrigava a digitar tudo de novo.
- **Decisão:** N listas no `localStorage` do app (`iptv.accounts.v1`: nome dado pelo usuário, servidor, usuário, senha, datas), com o mesmo limite conhecido da conta única (isolado por app, não cifrado). O id de cada lista é o mesmo `hash(servidor + usuário)` que já separava cache, histórico e favoritos no IndexedDB.
- **Migração:** a conta única antiga (`iptv.credentials.v1`) vira a primeira lista, ativa; a chave antiga só sai depois que a nova foi gravada, e sai em qualquer gravação bem-sucedida das listas (nunca fica uma senha órfã se a primeira gravação falhar). Como o id é o mesmo hash, histórico e favoritos continuam. Adicionar uma lista com servidor + usuário já guardados atualiza a senha (e o nome, se veio) em vez de duplicar.
- **Abertura:** direto na última lista usada; sem nenhuma, login.
- **Conta do `tv/.env.local` (build pessoal):** entra como lista só na primeira abertura (nada gravado ainda). Fica guardada **sem a senha** (`fromBuild`); a senha vem do build a cada abertura. Removida pelo usuário, não volta; build sem essa conta, a entrada some. Login pela tela com ela a torna lista comum (aí a senha é gravada, como em qualquer lista).
- **Tela "Minhas listas":** nome e host (nunca a senha nem o endereço completo); OK troca, verde adiciona (o mesmo login com link M3U, mais o campo opcional "Nome da lista"), amarelo renomeia, vermelho remove. Atalho pela aba Conta (botão e tecla vermelha) e pela tecla vermelha na barra de abas; o nome da lista ativa aparece no topo e na aba Conta. O vermelho não vale dentro do conteúdo porque lá já é "Remover dos recentes".
- **Trocar:** sem rede; cancela as cargas da lista anterior (catálogos, guia, detalhes) e abre a nova com o cache dela. Renomear não recarrega nada.
- **Remover:** pergunta antes e depois pergunta se apaga também o histórico (foco em "Manter"; Voltar também mantém). O cache de catálogos da lista sempre é apagado (é o que pesa); o histórico mantido volta ao adicionar a mesma lista de novo. Remover a ativa passa para a usada mais recentemente; a última leva ao login.

### 2026-11-27: visual da TV estilo streaming (destaque + fileiras)
- Início de Filmes/Séries com destaque grande (fundo do título mais recente) e fileiras horizontais por seção (Continuar assistindo, Favoritos, Recentes, uma por categoria), virtualizadas. A grade completa só no "Ver todos" de uma categoria.
- Foco: capa cresce (transform) com brilho; o fundo do destaque troca com debounce, uma imagem por vez. Detalhes com fundo em tela cheia.
- Navegação: ↑/↓ entre fileiras, ←/→ dentro, CH+/− pula de 3 em 3, Voltar sobe de nível (fileiras → destaque → abas); cada fileira lembra a última capa.

### 2026-11-27: APK Android (TV box) a partir do mesmo app tv/
- Alvo: Android TV 10 (SDK 29), CPU 32 bits (armeabi-v7a), 2 GB, WebView 80, saída 1280×720 (Proeletronic PROSB3000, Allwinner H313).
- O app web `tv/` é empacotado com **Capacitor 7.6** (pacote `com.iptvmac.tv`): é a última linha que compila com o SDK 35 instalado e roda em WebView 60+ (o 8 pede compileSdk 36). Sem outro repositório: `tv/android/` é o projeto Gradle.
- **Player:** Media3/ExoPlayer 1.5.1 num plugin Kotlin próprio, com a `PlayerView` **atrás** do WebView transparente (mesmo modelo do AVPlay). Assim a tela do player, o zap de canais (↑/↓, CH+/CH−, números) e o histórico continuam no código web único, sem uma segunda UI nativa nem passar a lista de canais para o nativo. Eventos com número de sessão por abertura (evento atrasado de outra abertura é descartado). HEVC/H.264 pelo decodificador de hardware (conferido: `OMX.allwinner ... hevc`).
- **AC3/E-AC3/DTS/TrueHD:** o box não decodifica; extensão FFmpeg do Media3 compilada aqui (FFmpeg n6.0.1 LGPL, só decodificadores de áudio, só armeabi-v7a, AAR de 552 KB versionado com o script que o gera) em `EXTENSION_RENDERER_MODE_ON` (decodificador da plataforma primeiro). Licença e fontes em `tv/android/THIRD_PARTY.md`.
- **Rede:** CapacitorHttp explícito no `getJson` (o patch global do `fetch` fica desligado para a casca baixar do Pages com o fetch normal, binário e com SHA-256). Cleartext liberado e conteúdo misto permitido (capas HTTP numa página `https://localhost`). `loggingBehavior: 'none'` porque a ponte logaria a URL (com a senha) das chamadas de plugin.
- **Teclas:** Voltar, CH±, cores e mídia são capturados na activity e viram `keydown` com o `key` padrão do DOM; setas/OK/números seguem pelo WebView.
- **720p:** o WebView ignora o viewport de 1920; o `TvStage` escala o palco para a tela real (0,444 em 854×480 CSS), sem cortes.
- **Atualização:** a mesma casca assinada pelo GitHub Pages roda em `https://localhost` (WebCrypto, IndexedDB e `blob:` conferidos no box). O app subiu para **0.2.0** para que o APK ignore as 0.1.0 já publicadas (sem suporte a Android): a casca só roda versão baixada mais nova que a de fábrica. Alternativa descartada: subir `APP_MIN_SHELL`, que travaria a atualização das TVs Tizen com a casca atual.
- **Assinatura:** keystore local em `~/.iptvmac-tv/android-release.jks`, senha aleatória no Keychain do macOS, passada ao Gradle só por variável de ambiente. Nada disso no git.
- Toolchain local: OpenJDK 21 e Android SDK (platform 35, build-tools 35; NDK 26.3 e CMake 3.22 só para regerar o FFmpeg).
- **Verde/amarelo no box:** o sistema do PROSB3000 pega essas teclas (launcher e gerenciador de arquivos). No Android nada depende delas: toda ação tem caminho por setas + OK (botões que já existiam, ◀/▶ que abrem menus de opções com o `ChoiceMenu`), e o `KeyHints` esconde as dicas verde/amarela e mostra as `only: 'android'`. As teclas novas valem em todo lugar (não conflitam), mas só o Android as anuncia; o Tizen continua igual.

### 2026-11-29: várias listas (contas Xtream) no app do Mac, com failover
- **Problema:** o app guardava uma conta só; com provedor fora do ar não havia reserva, e trocar de conta exigia sair e digitar tudo de novo.
- **Guardar:** N listas num único item do Keychain (`xtream.lists.v1`, JSON com nome, servidor, usuário, senha, data e a lista preferida), via `ListsRepository` sobre um `SecretStorage` (Keychain no app, memória nos testes). A ordem do array é a prioridade. Gravação com `SecItemUpdate` (cai para `SecItemAdd`), nunca "apaga e cria": uma falha no meio não perde as listas. Gravações em fila, fora da main thread.
- **Id da lista = `CatalogCache.key`** (hash de servidor + usuário), o mesmo que já separava cache, histórico e favoritos: a migração não perde nada e servidor + usuário repetidos atualizam a senha (e o nome, se veio) em vez de duplicar.
- **Migração:** a conta única antiga (item `xtream`) vira a primeira lista e a preferida. O item antigo só sai depois que as listas foram gravadas (e sai em qualquer gravação bem-sucedida): nunca sobra senha órfã nem se perde a conta se o Keychain falhar. `KeychainStore` saiu do código.
- **Preferida × em uso:** a preferida é a escolha do usuário (persistida); a lista em uso pode ser outra enquanto o failover estiver valendo (só em memória). Assim o failover não reescreve o Keychain e "Voltar para X" sempre sabe quem é X.
- **Trocar de lista:** sem rede na hora: o `MoviesView` vê credenciais novas, cancela as cargas da biblioteca anterior e abre a nova com o cache dela. Seletor no topo da sidebar (nome + host, nunca senha), aba "Listas" nas Configurações (adicionar com o mesmo parser de link M3U do login, renomear, remover, arrastar para reordenar) e a aba Conta mostra a lista ativa. O botão "Sair" da toolbar saiu: remover a última lista é que leva ao login.
- **Remover:** um diálogo confirma e pergunta se apaga também histórico/favoritos e cache daquela lista (padrão: manter; mantido, volta ao adicionar a mesma lista). Remover a lista em uso abre a preferida que sobrou.
- **Failover:** na abertura a preferida abre na hora (cache) e é testada em background; depois, qualquer catálogo que falhe ao atualizar dispara a mesma consulta leve (`player_api.php` sem action, sessão efêmera, 8 s), no máximo uma vez a cada 20 s. Erro de rede, timeout, 5xx, login recusado, conta expirada/inativa → testa as outras na ordem de prioridade, até 3 em paralelo, e ativa a primeira **na ordem** (não a mais rápida) com conta válida. Sem internet não troca (nenhuma responderia): fica na atual com o cache.
- **Por quê consultar a conta antes de trocar:** um catálogo pode falhar por uma action com problema no servidor; a consulta leve confirma que a lista caiu de verdade.
- **Aviso:** "Lista X indisponível, usando Y" discreto no rodapé, com "Voltar para X". A preferida é testada de novo a cada 10 min; se voltar, o aviso muda (e reaparece se tinha sido fechado), mas o app **nunca volta sozinho**. Com vídeo tocando, o failover espera o player fechar, e nenhum aviso aparece por cima do vídeo.
- **Nenhuma respondeu:** tela "Nenhuma lista respondeu" com "Tentar de novo" (testa todas, a preferida primeiro), "Ver catálogo salvo" e "Gerenciar listas…". Preferência "Trocar de lista sozinho quando a atual cair" (ligada por padrão) na aba Listas.

### 2026-11-29: "Tentar em outra lista" quando o filme/episódio não abre
- O erro do player ganha o botão (só com mais de uma lista). Procura o mesmo título nas outras listas, por prioridade: cache em disco de cada uma; sem cache, baixa o catálogo (no máximo 2 listas por tentativa, 45 s cada) e grava o cache para a próxima vez. Tudo fora da main thread.
- **Comparação de títulos (`TitleMatcher`):** `Movie.normalize` + sem prefixo de país ("BR | ", "PT: "), sem selos de qualidade/idioma ("4K", "FHD", "Dublado"...) e sem pontuação. O ano entre parênteses/colchetes ou depois de traço no fim é separado do título; anos diferentes não casam (remake não é o mesmo filme), sem ano de um lado casa. Ano solto no fim fica no título ("Blade Runner 2049"), mas "Duna 2021" casa com "Duna (2021)".
- **Série:** mesmo nome da série (até 3 candidatas, cada uma um `get_series_info`) + mesma temporada + mesmo número do episódio.
- Achou: toca no mesmo player (sem sair da tela cheia) com o selo "Da lista Y". Se esse também falhar, o botão tenta as listas que faltam. Sem match: "Não encontramos este título nas outras listas."
- **Não grava histórico:** os ids são da outra lista e gravariam progresso errado no histórico da lista em uso. A posição de onde retomar é mantida.

### 2026-11-29: testes sem Xcode
- `swift test` exige o Xcode (XCTest). Sem ele, os testes foram conferidos com um executável descartável fora do repositório: as fontes do app (menos o `@main`), os arquivos de teste e um substituto mínimo do XCTest com asserções de verdade. Os testes do repositório continuam em XCTest puro e rodam normalmente com o Xcode instalado.

### 2026-11-29: app de Windows (Electron + mpv) a partir do mesmo app tv/
- Pasta `windows/`: Electron 45 + electron-builder 26 carregam o build do `tv/` (`IPTV_TARGET=desktop`, sem o `webapis.js`) por `file://`; a mpv (build do shinchiro, baixada por script, fora do git) com a interface uosc (também baixada; barra com ±10/±30 s, título do filme/canal) toca numa **janela própria em tela cheia** controlada pelo JSON IPC (lista permitida de comandos, URL só no `loadfile`); instalador NSIS + zip gerados no Mac, sem assinatura (aviso do SmartScreen). Detalhes em `windows/README.md`.

### 2026-11-29: app de Windows com interface de notebook (não a da TV)
- A interface de TV (palco 1920×1080, foco por setas) não serve no notebook. Projeto novo `windows/ui/` (React 18 + Vite + TS strict) reproduz o app do Mac: barra lateral (lista, Filmes | Séries | TV ao vivo, Favoritos/Recentes/Todos/Categorias), grade virtualizada, busca com debounce, ordenar, detalhes, TV ao vivo em lista com o guia, configurações de listas. A camada sem tela (`tv/src/api`, `data`, `player`) é importada pelo alias `@tv`, sem copiar; o Vite força uma cópia só de React/idb-keyval (`resolve.dedupe`).
- Player continua mpv + uosc em janela própria; o app mostra "Tocando: <título>" (Parar, ±30 s, troca de canal) e guarda o progresso; próximo episódio com contagem no app.
- Filtros de Plataforma (das categorias, nomes de marca normalizados) e Gênero (campo `genre`, compostos TMDB separados e traduzidos; sem `genre` nos itens, as categorias que são gêneros), índice calculado uma vez por catálogo.
- Instalação em `Programs\IPTV` (`build.extraMetadata.name`). Screenshots de conferência com Chromium headless e servidor Xtream falso (`npm run shots`), sem abrir janela.

### 2026-11-30: failover de listas na TV e no Windows (mesma regra do Mac)
- Regras puras e testadas em `tv/src/data/failover.ts` (candidatos na ordem das listas, `firstAvailable` com até 3 consultas em paralelo e escolha **na ordem**, limite de 1 consulta a cada 20 s com relógio injetado, texto do aviso). `SessionStore` usa: preferida = `activeId` gravado (o failover nunca grava); lista em uso só em memória.
- Gatilhos: na abertura (`appData()` chama `checkNow`, a lista abre com o cache) e quando qualquer catálogo passa a ter erro ao atualizar (`app-data.ts` → `reportFailure`). Consulta leve = `login` sem action, 8 s; cancelamento não conta como queda; sem internet nada troca.
- "Ordem das listas" na TV/Windows é a ordem de `iptv.accounts.v1` (usada mais recentemente primeiro), a mesma das telas; o Mac usa a ordem que o usuário arrasta.
- Vídeo tocando: a troca decidida fica pendente até o player fechar (`setPlaying`). Detalhes abertos fecham quando a lista em uso muda (os ids são da outra lista).
- Aviso: TV, faixa sob as abas (▲ a partir das abas: "Voltar para X" / "Fechar") e subtítulo de Minhas listas com o selo "Preferida"; Windows, faixa sob a barra de cima, escondida com vídeo tocando. Preferida testada a cada 10 min; se voltar, o aviso muda e reaparece, sem voltar sozinho. Trocar, entrar ou remover a lista em uso/preferida encerra o failover; renomear não.
- Interruptor "Trocar de lista automaticamente" (padrão ligado, `iptv.failover.auto.v1` no `localStorage`): Minhas listas na TV, Configurações → Listas no Windows.
- "Nenhuma lista respondeu" e "Tentar em outra lista": ver a entrada de 2026-12-01.

### 2026-12-01: "Tentar em outra lista" e "Nenhuma lista respondeu" na TV e no Windows
- **Tentar em outra lista** (mesma regra do Mac): lógica pura em `tv/src/data/title-matcher.ts` (porte do `TitleMatcher`) e `alternative-finder.ts`. Procura nas outras listas, na ordem das listas, pelo cache de catálogo de cada uma (IndexedDB); sem cache, baixa (no máximo 2 listas por tentativa, 45 s por requisição) e grava o cache. Série: mesmo nome (até 3 candidatas) + temporada + episódio.
- **Mais de um resultado:** fica com a melhor correspondência na primeira lista que tem o título: mesmo título e ano > sem ano dos dois lados > ano de um lado só > "Duna 2021" × "Duna (2021)"; empate na ordem do catálogo. Diferença do Mac, que pega o primeiro.
- Toca no mesmo player com o selo "Da lista Y", sem trocar a lista em uso e **sem gravar histórico** (os ids são da outra lista); retoma da posição do item original. Se falhar de novo, o botão tenta as listas que faltam. Sem resultado: "Não encontramos este título nas outras listas." Próximo episódio volta para a lista em uso. Só filmes e episódios (ao vivo não).
- **Nenhuma lista respondeu:** quando a consulta do failover acha a lista em uso fora e nenhuma outra responde (também com uma lista só), `SessionStore.outage` = `noneResponded` (com rede) ou `offline` (`navigator.onLine` falso). TV: diálogo por cima do início com "Tentar de novo" (testa todas, a preferida primeiro), "Minhas listas" e "Ver catálogo salvo"; Windows: diálogo com os mesmos botões. Sem internet: "Sem internet", "Tentar de novo" e "Fechar" (o app segue com o cache). Nunca por cima do vídeo. Some ao trocar de lista, ao fechar ou quando uma consulta acha a lista em uso de volta. Com "Trocar de lista automaticamente" desligado não há consulta, então não há aviso.

### 2026-12-01: atualização com aviso na TV e no Windows (o usuário escolhe)
- Nada de atualização silenciosa: com versão nova, o app mostra "Nova versão disponível" com **Atualizar agora** / **Depois**. Nunca por cima do vídeo (espera o player fechar).
- **TV, casca 2** (`SHELL_VERSION = 2`, `.wgt` novo): a casca continua baixando e conferindo em segundo plano (assinatura, SHA-256, rollback iguais), mas a versão baixada fica **pendente** até o OK. Estado novo `approved` no IndexedDB da casca (estado da casca 1 sem o campo lê como null). Ponte opcional em `window.iptvShell`: `pendingUpdate`, `applyUpdate` (aprova e recarrega; roda "em teste"), `postponeUpdate` (não pergunta nesta abertura), `checkUpdate` (aba Conta, "Procurar atualização") e `onUpdateAvailable`. A volta ao app depois de 30 min fora já não recarrega: pergunta de novo. `APP_MIN_SHELL` continua 1.
- **TVs com casca 1 perguntam pelo app; sem reinstalar.** O app (que chega pelo Pages) detecta a casca 1 (ponte sem `pendingUpdate`) e **segura** a versão baixada no IndexedDB da casca (`tv/src/legacy-shell-hold.ts`): põe o id em `bad` do estado da casca 1 e anota em `app:held` (chave só do app). Para a casca 1 isso significa não rodar, não baixar de novo e manter os arquivos conferidos; a última boa nunca é tocada e nada cai para a de fábrica. "Atualizar agora" tira de `bad`/`app:held` (só o que o app segurou: versão ruim de verdade continua ruim) e recarrega. Como a casca 1 não avisa quando baixa, o app confere o banco a cada 4 s e ao voltar ao app; leitura e escrita numa transação só. Qualquer erro solta tudo (volta a atualizar sozinha), nunca app quebrado. Testes simulam a casca 1 com o código exato dela (`tv/shell/v1/release-state.ts`, cópia congelada).
  - Limites: a primeira versão com esse código chega às TVs de casca 1 do jeito antigo (sozinha). Se a TV for desligada nos ≤ 4 s entre o fim do download e a conferência do app, a próxima abertura roda a nova sem perguntar (com rollback). "Procurar atualização" na casca 1 não força busca (a casca 1 procura sozinha a cada abertura); só reconsidera o que já foi baixado.
- **Windows:** `electron-updater` com provedor **generic** apontando para a release fixa `win-latest` (`https://github.com/PedroSousaAlmeida/IPTVMac/releases/download/win-latest/`). Descartado o provedor `github`: ele lê a "Latest" do repositório, que é a do Mac (`v*`), e `channel`/`releaseType` não filtram por prefixo de tag. `autoDownload` e `autoInstallOnAppQuit` desligados. Procura ao abrir e a cada 6 h; faixa no canto de baixo; Atualizar baixa com progresso e roda o assistente do NSIS (não silencioso), fechando o app. App sem assinatura: o `app-update.yml` sai sem `publisherName`, e sem ele o electron-updater não exige assinatura (`check-dist` confere). IPC só `update:check`/`update:download`/`update:install`, sem argumentos; a URL vem do app instalado. Publicação: `npm run release -- <versão>` (release `win-v<versão>` + atualiza `win-latest`, as duas `--latest=false`).
