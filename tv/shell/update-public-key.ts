/**
 * Chave pública ECDSA P-256 que confere o manifest de atualização (base64 do ponto não
 * comprimido, 65 bytes). Gerada por `npm run update:keys`, que reescreve este arquivo; a chave
 * privada fica fora do repositório (segredo `TV_UPDATE_SIGNING_KEY` do GitHub Actions).
 *
 * `null` = atualização automática desligada: a casca roda só a versão de fábrica.
 * Trocar a chave exige instalar um .wgt novo (a casca antiga só confia na chave antiga).
 */
export const UPDATE_PUBLIC_KEY: string | null =
  'BIv+dG82QHqyq8qxNZZAwM2uZlitsgN2nvkESkrCENLmFXOWO4lSBX1xyJzmJUyY+gfToG6VT/TEjn00UDXuYhQ=';
