# IPTV para TV Samsung (Tizen)

App web para TV Samsung 2020 (Tizen 5.5): filmes, séries e TV ao vivo de servidores Xtream Codes,
navegado pelo controle remoto. Mesmas regras de API, decoder tolerante e segurança do app do Mac
(`../docs/DECISOES.md`).

Stack: React 18 + Vite 8 + TypeScript strict (sem `any`), Node 22, ESLint + Prettier, Vitest.
O build gera um bundle único para o Chromium 69 do Tizen 5.5 (`build.target: chrome69`, `base: './'`).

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
  dev/                  plugins do Vite: proxy de desenvolvimento e ajuste do HTML para o .wgt
  tizen/                config.xml e icon.png do pacote
  scripts/              make-icon.mjs, package-tizen.mjs
```

## Desenvolvimento no navegador (Mac)

```bash
cd tv
npm install
npm run dev          # http://localhost:5173 (só localhost)
```

- **Conta:** faça login na tela, ou copie `.env.example` para `.env.local` (fora do git) e
  preencha `VITE_XTREAM_SERVER`, `VITE_XTREAM_USERNAME`, `VITE_XTREAM_PASSWORD`.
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

Atualizar = gerar de novo e repetir o `tizen install` (o id do pacote `IptvMacTv0` é fixo, então
histórico e favoritos continuam). O app aparece em **Apps**; dá para movê-lo para a barra inicial.

TV em outra casa: instale com a TV na sua rede (ou leve o Mac até lá). Depois de instalado o app
funciona sozinho, sem o Mac. A TV precisa de nova instalação só para atualizar o app.

## Decisões e limites

- **Credenciais em `localStorage`.** O Tizen não tem Keychain. O armazenamento é isolado por app
  (outro app não lê), mas não é cifrado. Aceito para uso pessoal. Nada de credencial em arquivo
  versionado; `tv/.env.local` está no `.gitignore`.
- **Dados por conta.** Cache de catálogo, histórico, favoritos e último canal ficam no IndexedDB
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
  `*`) porque o servidor Xtream é qualquer um, muitas vezes HTTP; código só do pacote
  (`script-src 'self' file:`, sem `'unsafe-inline'` nem eval; `file:` é para o
  `$WEBAPIS/webapis.js`), `object-src 'self'` (o `<object>` do AVPlay) e sem
  `allow-navigation`. Perfil `tv` (é o que os modelos `tv-samsung` do SDK usam; `tv-samsung` é o
  nome da plataforma no Tizen Studio, não do perfil no `config.xml`).
- **Bundle clássico (IIFE), não módulo ES:** o `.wgt` roda de `file://`, onde
  `<script type="module" crossorigin>` falha. Sem code splitting.
- **`lib: ES2018` no tsconfig:** o TypeScript acusa APIs que o Chromium 69 não tem
  (`Object.fromEntries`, `String.replaceAll`, `Promise.allSettled`, `AbortSignal.any`...).
  CSS também: sem `gap` em flexbox, `aspect-ratio`, `inset`, `:is()`.
- **React 18, não 19:** React 18 é testado há anos em Chromium antigo; 19 não traz nada que o app
  precise.
