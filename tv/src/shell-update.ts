import { useEffect, useSyncExternalStore } from 'react';
import type { PendingUpdate, ShellBridge, UpdateCheckResult } from '../shell/contract';
import { Observable } from './data/observable';
import { createLegacyShellDb, LegacyHold, type LegacyShellDb } from './legacy-shell-hold';

/**
 * Atualização com aviso: a versão nova é baixada em segundo plano e só roda com o OK do usuário.
 * Este estado diz ao app quando perguntar ("Nova versão disponível") e guarda o resultado de
 * "Procurar atualização" da aba Conta. Dois caminhos, escolhidos pela casca instalada:
 * - **casca 2+**: a própria casca segura a versão e expõe a ponte (`pendingUpdate`...);
 * - **casca 1** (TVs instaladas antes, sem reinstalar): o app segura a versão no IndexedDB da
 *   casca (`legacy-shell-hold.ts`). Qualquer erro aí volta ao comportamento antigo.
 * Sem casca (`npm run dev`): nada a perguntar.
 */
export type CheckOutcome = UpdateCheckResult | 'shell-checks';

export interface ShellUpdateState {
  /** Há como perguntar (casca 2+, ou casca 1 com o app segurando). */
  readonly supported: boolean;
  /** "Procurar atualização" força a busca (só casca 2+; a casca 1 procura sozinha ao abrir). */
  readonly canCheck: boolean;
  /** Versão rodando, para a aba Conta. */
  readonly current: string;
  /** Versão esperando o OK; null quando não há ou o usuário disse "Depois". */
  readonly offer: PendingUpdate | null;
  readonly checking: boolean;
  /** Último "Procurar atualização" desta abertura. */
  readonly lastCheck: CheckOutcome | null;
  /** "Atualizar agora" já foi pedido: a página vai recarregar. */
  readonly applying: boolean;
}

/** O que o estado precisa de quem segura a versão (casca 2 ou o app sobre a casca 1). */
export interface UpdateBackend {
  readonly canCheck: boolean;
  /** Versão a oferecer (já descontado o "Depois"). */
  pending(): Promise<PendingUpdate | null>;
  apply(offer: PendingUpdate): Promise<void>;
  postpone(): void;
  check(): Promise<CheckOutcome>;
  /** Avisa quando pode ter aparecido versão nova. Devolve como parar. */
  watch(cb: () => void): () => void;
}

type UpdateBridge = Required<
  Pick<
    ShellBridge,
    'pendingUpdate' | 'applyUpdate' | 'postponeUpdate' | 'checkUpdate' | 'onUpdateAvailable'
  >
>;

function updateBridge(bridge: ShellBridge | undefined): UpdateBridge | null {
  if (
    !bridge ||
    typeof bridge.pendingUpdate !== 'function' ||
    typeof bridge.applyUpdate !== 'function' ||
    typeof bridge.postponeUpdate !== 'function' ||
    typeof bridge.checkUpdate !== 'function' ||
    typeof bridge.onUpdateAvailable !== 'function'
  ) {
    return null;
  }
  return bridge as UpdateBridge;
}

/** Casca 2+: tudo pela ponte. */
export function bridgeBackend(bridge: UpdateBridge): UpdateBackend {
  return {
    canCheck: true,
    pending: () => Promise.resolve(copy(bridge.pendingUpdate())),
    apply: () => {
      bridge.applyUpdate();
      return Promise.resolve();
    },
    postpone: () => {
      bridge.postponeUpdate();
    },
    check: () => bridge.checkUpdate(),
    watch: (cb) => bridge.onUpdateAvailable(cb),
  };
}

/** Intervalo para conferir o banco da casca 1 (ela não avisa quando termina de baixar). */
export const LEGACY_POLL_MS = 4000;

export interface LegacyEnv {
  reload(): void;
  /** Agenda repetição; devolve como parar. */
  every(cb: () => void, ms: number): () => void;
  /** Volta ao app (a casca 1 procura versão nova ao voltar depois de horas fora). */
  onVisible(cb: () => void): () => void;
}

const browserEnv = (): LegacyEnv => ({
  reload: () => {
    window.location.reload();
  },
  every: (cb, ms) => {
    const id = setInterval(cb, ms);
    return () => {
      clearInterval(id);
    };
  },
  onVisible: (cb) => {
    const h = () => {
      if (!document.hidden) cb();
    };
    document.addEventListener('visibilitychange', h);
    return () => {
      document.removeEventListener('visibilitychange', h);
    };
  },
});

/**
 * Casca 1: o app segura a versão baixada (ver `legacy-shell-hold.ts`) e confere o banco a cada
 * poucos segundos, porque a casca 1 baixa 5 s depois do "pronto" e não avisa ninguém.
 * "Depois" vale até recarregar (na próxima abertura pergunta de novo).
 */
export function legacyBackend(hold: LegacyHold, env: LegacyEnv): UpdateBackend {
  let postponed = false;
  return {
    canCheck: false,
    async pending() {
      const offer = await hold.sync();
      return postponed ? null : offer;
    },
    async apply(offer) {
      if (await hold.approve(offer)) env.reload();
    },
    postpone: () => {
      postponed = true;
    },
    async check() {
      postponed = false;
      return (await hold.sync()) ? 'available' : 'shell-checks';
    },
    watch(cb) {
      const stopTimer = env.every(cb, LEGACY_POLL_MS);
      const stopVisible = env.onVisible(cb);
      return () => {
        stopTimer();
        stopVisible();
      };
    },
  };
}

/** Escolhe o caminho pela casca instalada. */
export function backendFor(
  bridge: ShellBridge | undefined,
  legacy: { db: () => LegacyShellDb; env: () => LegacyEnv } = {
    db: createLegacyShellDb,
    env: browserEnv,
  },
): UpdateBackend | null {
  if (!bridge) return null;
  const ub = updateBridge(bridge);
  if (ub) return bridgeBackend(ub);
  if (bridge.shellVersion !== 1) return null;
  try {
    return legacyBackend(new LegacyHold(legacy.db(), bridge.release.id), legacy.env());
  } catch {
    // Versão em uso ilegível ou sem IndexedDB: comportamento antigo (atualiza sozinha).
    return null;
  }
}

function copy(p: PendingUpdate | null): PendingUpdate | null {
  return p ? { version: p.version, build: p.build } : null;
}

/** "0.2.0+57" → "0.2.0 (build 57)". */
export function formatRelease(version: string, build: number): string {
  return `${version} (build ${build})`;
}

export function describeRelease(id: string | undefined): string {
  if (!id) return 'Desenvolvimento';
  const [version = id, build] = id.split('+');
  const n = Number(build);
  return build !== undefined && Number.isInteger(n) ? formatRelease(version, n) : version;
}

/** Texto do resultado de "Procurar atualização" (null: nada a dizer). */
export function checkMessage(result: CheckOutcome | null): string | null {
  switch (result) {
    case 'up-to-date':
      return 'Você já está na versão mais nova.';
    case 'offline':
      return 'Sem internet para procurar agora. Tente de novo mais tarde.';
    case 'failed':
      return 'Não deu para baixar a versão nova. Tente de novo mais tarde.';
    case 'disabled':
      return 'A atualização está desligada neste aparelho.';
    case 'shell-checks':
      return 'Nenhuma versão nova baixada. A TV procura sozinha cada vez que o app abre.';
    default:
      return null;
  }
}

export class ShellUpdateStore extends Observable<ShellUpdateState> {
  private unwatch: (() => void) | null = null;
  private refreshing = false;
  private again = false;

  constructor(
    private readonly backend: UpdateBackend | null,
    currentId: string | undefined,
  ) {
    super({
      supported: backend !== null,
      canCheck: backend?.canCheck ?? false,
      current: describeRelease(currentId),
      offer: null,
      checking: false,
      lastCheck: null,
      applying: false,
    });
  }

  /** Começa a ouvir (download terminou com o app aberto) e confere já. */
  start(): void {
    if (!this.backend || this.unwatch) return;
    this.unwatch = this.backend.watch(() => {
      void this.refresh();
    });
    void this.refresh();
  }

  stop(): void {
    this.unwatch?.();
    this.unwatch = null;
  }

  /** Relê a versão a oferecer (uma leitura por vez; pedido no meio vira mais uma no fim). */
  async refresh(): Promise<void> {
    if (!this.backend) return;
    if (this.refreshing) {
      this.again = true;
      return;
    }
    this.refreshing = true;
    try {
      let more = true;
      while (more) {
        this.again = false;
        const offer = await this.readPending();
        const s = this.getSnapshot();
        if (!s.applying && !sameOffer(offer, s.offer)) this.setState({ ...s, offer });
        more = this.again;
      }
    } finally {
      this.refreshing = false;
    }
  }

  private async readPending(): Promise<PendingUpdate | null> {
    try {
      return (await this.backend?.pending()) ?? null;
    } catch {
      return null;
    }
  }

  readonly apply = (): void => {
    const s = this.getSnapshot();
    const backend = this.backend;
    if (!backend || !s.offer || s.applying) return;
    this.setState({ ...s, applying: true });
    backend.apply(s.offer).then(
      () => undefined,
      () => undefined,
    );
  };

  readonly postpone = (): void => {
    if (!this.backend) return;
    this.backend.postpone();
    this.setState({ ...this.getSnapshot(), offer: null });
  };

  /** "Procurar atualização": achou versão nova, `offer` volta a aparecer (mesmo depois de "Depois"). */
  readonly check = async (): Promise<void> => {
    const backend = this.backend;
    if (!backend || this.getSnapshot().checking) return;
    this.setState({ ...this.getSnapshot(), checking: true, lastCheck: null });
    let result: CheckOutcome;
    try {
      result = await backend.check();
    } catch {
      result = 'failed';
    }
    const offer = await this.readPending();
    this.setState({ ...this.getSnapshot(), checking: false, lastCheck: result, offer });
  };
}

function sameOffer(a: PendingUpdate | null, b: PendingUpdate | null): boolean {
  return a === b || (a !== null && b !== null && a.version === b.version && a.build === b.build);
}

let store: ShellUpdateStore | null = null;

/** Estado único do app (a ponte é uma só por abertura). */
export function shellUpdates(): ShellUpdateStore {
  if (!store) {
    const bridge = typeof window === 'undefined' ? undefined : window.iptvShell;
    store = new ShellUpdateStore(backendFor(bridge), bridge?.release.id);
  }
  return store;
}

export function useShellUpdate(): ShellUpdateState & {
  apply: () => void;
  postpone: () => void;
  check: () => Promise<void>;
} {
  const s = shellUpdates();
  useEffect(() => {
    s.start();
    return () => {
      s.stop();
    };
  }, [s]);
  const state = useSyncExternalStore(s.subscribe, s.getSnapshot);
  return { ...state, apply: s.apply, postpone: s.postpone, check: s.check };
}
