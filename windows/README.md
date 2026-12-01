# IPTV para Windows

Interface de **notebook** (`ui/`, React, estilo streaming como a da TV: destaque grande e fileiras
horizontais de capas, mas com mouse, rolagem e Categoria numa lista suspensa) numa janela do Electron 45, com a **mpv** como player (toca mkv, HEVC, AC3, .ts ao vivo) e
a interface **[uosc](https://github.com/tomasklaen/uosc)** nela. A camada sem tela (cliente
Xtream, listas, catálogos com cache, guia, histórico, player) é a do app da TV (`../tv/src`),
importada sem copiar. Instalador e zip para Windows x64 gerados daqui do Mac.

## Gerar (no Mac)

```bash
cd windows
npm install && npm --prefix ui install
npm run dist
```

O `dist` faz tudo: confere os tipos (`check`) e roda os testes do Electron, roda lint, tipos e
testes da interface (`check:ui`), gera o build de `ui/` (`build:app` → `app/`), baixa a mpv mais recente do
[shinchiro/mpv-winbuild-cmake](https://github.com/shinchiro/mpv-winbuild-cmake) se ainda não
estiver em `vendor/mpv` (`fetch:mpv`, `--force` baixa de novo), baixa a uosc da release mais
recente para `vendor/uosc` e copia `scripts/` e `fonts/` para `mpv-config/` (`fetch:uosc`), gera o ícone (`icon`, usa o
`sips` do macOS), empacota com o electron-builder e confere o pacote (`scripts/check-dist.mjs`).

Saída em `dist/`:

- `IPTV-Setup-<versão>.exe`: instalador de um clique (instala para o usuário em
  `%LOCALAPPDATA%\Programs\IPTV`, sem pedir administrador; cria atalho na área de trabalho e no
  menu Iniciar).
- `IPTV-<versão>-win-x64.zip`: versão portátil (descompactar e abrir `IPTV.exe`).

`app/`, `vendor/`, `dist/`, `node_modules/`, `mpv-config/scripts/` e `mpv-config/fonts/` ficam
fora do git. A configuração da uosc (nossa) é `mpv-config/script-opts/uosc.conf`.

Dev no Mac: `npm start` abre a janela com a mpv do Homebrew (`brew install mpv`, ou `MPV_PATH`).
Interface no navegador: `npm --prefix ui run dev`. Screenshots sem abrir janela (Chromium headless
com servidor Xtream falso): `npm run shots` → `../.review/ui-shots-netflix/`.

## Instalar no Windows

1. Mande o `IPTV-Setup-<versão>.exe` (ou o zip) para o notebook.
2. Abra. O app não é assinado, então o Windows mostra "O Windows protegeu o computador"
   (SmartScreen): clique em **Mais informações** → **Executar assim mesmo**. Depois siga o
   assistente (Próximo, Aceito, Instalar, Concluir).
3. Abre o app; entre com o link M3U ou servidor, usuário e senha.

Já tinha instalado a versão anterior (pasta `Programs\iptv-desktop`)? Desinstale antes
(Configurações → Aplicativos → IPTV): o instalador reaproveita a pasta da instalação antiga.

## Uso

- Barra de cima fixa (escurece ao rolar): **Início · Filmes · Séries · TV ao vivo** (Ctrl+1/2/3/4),
  lista suspensa de **Categoria** (plataformas com a cor da marca primeiro, depois as demais; busca
  dentro quando são muitas), busca (ícone ou Ctrl+F, espera ~250 ms) e, no canto, o menu da lista
  (trocar, gerenciar, atualizar catálogo, Configurações).
- Início / Filmes / Séries: **destaque** (fundo grande, sinopse, ▶ Assistir/Continuar, ⓘ Detalhes,
  favoritar; troca sozinho a cada 9 s e para com o mouse em cima) e **fileiras**: Continuar
  assistindo (com barra de progresso), Favoritos, Adicionados recentemente, uma por plataforma
  (Netflix, Prime Video, Disney+...) e uma por gênero principal. Setas ‹ › no hover, roda/trackpad
  horizontal e Shift+roda; capa com zoom, título e nota no hover; ▶ no meio toca direto.
  Só as fileiras na tela existem no DOM, até 30 capas cada ("Ver todos" abre a grade).
- Categoria escolhida (ou busca): grade de capas virtualizada com chips de Gênero e Ordenar.
  Esc (ou o botão voltar do mouse) volta ao Início da seção.
- Detalhes por cima (sinopse, elenco, temporadas e episódios); **Voltar**/Esc volta para o mesmo
  lugar, com a mesma rolagem. Duplo clique na capa toca. Setas + Enter andam nas fileiras e na grade.
- TV ao vivo: categoria na lista suspensa; canais em lista com agora/a seguir do guia, favoritos
  (coração) e "Último canal".
- Ao tocar, o app mostra "Tocando: <título>" com Parar; fechar a janela do vídeo volta para onde
  estava, com o progresso salvo. No fim de um episódio, contagem e o próximo abre sozinho.
- Configurações: listas (adicionar, renomear, remover, trocar), conta (validade, conexões) e atalhos.
- **F11** = tela cheia do app.
- O vídeo abre numa **janela própria da mpv, em tela cheia**, por cima do app, com o nome do
  filme/episódio/canal no título e na barra de cima.
- Barra de controles (uosc, tema escuro nas cores do app): **−30 s, −10 s, play/pausa, +10 s,
  +30 s**, áudio, legendas, **engrenagem** e tela cheia; linha do tempo clicável com o tempo
  restante. A engrenagem abre Áudio, Legenda, Velocidade (0,75–2x) e Qualidade e informações.
- Embaixo do título, na barra de cima: a linha técnica (`1080p · HEVC · 5.1 · Áudio PT · Legenda:
  desligada`), atualizada ao trocar de faixa.
- **Pausa** mostra a tela de informações: título, ano · nota · duração · episódio, sinopse e
  **"Termina às HH:MM"** (considera a velocidade). Ao abrir, título + "Termina às" por 4 s. Ao vivo:
  só o canal. É o script `mpv-config/scripts/iptv-info.lua` (versionado; o resto de `scripts/` é a
  uosc baixada); o app manda ano/nota/sinopse/episódio por `script-message-to iptv_info info`.
- Teclas na janela da mpv: **←/→ = −10/+10 s**, **Shift+←/→ = −30/+30 s**, espaço = pausa,
  **F** = tela cheia, **S** = engrenagem, **I** = informações técnicas, botão direito = menu da uosc, **Esc** (ou Backspace) fecha o vídeo e volta ao
  app. ↑/↓, Page Up/Down, Enter e números vão para o app (trocar de canal no ao vivo).

## Atualização (com aviso)

O app procura versão nova **ao abrir e a cada 6 h** com ele aberto (`updater.mjs`, com o
`electron-updater`). Achou: faixa no canto de baixo "Nova versão X disponível · **Atualizar
agora** / **Depois**". Atualizar baixa com progresso e abre o assistente do instalador (o usuário
clica Próximo/Instalar), fechando o app; Depois esconde essa versão até reabrir o app. Nunca baixa
nem instala sozinho. Em Configurações → Atalhos e sobre: versão atual e "Procurar atualização".
Só no app instalado no Windows (em dev e no Mac fica desligado).

**De onde baixa:** provedor `generic` na release **fixa** `win-latest`
(`https://github.com/PedroSousaAlmeida/IPTVMac/releases/download/win-latest/latest.yml`, gravado
no `app-update.yml` pelo `build.publish`). O provedor `github` foi descartado: ele lê a "Latest"
do repositório, que é a do Mac (`v*`), e `channel`/`releaseType` não filtram por prefixo de tag
(`win-v*`, `tv-v*`). App sem assinatura: o `app-update.yml` sai **sem `publisherName`**, e sem ele
o electron-updater não exige assinatura do instalador (o `check-dist` confere).

**Publicar** (no Mac, com `gh auth login` feito):

```bash
cd windows
npm run release -- 0.2.1          # ou patch / minor / major; sobe o package.json, gera e publica
npm run release -- 0.2.1 --dry-run  # gera e confere, só mostra os comandos do gh
npm run release -- --skip-build   # publica o que já está em dist/ (versão do package.json)
```

Cria a release `win-v<versão>` (instalador, `.blockmap`, `latest.yml`) e atualiza `win-latest`
(troca o `latest.yml` e o instalador; mantém os `.blockmap` antigos para o download diferencial).
As duas com `--latest=false`, para a "Latest" do repositório continuar sendo a do Mac. Não apague
a `win-latest`. Quem tem a 0.1.0 (sem atualização) precisa instalar a 0.2.0 à mão uma vez.

## Limites

- Player em janela separada: o painel do app (próximo episódio etc.) fica atrás da janela da
  mpv; áudio e legenda trocam pelos botões da uosc (ou `#` e `j`).
  Em erro ou fim do vídeo a janela da mpv fecha e o app mostra a mensagem/contagem.
- Atualização só pela release `win-latest` (ver "Atualização"); a casca de atualização da TV não
  é usada aqui.
- Sem assinatura de código (aviso do SmartScreen acima).
- Testado só por build/testes no Mac; não foi aberto num Windows de verdade.

## Arquivos

- `ui/`: interface (React + Vite + TypeScript). `src/lib/` (grade virtual, escopos, filtros de
  plataforma/gênero, fileiras do Início em `home.ts`, opções da lista de Categoria em `categories.ts`) e `src/player/playback.ts` (tela "Tocando", progresso, próximo episódio)
  têm testes Vitest; `scripts/screenshots.mjs` gera as screenshots sem janela.
- `main.mjs`: processo principal (janela travada, CORS, User-Agent do Chrome, IPC da mpv).
- `updater.mjs`: atualização com aviso (electron-updater; IPC só check/download/install).
- `scripts/release.mjs`: `npm run release` (gera e publica com `gh release`).
- `mpv-controller.mjs`: abre a mpv, fala com o pipe IPC, lista permitida de comandos.
- `preload.cjs`: ponte `window.iptvDesktop` (tipos em `../tv/src/types/desktop.d.ts`).
- `mpv-config/`: `mpv.conf`, `input.conf`, `script-opts/uosc.conf` e `scripts/iptv-info.lua`
  (pausa, linha técnica, engrenagem) da mpv do app (não usa a config pessoal da mpv);
  `scripts/uosc/` e `fonts/` vêm da uosc baixada. Testes do Lua: `test/iptv-info.test.lua`, rodado
  com o `luajit` pelo `npm test` (pulado sem luajit).
- `scripts/`: baixar a mpv e a uosc (`github-release.mjs` comum aos dois), ícone, `afterPack` (ícone e versão no `.exe` com `resedit`, já
  que sem wine o electron-builder não edita o executável) e conferência do pacote.
