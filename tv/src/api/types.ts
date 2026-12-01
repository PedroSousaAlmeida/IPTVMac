/** Conta Xtream. `server` é o endereço base normalizado (sem barra final), ex. `http://host:8080`. */
export interface Credentials {
  server: string;
  username: string;
  password: string;
}

export type MediaKind = 'movie' | 'series' | 'live';

export interface Category {
  id: string;
  name: string;
}

export interface Movie {
  id: number;
  name: string;
  posterUrl?: string;
  /** Nota 0–10 (zero vira ausente). */
  rating?: number;
  /** Quando entrou no servidor, em ms. */
  added?: number;
  categoryId?: string;
  /** Extensão do arquivo, só alfanumérica (padrão `mp4`). */
  ext: string;
  /** Gênero, quando o servidor manda em `get_vod_streams` (muitos não mandam). */
  genre?: string;
}

export interface Series {
  id: number;
  name: string;
  posterUrl?: string;
  rating?: number;
  /** `last_modified` em ms (episódio novo). Usado em "Recentes". */
  added?: number;
  categoryId?: string;
  plot?: string;
  genre?: string;
  year?: number;
  backdropUrl?: string;
}

export interface MovieInfo {
  plot?: string;
  cast?: string;
  director?: string;
  genre?: string;
  /** Data como o servidor mandou (texto livre). */
  releaseDate?: string;
  /** Ano validado (1880–2100). */
  year?: number;
  /** Duração validada (até 48h). */
  durationSecs?: number;
  rating?: number;
  backdropUrl?: string;
  coverUrl?: string;
  /** Só link do YouTube montado a partir do id. */
  trailerUrl?: string;
}

export interface Episode {
  id: number;
  season: number;
  episode: number;
  /** Título limpo (sem o prefixo "Série - S01E03 - "). */
  title: string;
  ext: string;
  durationSecs?: number;
  plot?: string;
  thumbUrl?: string;
  rating?: number;
}

export interface Season {
  number: number;
  /** "Temporada N", "Especiais" ou o nome do servidor quando diz algo além do número. */
  name: string;
  coverUrl?: string;
}

export interface SeriesInfo {
  info: MovieInfo;
  /** Só temporadas com episódio, em ordem; especiais (0) por último. */
  seasons: Season[];
  /** Todos os episódios em ordem de exibição (temporada, número). */
  episodes: Episode[];
}

export interface LiveChannel {
  id: number;
  number?: number;
  name: string;
  logoUrl?: string;
  categoryId?: string;
  epgId?: string;
  hasArchive: boolean;
}

export interface EpgEntry {
  title: string;
  description?: string;
  /** ms */
  start: number;
  /** ms */
  end: number;
}

export interface AccountInfo {
  /** Ex.: "Active". */
  status?: string;
  /** ms */
  expiresAt?: number;
  isTrial?: boolean;
  activeConnections?: number;
  maxConnections?: number;
}
