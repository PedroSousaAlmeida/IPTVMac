# IPTV para TV Samsung (Tizen)

App web para TV Samsung 2020 (Tizen 5.5): filmes, séries e TV ao vivo de servidores Xtream Codes,
navegado pelo controle remoto. Mesmas regras de API, decoder tolerante e segurança do app do Mac
(`../docs/DECISOES.md`).

Stack: React 18 + Vite 8 + TypeScript strict (sem `any`), Node 22, ESLint + Prettier, Vitest.
O build gera um bundle único para o Chromium 69 do Tizen 5.5 (`build.target: chrome69`, `base: './'`).
O `.wgt` é uma **casca** que baixa versões novas pelo GitHub Pages e pergunta antes de rodar (ver "Atualização automática").

## Estrutura

```
tv/
  index.html            página (1920x1080)
  public/polyfills.js   globalThis/queueMicrotask para o Chromium 69 (arquivo, não inline: CSP)
  src/
    main.tsx, app.tsx   entrada e App
    api/                tipos, decoders tolerantes, cliente Xtream, URLs de stream, link M3U
    data/               sessão, catálogos com cache (IndexedDB), busca, detalhes, guia, histórico, favoritos
    player/             PlayerAdapter: AVPlay (TV) e <video> (navegador)
    ui/, screens/       telas e navegação pelo controle
    types/tizen.d.ts    tipos à mão de webapis.avplay e tizen.tvinputdevice
    shell-bridge.ts     avisa a casca que o app abriu ("pronto")
  shell/                casca do .wgt: escolhe/baixa/confere a versão do app e faz o rollback
  dev/                  plugins do Vite (proxy de desenvolvimento, HTML do .wgt), leitura do build
  tizen/                config.xml e icon.png do pacote
  scripts/              make-icon.mjs, package-tizen.mjs, make-update-keys.ts, make-update.ts
```

O `npm run build` gera `dist/app` (o app; `npm run preview` serve esta pasta) e depois
`dist/shell` (a casca, com o `dist/app` embutido como versão de fábrica).

## Desenvolvimento no navegador (Mac)

```bash
cd tv
npm install
npm run dev          # http://localhost:5173 (só localhost)
```

- **Conta:** adicione uma lista na tela (link M3U ou servidor + usuário + senha), ou copie `.env.example` para `.env.local` (fora do git) e
  preencha `VITE_XTREAM_SERVER`, `VITE_XTREAM_USERNAME`, `VITE_XTREAM_PASSWORD`. A conta do
  `.env.local` entra como lista só na primeira abertura e a senha dela não é gravada no
  `localStorage` (vem do build); removida, não volta.
- **CORS:** no `npm run dev` toda chamada à API passa por `/__proxy?url=...`, um middleware que só
  existe no servidor de desenvolvimento (não vai para o build) e não registra nada (a URL tem a
  senha). Na TV o app chama o servidor direto (`config.xml` libera o acesso).
- **Teclas:** setas, Enter (OK) e Backspace/Esc (Voltar) fazem o papel do controle.
- **Vídeo:** no navegador o player é um `<video>` (bom para mp4). mkv, `.ts` e HLS só tocam na TV
  (AVPlay).

Validação (rodar antes de commitar):

```bash
npm run lint && npm run typecheck && npm test && npm run build
npm run format       # Prettier
```

## Gerar o pacote (.wgt)

### 1. Tizen Studio (uma vez)

1. Baixe e instale o [Tizen Studio](https://developer.tizen.org/development/tizen-studio/download)
   (o instalador com IDE ou só o CLI). No macOS ele fica em `~/tizen-studio`.
2. Abra o **Package Manager** (`~/tizen-studio/package-manager/`) e instale, em _Extension SDK_:
   **TV Extensions-5.5** (ou a mais nova) e **Samsung Certificate Extension**.

### 2. Certificado Samsung (uma vez)

TV de varejo só instala app assinado com certificado **Samsung** (o certificado Tizen comum não
serve) e que inclua o **DUID** da TV.

1. Ative o Modo Desenvolvedor na TV (abaixo) e conecte a TV no Device Manager do Tizen Studio
   (_Tools > Device Manager > Remote Device Manager > +_, IP da TV). Isso permite ler o DUID.
2. _Tools > Certificate Manager > +_ → **Samsung** → **TV** → crie um perfil com o nome
   `IPTVMac` → autor novo (senha sua) → login com conta Samsung → distribuidor com privilégio
   **Public** e o DUID da TV (pegue com a TV conectada).
3. Os arquivos do certificado ficam em `~/SamsungCertificate/` e **nunca** entram no repositório
   (o `.gitignore` bloqueia `*.p12`, `*.cer`, `*.pem`, `author*.xml`, `distributor*.xml` e
   `profiles.xml` em todo o `tv/`, e `.env*` exceto `.env.example`).

### 3. Empacotar

```bash
npm run package      # build + monta tizen/.buildResult/app + tizen package -t wgt
```

Saída: `tv/IPTV.wgt` (no `.gitignore`). Variáveis: `TIZEN_CLI` (caminho do `tizen`, se não
estiver em `~/tizen-studio/tools/ide/bin`) e `TIZEN_PROFILE` (padrão `IPTVMac`).
Sem o Tizen Studio o script prepara a pasta e explica o que falta.

O script confere o perfil antes (`tizen security-profiles list -n <perfil>`) e, depois, se o
`.wgt` tem `author-signature.xml` e `signature1.xml`. Sem essa conferência o `tizen package -s`
com um perfil inexistente só avisa ("Not found tizen signature file"), gera um `.wgt` **sem
assinatura** e sai com sucesso. Validado com o Tizen CLI 2.5.25 (Tizen Studio 6.1): a pasta do
pacote é montada, o `config.xml` é aceito e o empacotamento para só na falta do perfil Samsung.

> Se o build tiver `VITE_XTREAM_PASSWORD` (em qualquer `.env*` ou no ambiente), o `.wgt` sai com
> a conta embutida e o script avisa. Serve só para uso pessoal; **nunca** publique esse arquivo.

## Modo Desenvolvedor da TV

1. Na TV: **Apps** → com o painel de apps aberto, digite **1 2 3 4 5** no controle.
2. Ligue **Developer mode**, informe o **IP do Mac** (o computador que vai instalar) e confirme.
3. Desligue e ligue a TV (pelo botão, segurando até reiniciar).
4. O Modo Desenvolvedor pode desligar depois de alguns dias/atualizações: se a instalação falhar,
   repita.

## Instalar e atualizar na TV

Com o Mac e a TV na mesma rede:

```bash
SDB=~/tizen-studio/tools/sdb
TIZEN=~/tizen-studio/tools/ide/bin/tizen
$SDB connect <IP-da-TV>            # aparece como <IP>:26101
$SDB devices                        # pega o nome do alvo (ex. UE55TU8000)
$TIZEN install -n IPTV.wgt -t <nome-do-alvo>
```

O id do pacote `IptvMacTv0` é fixo, então reinstalar mantém histórico e favoritos. O app aparece
em **Apps**; dá para movê-lo para a barra inicial.

TV em outra casa: instale com a TV na sua rede (ou leve o Mac até lá). Depois de instalado o app
funciona sozinho, sem o Mac, e **se atualiza sozinho** pelo GitHub Pages (abaixo). Reinstalar o
`.wgt` só é preciso para mudar a casca (`SHELL_VERSION`), a chave pública ou a URL do manifest.

## Atualização automática (sem loja, sem TizenBrew)

### Como funciona

O `.wgt` é uma **casca** estável: `index.html` + `loader.js` (~16 KB) + uma cópia do app em
`app/` (a **versão de fábrica**). Ao abrir:

1. A casca lê o estado no IndexedDB (banco `iptv-shell`, separado do banco do app; prazo de 3 s)
   e escolhe a versão: a mais nova baixada que não esteja marcada como ruim, seja compatível com
   a casca e seja mais nova que a de fábrica; senão, a de fábrica.
2. Confere de novo o SHA-256 dos arquivos guardados (corrompido = versão ruim, escolhe outra) e
   roda: CSS e JS viram `blob:` e entram na página; a de fábrica carrega de `app/`.
3. O app chama `window.iptvShell.ready()` quando monta a primeira tela (`src/shell-bridge.ts`).
   - Versão **em teste** (baixada, ainda sem "pronto"): erro de script ou 20 s sem "pronto" =
     marca como **ruim** (nunca mais roda nem é baixada) e recarrega na última boa (ou na de
     fábrica). TV desligada antes do "pronto" conta tentativa; com 2 tentativas sem "pronto" a
     versão também vira ruim.
   - **Última boa** que falha ganha mais uma chance (volta a "em teste") antes de virar ruim:
     uma abertura lenta não condena uma versão que já funcionou.
4. 5 s depois do "pronto" procura versão nova: manifest com prazo de 8 s e sem cache; assinatura
   conferida antes de ler qualquer campo; arquivos baixados (prazo de 60 s cada), com tamanho e
   SHA-256 conferidos, gravados no IndexedDB. A nova fica **pendente**: o app mostra "Nova versão
   disponível · versão X (build N)" com **Atualizar agora** / **Depois** (nunca por cima do vídeo;
   espera o player fechar). Atualizar recarrega já na nova (em teste, com o rollback do passo 3);
   Depois não pergunta de novo nesta abertura. Aba Conta: "Versão do app" e "Procurar atualização".
   A TV costuma suspender o app em vez de fechá-lo; por isso, ao voltar ao app depois de 30 min
   fora com versão nova baixada, o app pergunta de novo, e depois de 6 h fora procura de novo.
5. Sem internet nada muda: abre a última boa (ou a de fábrica). A rede nunca segura a abertura.

### Atualização com aviso: casca 2 e TVs com casca 1

- **Casca 2** (`SHELL_VERSION = 2`): a própria casca segura a versão baixada até o OK (estado
  `approved` no IndexedDB `iptv-shell`) e expõe a ponte `pendingUpdate` / `applyUpdate` /
  `postponeUpdate` / `checkUpdate` / `onUpdateAvailable` (`shell/contract.ts`).
- **TVs com casca 1 perguntam pelo app; sem reinstalar.** A casca 1 (`.wgt` instalado antes) não
  sabe perguntar, mas o app que ela roda vem do Pages: ele detecta a casca 1 e **segura** a
  versão baixada no banco da casca (põe o id em `bad` e anota em `app:held`; ver
  `src/legacy-shell-hold.ts`). A casca 1 então não roda nem baixa de novo essa versão, os arquivos
  ficam, a última boa não é tocada. "Atualizar agora" devolve a versão e recarrega; erro nesse
  código solta tudo e a casca 1 volta a atualizar sozinha.
  - A **primeira** versão com esse código ainda chega às TVs de casca 1 sozinha (do jeito antigo);
    daí em diante elas perguntam.
  - Não há como forçar a busca na casca 1: "Procurar atualização" só reconsidera o que já foi
    baixado (a casca 1 procura sozinha a cada abertura).
- **Reinstalar o `.wgt` é opcional**: passa a TV para a casca 2 (pergunta direto pela casca e
  "Procurar atualização" busca na hora). Instalação nova já sai com a casca 2.

Ficam guardadas só a última boa e a mais nova (as outras são apagadas). `.wgt` novo com versão
de fábrica mais nova que a baixada ganha dela.

**Versão:** `version` do `package.json` + número do build do CI (`github.run_number`); a TV
compara os dois, nessa ordem. Mesmo sem subir o `package.json`, cada push publica um build maior.

**Manifest** (`<site>/tv/manifest.json`): `{ format: 1, payload, signature }`. `payload` é o JSON
da versão em base64 (`app`, `version`, `build`, `minShell`, `scripts`, `styles` e `files` com
caminho, tamanho e SHA-256); `signature` é ECDSA P-256 + SHA-256 (r ‖ s em base64) sobre esses
bytes exatos (sem JSON canônico para acertar, e manifest e assinatura chegam num arquivo só).
Arquivos em `<site>/tv/releases/<versão>-<build>/`. Caminhos só relativos, `.js`/`.css`, sem `..`.

**Criptografia na TV:** usa `crypto.subtle` (WebCrypto) quando existe. O Tizen roda o app de
`file://`, que nem todo Chromium trata como contexto seguro, e nesse caso `crypto.subtle` some;
então há uma implementação **pura** em TypeScript (`shell/sha256.ts`, `shell/p256.ts`, só
verificação, com BigInt do Chromium 67+). Ela é conferida nos testes contra os vetores do NIST e
contra o `node:crypto` (chaves aleatórias, assinaturas e chaves adulteradas, valores fora da
faixa). O mesmo caminho puro é o que o CI usa para conferir o manifest antes de publicar. Sem
WebCrypto e sem BigInt a casca não atualiza (roda o que já tem).

**Contrato casca × app** (`shell/contract.ts`): `SHELL_VERSION` (versão da casca) e
`APP_MIN_SHELL` (casca mínima que o app precisa; vai no manifest como `minShell`). Casca mais
velha que o `minShell` ignora a versão e fica na que tem. Só suba `APP_MIN_SHELL` se o app passar
a depender de algo novo da casca. O app não pode ter imagem/fonte em arquivo separado (rodando de
`blob:`, caminho relativo não resolve): o build falha se aparecer algo em `dist/app/assets` além
do JS/CSS de entrada. Polyfills e `webapis.js` são da casca.

### Segurança (CSP e chave)

- `config.xml`: `script-src 'self' file: blob:` e `style-src ... blob:`. O `blob:` é o mínimo para
  rodar código que não veio no pacote; continua sem `'unsafe-eval'`, sem `'unsafe-inline'` em
  script e sem host remoto em `script-src` (a página nunca carrega script direto da internet).
  `connect-src *` já existia (servidores Xtream de qualquer domínio) e cobre o GitHub Pages.
- **Impacto:** o código baixado roda com os mesmos poderes do app: lê a conta Xtream do
  `localStorage`, acessa a rede e o player. Quem tiver a **chave privada** consegue mandar código
  para todas as TVs instaladas. A proteção é a assinatura: sem a chave, adulterar o Pages, o DNS
  ou o caminho de rede só faz a TV recusar (manifest com outra assinatura, hash diferente). O
  `blob:` em si não abre porta nova: para criar um blob é preciso já estar rodando código na página.
- A chave privada **nunca** vai para o git: fica em `~/.iptvmac-tv/` (permissão 600), num cofre de
  senhas e no segredo `TV_UPDATE_SIGNING_KEY` do GitHub Actions. Só o workflow da `main`/tags a usa.
- Replay de manifest antigo não faz a TV voltar de versão: ela só instala versão maior que todas
  as que tem. A assinatura cobre o nome do app (`app: "iptvmac-tv"`).

### Ativar (uma vez, dono do repositório)

1. Gerar o par de chaves (no Mac, fora do CI):
   ```bash
   cd tv
   npm run update:keys
   ```
   Grava a privada em `~/.iptvmac-tv/update-signing-key.pem` (não imprime) e a pública em
   `shell/update-public-key.ts`. Guarde a privada num cofre de senhas: perdeu, as TVs precisam de
   um `.wgt` novo com outra chave.
2. Segredo do GitHub (lê do arquivo, nada aparece na tela):
   ```bash
   gh secret set TV_UPDATE_SIGNING_KEY --repo <dono>/IPTVMac < ~/.iptvmac-tv/update-signing-key.pem
   ```
3. GitHub Pages: _Settings > Pages > Build and deployment > Source: **GitHub Actions**_. Para
   publicar também por tag `tv-v*`, inclua a regra de tag em _Settings > Environments >
   github-pages > Deployment branches and tags_ (por padrão só a branch padrão publica).
4. Commitar `shell/update-public-key.ts` na `main`. O workflow `.github/workflows/tv-pages.yml`
   roda lint, typecheck, testes, prettier e build, assina o manifest e publica.
   Confira `https://<usuario>.github.io/IPTVMac/tv/manifest.json`.
   Antes da ativação (chave `null` e sem segredo) o workflow roda só o CI e não publica; com só
   um dos dois configurado, ou segredo que não bate com a chave, ele falha.
5. Gerar e instalar o `.wgt` com a chave pública nova (`npm run package` + `tizen install`), uma vez.
   Até aqui a TV com `.wgt` antigo (sem casca) não se atualiza.

URL do manifest: `shell/update-config.ts` (troque com `TV_UPDATE_MANIFEST_URL` no build; só https).
Com `UPDATE_PUBLIC_KEY = null` a casca roda só a versão de fábrica (atualização desligada).

### Publicar, desfazer, trocar a chave

- **Publicar:** push na `main` que mexa em `tv/` (ou tag `tv-v<versão do package.json>`). Cada
  execução gera um build maior; as TVs baixam na próxima abertura e perguntam antes de rodar.
- **Desfazer:** a TV nunca volta de versão por ordem do servidor. Reverta o commit e deixe o
  workflow publicar (o build novo, com número maior, leva o código antigo). Versão que quebrar na
  abertura a própria TV descarta sozinha.
- **Trocar a chave:** `npm run update:keys -- --rotate`, atualizar o segredo e reinstalar o `.wgt`
  em cada TV (a casca antiga só aceita a chave antiga).
- **Mudar a casca** (`shell/`): sobe `SHELL_VERSION` se o app for depender da mudança e reinstale o
  `.wgt`; o código em `shell/` não chega à TV pelo Pages.

## Decisões e limites

- **Credenciais em `localStorage`.** O Tizen não tem Keychain. O armazenamento é isolado por app
  (outro app não lê), mas não é cifrado. Aceito para uso pessoal. Nada de credencial em arquivo
  versionado; `tv/.env.local` está no `.gitignore`.
- **Várias listas.** Cada conta Xtream é uma lista com nome dado pelo usuário, guardada no
  `localStorage` (`iptv.accounts.v1`); a conta única das versões antigas vira a primeira lista
  sozinha. O app abre na última lista usada; sem nenhuma, no login.
  - **Minhas listas** (aba Conta → "Trocar de lista", ou tecla **vermelha** na aba Conta e na
    barra de abas): OK abre a lista, verde adiciona, amarelo renomeia, vermelho remove. A tela
    mostra nome e host, nunca a senha. A lista ativa aparece no topo e na aba Conta.
  - **Trocar** não usa a rede: cancela as cargas da lista anterior e abre a nova com o cache dela.
  - **Remover** pergunta antes e, depois, se apaga também histórico e favoritos (padrão: manter).
    O cache de catálogos da lista sempre sai; o histórico mantido volta se a mesma lista for
    adicionada de novo.
  - **Failover automático** (igual ao Mac): se a lista em uso cair (rede, timeout, 5xx, login
    recusado, conta expirada/inativa), o app testa as outras na ordem da tela, até 3 de uma vez, e
    passa a usar a primeira que responder, sem mudar a preferida gravada. Aviso "Lista X
    indisponível, usando Y" sob as abas (▲ a partir das abas: "Voltar para X" ou "Fechar"); a
    preferida é testada a cada 10 min, mas o app nunca volta sozinho. Com vídeo tocando, espera o
    player fechar. Sem internet não troca. Interruptor no fim de Minhas listas. Regras em
    `src/data/failover.ts`.
- **Dados por lista.** Cache de catálogo, histórico, favoritos e último canal ficam no IndexedDB
  com chave `hash(servidor + usuário)`, nunca a senha. Trocar a senha mantém tudo.
- **Catálogo:** uma requisição por tipo, filtro local, cache mostrado na hora. Com cache de menos
  de 6 h o app não baixa de novo ao abrir (o JSON de ~7 MB pesa no processador da TV); o botão
  Atualizar força.
- **Histórico:** visto a partir de 92%, retomar só depois de 60 s, rever o começo não desmarca o
  visto, "remover dos recentes" não apaga progresso (mesmas regras do Mac).
- **Guia:** `get_short_epg` só para canais visíveis, 4 chamadas simultâneas, mais recente primeiro,
  cache de 5 min, 60 s de espera depois de falha, títulos em base64 decodificados com tolerância.
- **Player:** AVPlay na TV (mp4, mkv, ts, HLS com hardware). Ao vivo: `.ts`, com `.m3u8` como
  alternativa. Erros só com código fixo. AVPlay não desenha legenda: o app desenha o texto.
- **CSP do pacote (`tizen/config.xml`):** rede aberta (`connect-src`, `img-src`, `media-src`
  `*`) porque o servidor Xtream é qualquer um, muitas vezes HTTP; código do pacote ou baixado e
  assinado (`script-src 'self' file: blob:`, sem `'unsafe-inline'` nem eval; `file:` é para o
  `$WEBAPIS/webapis.js`, `blob:` para a atualização automática), `object-src 'self'` (o
  `<object>` do AVPlay) e sem `allow-navigation`. Perfil `tv` (é o que os modelos `tv-samsung` do SDK usam; `tv-samsung` é o
  nome da plataforma no Tizen Studio, não do perfil no `config.xml`).
- **Bundle clássico (IIFE), não módulo ES:** o `.wgt` roda de `file://`, onde
  `<script type="module" crossorigin>` falha. Sem code splitting.
- **`lib: ES2018` no tsconfig:** o TypeScript acusa APIs que o Chromium 69 não tem
  (`Object.fromEntries`, `String.replaceAll`, `Promise.allSettled`, `AbortSignal.any`...).
  CSS também: sem `gap` em flexbox, `aspect-ratio`, `inset`, `:is()`.
- **React 18, não 19:** React 18 é testado há anos em Chromium antigo; 19 não traz nada que o app
  precise.
