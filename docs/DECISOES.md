# IPTVMac: padrões e decisões

Registro vivo. Cada decisão tem data, o que foi decidido e o porquê.

## Padrões (valem para todo código novo)

- **Swift 6 strict concurrency.** Só estado de UI é `@MainActor`. Rede, JSON, filtro e imagem rodam fora da main thread.
- **Decoder tolerante sempre.** Servidores Xtream mandam `"42"` ou `42`, `null`, `""`. Use `decodeFlexibleInt` / `decodeFlexibleString`; campo opcional nunca derruba o item inteiro.
- **Grade grande = `LazyVGrid` + `ImageCache`.** Nunca `AsyncImage`, `VStack` ou `Grid` não-lazy.
- **Segurança.** Credenciais só no Keychain. A URL de stream contém a senha: nunca logar, nunca mostrar na UI, nunca usar no nome de arquivo de cache.
- **Sem dependências externas** no MVP.
- **Rede com credencial = sessão efêmera.** Chamadas à `player_api.php` (usuário e senha na query) usam `URLSessionConfiguration.ephemeral` sem URLCache nem cookies: nada da URL vai parar em disco.
- **Mensagem de erro é fixa, por código.** Nunca mostrar `localizedDescription` cru de erro de rede/AVFoundation: pode conter a URL com a senha.
- **Montar URL de stream com `appending(component:)`**, nunca `appending(path:)`: senha com `/` quebraria o path. Extensão do arquivo só alfanumérica.
- **Número vindo do servidor é suspeito.** `Int(exactly:)` em vez de `Int(d)`; datas validadas (finitas, faixa sensata) antes de virar `Date`.
- **AVKit via AppKit.** Usar `AVPlayerView` em `NSViewRepresentable`, nunca o `VideoPlayer` do SwiftUI (ver decisão 2026-11-27).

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
