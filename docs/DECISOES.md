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
