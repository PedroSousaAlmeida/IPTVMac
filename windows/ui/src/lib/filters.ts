import type { Category, Movie, Series } from '@tv/api';
import { normalizeSearch } from '@tv/data';

/**
 * Filtros de Filmes e Séries: Plataforma (das categorias do servidor) e Gênero (do campo `genre`
 * ou, sem ele, das categorias que são gêneros). Tudo puro: o índice é calculado uma vez por
 * catálogo (cache por array) e o filtro é um passe linear junto com a busca e a ordem.
 */

// ---------- Plataformas ----------

export interface Platform {
  id: string;
  label: string;
  /** Cor de marca discreta (ponto no chip). */
  color: string;
}

const PLATFORMS: readonly (readonly [RegExp, Platform])[] = [
  [/netflix/, { id: 'netflix', label: 'Netflix', color: '#e50914' }],
  [/prime|amazon/, { id: 'prime', label: 'Prime Video', color: '#1a98ff' }],
  [/disney/, { id: 'disney', label: 'Disney+', color: '#3b6cf6' }],
  [/apple/, { id: 'apple', label: 'Apple TV+', color: '#b9bec2' }],
  [/globo ?play/, { id: 'globoplay', label: 'Globoplay', color: '#fb2c4b' }],
  [/\bhbo\b|^max\b|\bhbo ?max\b/, { id: 'max', label: 'Max', color: '#6b4cff' }],
  [/paramount/, { id: 'paramount', label: 'Paramount+', color: '#2f7bff' }],
  [/^star ?(\+|plus)|\bstar ?\+/, { id: 'star', label: 'Star+', color: '#d13ab8' }],
  [/discovery/, { id: 'discovery', label: 'Discovery+', color: '#3a8ee6' }],
  [/crunchyroll/, { id: 'crunchyroll', label: 'Crunchyroll', color: '#f47521' }],
  [/brasil paralelo/, { id: 'brasil-paralelo', label: 'Brasil Paralelo', color: '#d9a321' }],
  [/pluto/, { id: 'pluto', label: 'Pluto TV', color: '#f5d300' }],
  [/telecine/, { id: 'telecine', label: 'Telecine', color: '#e3262f' }],
  [/\bmubi\b/, { id: 'mubi', label: 'MUBI', color: '#cfcfcf' }],
  [/looke/, { id: 'looke', label: 'Looke', color: '#ff4f5e' }],
  [/univer/, { id: 'univer', label: 'Univer', color: '#ff7a00' }],
  [/lionsgate|starz/, { id: 'lionsgate', label: 'Lionsgate+', color: '#9aa4ad' }],
];

/** Plataforma de streaming pelo nome da categoria ("AMAZON PRIME VIDEO" → Prime Video). */
export function platformOf(categoryName: string): Platform | null {
  const key = normalizeSearch(categoryName);
  for (const [re, p] of PLATFORMS) if (re.test(key)) return p;
  return null;
}

const WORD_FIX: Readonly<Record<string, string>> = {
  series: 'Séries',
  serie: 'Série',
  tv: 'TV',
  hd: 'HD',
  fhd: 'FHD',
  uhd: 'UHD',
  '4k': '4K',
  e: 'e',
  de: 'de',
  do: 'do',
  da: 'da',
  dos: 'dos',
  das: 'das',
  animes: 'Animes',
  lancamentos: 'Lançamentos',
  documentarios: 'Documentários',
  infantis: 'Infantis',
  classicos: 'Clássicos',
};

/** "SERIES TV" → "Séries TV", "DORAMA" → "Dorama". Nome já bem escrito fica como está. */
export function prettyCategory(name: string): string {
  const trimmed = name.trim().replace(/\s+/g, ' ');
  if (trimmed !== trimmed.toUpperCase()) return trimmed;
  return trimmed
    .split(' ')
    .map((word, i) => {
      const fixed = WORD_FIX[normalizeSearch(word)];
      if (fixed) return i === 0 ? fixed.charAt(0).toUpperCase() + fixed.slice(1) : fixed;
      const lower = word.toLocaleLowerCase('pt-BR');
      return lower.charAt(0).toLocaleUpperCase('pt-BR') + lower.slice(1);
    })
    .join(' ');
}

// ---------- Gêneros ----------

/** Chave normalizada (sem acento, minúscula) → nome em português. */
const GENRES: Readonly<Record<string, string>> = {
  action: 'Ação',
  acao: 'Ação',
  adventure: 'Aventura',
  aventura: 'Aventura',
  comedy: 'Comédia',
  comedia: 'Comédia',
  comedias: 'Comédia',
  war: 'Guerra',
  guerra: 'Guerra',
  politics: 'Política',
  politica: 'Política',
  mystery: 'Mistério',
  misterio: 'Mistério',
  family: 'Família',
  familia: 'Família',
  animation: 'Animação',
  animacao: 'Animação',
  animacoes: 'Animação',
  anime: 'Anime',
  animes: 'Anime',
  documentary: 'Documentário',
  documentario: 'Documentário',
  documentarios: 'Documentário',
  fantasy: 'Fantasia',
  fantasia: 'Fantasia',
  'sci-fi': 'Ficção científica',
  scifi: 'Ficção científica',
  'science fiction': 'Ficção científica',
  'ficcao cientifica': 'Ficção científica',
  ficcao: 'Ficção científica',
  kids: 'Infantil',
  infantil: 'Infantil',
  infantis: 'Infantil',
  soap: 'Novela',
  novela: 'Novela',
  novelas: 'Novela',
  reality: 'Reality',
  reatlity: 'Reality',
  'reality show': 'Reality',
  talk: 'Talk show',
  'talk show': 'Talk show',
  news: 'Notícias',
  noticias: 'Notícias',
  western: 'Faroeste',
  faroeste: 'Faroeste',
  crime: 'Crime',
  policial: 'Crime',
  drama: 'Drama',
  dramas: 'Drama',
  romance: 'Romance',
  romantico: 'Romance',
  suspense: 'Suspense',
  thriller: 'Suspense',
  terror: 'Terror',
  horror: 'Terror',
  history: 'História',
  historia: 'História',
  historico: 'História',
  music: 'Música',
  musica: 'Música',
  musical: 'Música',
  musicais: 'Música',
  biography: 'Biografia',
  biografia: 'Biografia',
  sport: 'Esporte',
  sports: 'Esporte',
  esporte: 'Esporte',
  esportes: 'Esporte',
  'tv movie': 'Filme para TV',
  'cinema tv': 'Filme para TV',
  dorama: 'Dorama',
  doramas: 'Dorama',
  religioso: 'Religioso',
  gospel: 'Religioso',
  nacional: 'Nacional',
  nacionais: 'Nacional',
};

const JUNK = new Set(['', 'n/a', 'na', 'null', 'none', 'outros', 'other', 'geral', '-']);

/** Um pedaço de gênero → nome em PT; `known` diz se estava na tabela. */
export function normalizeGenre(token: string): { name: string; known: boolean } | null {
  const key = normalizeSearch(token).replace(/[.!]/g, '').trim();
  if (JUNK.has(key) || key.length < 2) return null;
  const known = GENRES[key];
  if (known) return { name: known, known: true };
  const clean = token.trim().replace(/\s+/g, ' ');
  return { name: clean.charAt(0).toLocaleUpperCase('pt-BR') + clean.slice(1), known: false };
}

/** "Sci-Fi & Fantasy, Drama/Comédia" → ["Ficção científica", "Fantasia", "Drama", "Comédia"]. */
export function splitGenres(raw: string | undefined, onlyKnown = false): string[] {
  if (!raw) return [];
  const out: string[] = [];
  for (const part of raw.split(/\s*(?:&|\/|,|;|\||\+| e | and )\s*/i)) {
    const g = normalizeGenre(part);
    if (!g || (onlyKnown && !g.known)) continue;
    if (!out.includes(g.name)) out.push(g.name);
  }
  return out;
}

/** Palavras que enfeitam nome de categoria de filme ("FILMES | AÇÃO 4K" → "AÇÃO"). */
const CATEGORY_NOISE =
  /\b(filmes?|series?|4k|uhd|fhd|hd|sd|dublados?|legendados?|dual|audio|lancamentos?|\d{4})\b/g;

/** Gêneros de uma categoria cujo nome é gênero ("FILMES | TERROR" → ["Terror"]); senão []. */
export function categoryGenres(name: string): string[] {
  const cleaned = normalizeSearch(name)
    .replace(/[|:\-–[\]()]/g, ' ')
    .replace(CATEGORY_NOISE, ' ');
  return splitGenres(cleaned.replace(/\s+/g, ' ').trim(), true);
}

// ---------- Índice ----------

export interface Chip {
  id: string;
  label: string;
  count: number;
  color?: string;
  /** Categorias do servidor que o chip junta (ex.: "NETFLIX" e "NETFLIX 4K"). */
  categoryIds: readonly string[];
}

export interface FilterIndex {
  /** Plataformas primeiro (mais itens antes), depois as demais categorias. */
  platforms: readonly Chip[];
  /** Gêneros do mais frequente para o menos. */
  genres: readonly { name: string; count: number }[];
  /** Gêneros de cada item (id → nomes). */
  genresOf: ReadonlyMap<number, readonly string[]>;
}

type VodItem = Movie | Series;

const cache = new WeakMap<
  readonly VodItem[],
  { categories: readonly Category[]; index: FilterIndex }
>();

/**
 * Índice de plataformas e gêneros do catálogo. Calculado uma vez por array de itens + categorias
 * (o catálogo troca o array inteiro ao atualizar), nunca a cada render ou tecla.
 */
export function buildFilterIndex(
  items: readonly VodItem[],
  categories: readonly Category[],
): FilterIndex {
  const hit = cache.get(items);
  if (hit && hit.categories === categories) return hit.index;

  const categoryCount = new Map<string, number>();
  let withGenre = 0;
  for (const item of items) {
    if (item.genre) withGenre++;
    if (item.categoryId)
      categoryCount.set(item.categoryId, (categoryCount.get(item.categoryId) ?? 0) + 1);
  }
  const categoriesAreGenres = withGenre < items.length / 2;
  const genresByCategory = new Map<string, string[]>();
  const platformChips = new Map<string, Chip & { categoryIds: string[] }>();
  const others: Chip[] = [];
  for (const c of categories) {
    const count = categoryCount.get(c.id) ?? 0;
    if (count === 0) continue;
    const platform = platformOf(c.name);
    if (platform) {
      const chip = platformChips.get(platform.id);
      if (chip) {
        chip.count += count;
        chip.categoryIds.push(c.id);
      } else {
        platformChips.set(platform.id, { ...platform, count, categoryIds: [c.id] });
      }
      continue;
    }
    // Com `genre` nos itens (séries), toda categoria fica na fileira de plataforma (Dorama,
    // Novelas...). Sem ele (filmes), categoria que é gênero vira gênero.
    const genres = categoriesAreGenres ? categoryGenres(c.name) : [];
    if (genres.length > 0) {
      // Categoria que é gênero ("AÇÃO"): vai para a fileira de gênero, não para a de plataforma.
      genresByCategory.set(c.id, genres);
      continue;
    }
    others.push({ id: `cat:${c.id}`, label: prettyCategory(c.name), count, categoryIds: [c.id] });
  }
  const platforms = [...[...platformChips.values()].sort((a, b) => b.count - a.count), ...others];

  const genresOf = new Map<number, readonly string[]>();
  const genreCount = new Map<string, number>();
  for (const item of items) {
    const own = splitGenres(item.genre);
    const fromCategory = item.categoryId ? genresByCategory.get(item.categoryId) : undefined;
    const genres = fromCategory ? [...new Set([...own, ...fromCategory])] : own;
    if (genres.length === 0) continue;
    genresOf.set(item.id, genres);
    for (const g of genres) genreCount.set(g, (genreCount.get(g) ?? 0) + 1);
  }
  const genres = [...genreCount.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'pt-BR'));

  const index: FilterIndex = { platforms, genres, genresOf };
  cache.set(items, { categories, index });
  return index;
}

export interface ActiveFilters {
  /** Chip de plataforma/categoria (`Chip.id`) ou null = Todos. */
  platform: string | null;
  /** Nome do gênero ou null = Todos. */
  genre: string | null;
}

export const NO_FILTERS: ActiveFilters = { platform: null, genre: null };

/** Plataforma E gênero, sobre a lista já filtrada pela busca/categoria e ordenada. */
export function applyFilters<T extends VodItem>(
  items: readonly T[],
  filters: ActiveFilters,
  index: FilterIndex,
): readonly T[] {
  if (filters.platform === null && filters.genre === null) return items;
  const chip =
    filters.platform === null ? undefined : index.platforms.find((p) => p.id === filters.platform);
  const categoryIds = chip ? new Set(chip.categoryIds) : null;
  const genre = filters.genre;
  return items.filter((item) => {
    if (categoryIds && (item.categoryId === undefined || !categoryIds.has(item.categoryId)))
      return false;
    if (genre !== null && !(index.genresOf.get(item.id)?.includes(genre) ?? false)) return false;
    return true;
  });
}

/** Quantos gêneros cabem na fileira; o resto vai para "Mais gêneros". */
export const TOP_GENRES = 12;
