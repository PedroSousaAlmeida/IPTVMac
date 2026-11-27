# IPTVMac

App nativo de IPTV para macOS, feito em SwiftUI. Foco: **filmes (VOD) de servidores Xtream Codes**, rodando liso mesmo com dezenas de milhares de títulos.

## Recursos

- Login colando o link M3U (`get.php?username=…&password=…`) ou o endereço do servidor; credenciais guardadas no Keychain
- Catálogo completo baixado uma vez, com cache em disco: o app abre na hora e atualiza em background
- Categorias com contagem, busca instantânea (ignora acento e maiúsculas), ordenação por recentes, nome ou nota
- Grade de capas com cache e redimensionamento de imagem
- Player nativo (AVKit) para MP4/HLS, com tela cheia e PiP; MKV/AVI abrem no [IINA](https://iina.io)

## Requisitos

- macOS 14+
- Swift 6 (Command Line Tools bastam; Xcode só para rodar os testes)

## Rodando

```bash
./scripts/bundle.sh       # gera build/IPTVMac.app
open build/IPTVMac.app
```

## Estrutura e decisões

- `CLAUDE.md`: stack, estrutura, regras de desempenho e segurança
- `docs/DECISOES.md`: decisões do projeto e o porquê

## Aviso

Este app é só um player. Ele não fornece nenhum conteúdo, lista ou servidor: use com um provedor que você tenha o direito de acessar.
