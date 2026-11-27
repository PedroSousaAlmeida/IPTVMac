# IPTVMac

App nativo de IPTV para macOS, feito em SwiftUI. Foco: **filmes e séries (VOD) de servidores Xtream Codes**, rodando liso mesmo com dezenas de milhares de títulos.

## Recursos

- Login colando o link M3U (`get.php?username=…&password=…`) ou o endereço do servidor; credenciais guardadas no Keychain
- **Filmes e Séries**: catálogo completo baixado uma vez e guardado em disco. O app abre na hora e atualiza em background
- Categorias com contagem, busca instantânea (ignora acento e maiúsculas), ordenação por recentes, nome ou nota
- Grade de capas com cache e redimensionamento de imagem
- **Detalhes** do filme (sinopse, elenco, duração, backdrop, trailer) e da série (temporadas e episódios)
- **Player embutido com a libmpv** (o motor do IINA): toca MP4, MKV, AVI, HLS, HEVC, AC3… dentro da janela, com decodificação por hardware (VideoToolbox), troca de áudio/legenda, "Próximo episódio" e botão "Abrir no [IINA](https://iina.io)"
- **Continuar assistindo**: o progresso fica salvo por conta (SQLite local), com barrinha nas capas e marcação de "visto"
- **Configurações** (⌘,): conta e assinatura, idiomas de áudio/legenda, decodificação por hardware, atualizar catálogo e limpar cache

## Requisitos

- macOS 14 ou mais novo, Apple Silicon ou Intel
- Swift 6 (as Command Line Tools bastam; o Xcode só é preciso para rodar os testes)
- [Homebrew](https://brew.sh) com a libmpv: `brew install mpv`

A libmpv não vai dentro do `.app`: o app usa a do Homebrew da máquina. O prefixo do Homebrew é detectado sozinho (`/opt/homebrew` no Apple Silicon, `/usr/local` no Intel); se o seu estiver em outro lugar, exporte `HOMEBREW_PREFIX`.

## Compilando

```bash
brew install mpv
./scripts/bundle.sh       # gera build/IPTVMac.app (release, assinado)
open build/IPTVMac.app
```

Variáveis opcionais do `bundle.sh`:

| Variável | Para quê | Padrão |
|---|---|---|
| `HOMEBREW_PREFIX` | Onde está o Homebrew | `brew --prefix`, senão `/opt/homebrew` |
| `CODESIGN_IDENTITY` | Identidade de assinatura (mantém o "Sempre Permitir" do Keychain entre builds) | certificado local `IPTVMac Local Signing` se existir, senão ad-hoc |

Para desenvolver: `swift build` compila em debug; `swift test` roda os testes (precisa do Xcode).

## Estrutura e decisões

- `CLAUDE.md`: stack, estrutura, regras de desempenho e segurança
- `docs/DECISOES.md`: decisões do projeto e o porquê

## Aviso

Este app é só um player. Ele **não fornece nenhum conteúdo**, lista ou servidor: use com um provedor que você tenha o direito de acessar.
