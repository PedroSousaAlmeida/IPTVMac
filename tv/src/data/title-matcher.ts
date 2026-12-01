import { searchKey, type CatalogItem } from './search';

/**
 * Comparação de títulos entre provedores ("Tentar em outra lista"), igual ao `TitleMatcher` do Mac
 * (`Sources/IPTVMac/Services/AlternativeFinder.swift`): sem acento/maiúsculas, sem ano, sem selos de
 * qualidade/idioma ("4K", "FHD", "Dublado"...), sem prefixo de país ("BR | ") e sem pontuação.
 * Ids não valem entre provedores: só o texto do catálogo.
 */
export interface TitleKey {
  title: string;
  /** Ano entre parênteses/colchetes ou depois de um traço no fim: "Duna (2021)", "Duna - 2021". */
  year: number | null;
}

/** Selos que não fazem parte do título. */
const TAGS: ReadonlySet<string> = new Set([
  '4k', '8k', 'uhd', 'fhd', 'hd', 'sd', 'hq', 'lq', '2160p', '1080p', '720p', '480p', '360p',
  'hdr', 'hdr10', 'dv', 'hevc', 'h264', 'h265', 'x264', 'x265', '10bit', '60fps', '3d',
  'dublado', 'dub', 'legendado', 'leg', 'dual', 'audio', 'nacional', 'multi', 'subbed', 'dubbed',
  'webrip', 'webdl', 'bluray', 'brrip', 'bdrip', 'dvdrip', 'hdrip', 'hdtv', 'cam', 'remux',
]); // prettier-ignore

/** Prefixos de país/idioma que provedores põem antes do nome ("BR | Título", "PT: Título"). */
const PREFIX =
  /^\s*(?:\[[^\]]*\]|\|[^|]*\||(?:pt|br|ptbr|pt-br|en|us|uk|es|fr|it|de|lat|latino|vod)\s*[|:\-–])\s*/u;
const BRACKET_YEAR = /[([]\s*((?:19|20)\d{2})\s*[)\]]/gu;
const DASH_YEAR = /\s[-–]\s*((?:19|20)\d{2})\s*$/u;
const BRACKETS = /[([][^)\]]*[)\]]/gu;
const NOT_WORD = /[^\p{L}\p{N}]+/gu;

/** Minúsculo, sem acento, largura normal (o `folding` do Mac). */
function fold(text: string): string {
  return text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
}

export function titleKey(name: string): TitleKey {
  let text = fold(name);
  // Prefixos podem vir encadeados ("[VOD] BR | ").
  for (let i = 0; i < 3; i++) {
    const replaced = text.replace(PREFIX, '');
    if (replaced === text) break;
    text = replaced;
  }
  let year: number | null = null;
  const bracketed = [...text.matchAll(BRACKET_YEAR)].at(-1);
  if (bracketed?.[1] !== undefined) {
    year = Number(bracketed[1]);
    text = `${text.slice(0, bracketed.index)} ${text.slice(bracketed.index + bracketed[0].length)}`;
  } else {
    const dashed = DASH_YEAR.exec(text);
    if (dashed?.[1] !== undefined) {
      year = Number(dashed[1]);
      text = `${text.slice(0, dashed.index)} `;
    }
  }
  const tokens = text
    .replace(BRACKETS, ' ')
    .replace(NOT_WORD, ' ')
    .split(' ')
    .filter((t) => t !== '' && !TAGS.has(t));
  return { title: tokens.join(' '), year };
}

/**
 * Quão bem dois títulos casam (0 = não casam). Mesmo título e mesmo ano > mesmo título sem ano dos
 * dois lados > mesmo título com ano de um lado só > "duna 2021" × "Duna (2021)". Anos diferentes
 * não casam (remake não é o mesmo filme). Ano solto no fim fica no título ("Blade Runner 2049").
 */
export function matchScore(a: TitleKey, b: TitleKey): number {
  if (a.title === '' || b.title === '') return 0;
  if (a.title === b.title) {
    if (a.year !== null && b.year !== null) return a.year === b.year ? 4 : 0;
    return a.year === null && b.year === null ? 3 : 2;
  }
  if (b.year !== null && a.year === null && a.title === `${b.title} ${b.year}`) return 1;
  if (a.year !== null && b.year === null && b.title === `${a.title} ${a.year}`) return 1;
  return 0;
}

export function titlesMatch(a: TitleKey, b: TitleKey): boolean {
  return matchScore(a, b) > 0;
}

/**
 * Itens do catálogo com o mesmo título, melhor correspondência primeiro (empate: ordem do
 * catálogo). Filtro barato antes (a primeira palavra tem que aparecer no nome), para 20k itens não
 * passarem todos pelas expressões regulares.
 */
export function titleCandidates<T extends CatalogItem>(title: string, items: readonly T[]): T[] {
  const target = titleKey(title);
  const first = target.title.split(' ')[0];
  if (!first) return [];
  const scored: { item: T; score: number; order: number }[] = [];
  items.forEach((item, order) => {
    if (!searchKey(item).includes(first)) return;
    const score = matchScore(titleKey(item.name), target);
    if (score > 0) scored.push({ item, score, order });
  });
  scored.sort((x, y) => y.score - x.score || x.order - y.order);
  return scored.map((s) => s.item);
}
