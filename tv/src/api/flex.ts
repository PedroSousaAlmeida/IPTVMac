/**
 * Leitura tolerante do JSON do Xtream. Servidores mandam `"42"` ou `42`, `null`, `""`, `[]` no lugar
 * de objeto... Nada aqui lança: campo ruim vira `undefined` e quem chama decide o padrão.
 */

export type JsonRecord = Readonly<Record<string, unknown>>;

export function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Inteiro exato (número inteiro ou string com inteiro). `"7.5"`, `NaN`, `1e400` → undefined. */
export function flexInt(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isSafeInteger(value) ? value : undefined;
  if (typeof value === 'string') {
    const s = value.trim();
    if (!/^[+-]?\d{1,15}$/.test(s)) return undefined;
    const n = Number(s);
    return Number.isSafeInteger(n) ? n : undefined;
  }
  return undefined;
}

/** Número finito (aceita vírgula decimal em string). */
export function flexNumber(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string') {
    const s = value.trim().replace(',', '.');
    if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(s)) return undefined;
    const n = Number(s);
    return Number.isFinite(n) ? n : undefined;
  }
  return undefined;
}

/** String crua (número vira texto: 7 → "7"). */
export function flexString(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return undefined;
}

const EMPTY_TEXT = new Set(['', 'null', 'n/a', 'na', 'none', '-', '0']);

/** Texto limpo ou undefined (vazio, "null", "N/A", "0"...). */
export function text(value: unknown): string | undefined {
  const raw = flexString(value);
  if (raw === undefined) return undefined;
  const s = raw.trim();
  return EMPTY_TEXT.has(s.toLowerCase()) ? undefined : s;
}

/** Id de categoria/guia: string não vazia (número vira texto). */
export function idString(value: unknown): string | undefined {
  const s = flexString(value)?.trim();
  return s && s.toLowerCase() !== 'null' ? s : undefined;
}

/** 1/0, "1"/"0", true/false, "true"/"false". */
export function flexBool(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (typeof value === 'string') {
    const s = value.trim().toLowerCase();
    if (s === '1' || s === 'true' || s === 'yes') return true;
    if (s === '0' || s === 'false' || s === 'no' || s === '') return false;
  }
  return undefined;
}

/** Timestamp unix (s) do servidor → ms. Só valores sensatos. */
export function unixToMs(value: unknown): number | undefined {
  const n = flexNumber(value);
  return n !== undefined && n > 0 && n < 1e11 ? Math.floor(n * 1000) : undefined;
}

/** Nota 0–10; zero vira ausente (servidores usam 0 quando não têm o dado). */
export function rating10(value: unknown): number | undefined {
  const n = flexNumber(value);
  return n !== undefined && n > 0 ? Math.min(n, 10) : undefined;
}

/** Extensão de arquivo segura para o path do stream: só ASCII alfanumérico, minúscula. */
export function safeExt(value: unknown): string | undefined {
  const s = flexString(value)?.trim().toLowerCase();
  return s && /^[a-z0-9]{1,10}$/.test(s) ? s : undefined;
}

function absoluteHttp(raw: string): string | undefined {
  if (!/^https?:\/\//i.test(raw)) return undefined;
  try {
    const url = new URL(raw);
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}

/** URL de imagem: absoluta http(s) ou caminho do TMDB ("/abc.jpg"). Nada de `file://`. */
export function imageUrl(value: unknown, tmdbSize = 'w780'): string | undefined {
  const s = text(value);
  if (!s) return undefined;
  if (s.startsWith('/') && !s.startsWith('//')) {
    return `https://image.tmdb.org/t/p/${tmdbSize}${s}`;
  }
  return absoluteHttp(s);
}

const TMDB_SIZED = /^(https?:\/\/image\.tmdb\.org\/t\/p\/)(?:original|w\d+)(\/)/i;

/**
 * Capa do TMDB no tamanho da célula (200x300, ~220x330 com o foco): `w342`. Vale também para URL
 * absoluta que o servidor mandou como `/original/` ou `w780` (decodificada, pesaria até 10x mais na
 * RAM da TV). Outras URLs voltam iguais.
 */
export function posterSized(url: string | undefined): string | undefined {
  return url?.replace(TMDB_SIZED, '$1w342$2');
}

/** Logo de canal: só http(s) absoluto. */
export function httpUrl(value: unknown): string | undefined {
  const s = text(value);
  return s ? absoluteHttp(s) : undefined;
}

/** Primeiro ano de 4 dígitos entre 1880 e 2100 ("2019-05-24", "24/05/2019", "2019"). */
export function yearIn(value: unknown): number | undefined {
  const s = text(value);
  if (!s) return undefined;
  const re = /(?:^|\D)(\d{4})(?=\D|$)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s)) !== null) {
    const y = Number(m[1]);
    if (y >= 1880 && y <= 2100) return y;
    re.lastIndex = m.index + 1;
  }
  return undefined;
}

export function validSeconds(value: number | undefined): number | undefined {
  if (value === undefined || !Number.isFinite(value) || value <= 0 || value >= 48 * 3600) {
    return undefined;
  }
  return Math.floor(value);
}

/** "01:47:39", "107:39", "1:47", "1h 47m", "1h 47m 30s", "107 min" ou "107" (minutos). */
export function secondsFromDuration(value: unknown): number | undefined {
  const t = text(value)?.toLowerCase();
  if (!t) return undefined;
  if (t.includes(':')) {
    const parts = t.split(':').map((p) => flexNumber(p));
    if (parts.some((p) => p === undefined)) return undefined;
    const [a = 0, b = 0, c = 0] = parts as number[];
    if (parts.length === 3) return validSeconds(a * 3600 + b * 60 + c);
    // "1:47" é h:min; "107:39" (1ª parte grande) é min:seg.
    if (parts.length === 2) return validSeconds(a < 10 ? a * 3600 + b * 60 : a * 60 + b);
    return undefined;
  }
  // Cada número pega a unidade que vem depois (pulando espaços). Sem unidade conta como minutos.
  const re = /(\d+(?:\.\d+)?)\s*([a-z]*)/g;
  let total = 0;
  let found = false;
  let m: RegExpExecArray | null;
  while ((m = re.exec(t)) !== null) {
    const n = Number(m[1]);
    const unit = (m[2] ?? '').charAt(0);
    found = true;
    total += unit === 'h' ? n * 3600 : unit === 's' ? n : n * 60;
  }
  return found ? validSeconds(total) : undefined;
}

/** Primeiro valor com o qual `read` dá algo, na ordem das chaves. */
export function firstOf<T>(
  obj: JsonRecord,
  keys: readonly string[],
  read: (v: unknown) => T | undefined,
): T | undefined {
  for (const key of keys) {
    const v = read(obj[key]);
    if (v !== undefined) return v;
  }
  return undefined;
}

/** `backdrop_path` vem como array, string ou null. Primeira URL válida. */
export function firstImage(value: unknown, tmdbSize = 'w1280'): string | undefined {
  const list: unknown[] = Array.isArray(value) ? value : [value];
  for (const item of list) {
    const url = imageUrl(item, tmdbSize);
    if (url) return url;
  }
  return undefined;
}

/** Aceita só o id do vídeo ou uma URL do próprio YouTube; devolve o link canônico. */
export function trailerUrl(value: unknown): string | undefined {
  const s = text(value);
  if (!s) return undefined;
  const allowed = (id: string | null | undefined): id is string =>
    !!id && /^[A-Za-z0-9_-]{6,20}$/.test(id);
  if (allowed(s)) return `https://www.youtube.com/watch?v=${s}`;
  let url: URL;
  try {
    url = new URL(s);
  } catch {
    return undefined;
  }
  const host = url.hostname.toLowerCase();
  let id: string | null | undefined;
  if (host === 'youtu.be') id = url.pathname.split('/').filter(Boolean)[0];
  else if (host === 'youtube.com' || host.endsWith('.youtube.com')) id = url.searchParams.get('v');
  return allowed(id) ? `https://www.youtube.com/watch?v=${id}` : undefined;
}
