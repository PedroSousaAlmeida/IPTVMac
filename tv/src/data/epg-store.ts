import { isAborted } from '../api/errors';
import { nowNext } from '../api/decoders';
import type { EpgEntry, LiveChannel } from '../api/types';
import type { XtreamClient } from '../api/xtream-client';

export interface NowNext {
  now?: EpgEntry;
  next?: EpgEntry;
}

interface Entry {
  entries: EpgEntry[];
  fetchedAt: number;
}

interface Waiter {
  resolve: (value: NowNext) => void;
  signal: AbortSignal | undefined;
  onAbort: () => void;
}

interface Job {
  channelId: number;
  waiters: Waiter[];
  controller: AbortController;
  running: boolean;
}

export interface EpgOptions {
  maxConcurrent?: number;
  ttlMs?: number;
  retryAfterMs?: number;
  maxChannels?: number;
  programsPerChannel?: number;
  now?: () => number;
}

/**
 * Guia curto (`get_short_epg`) só para os canais visíveis: no máximo 4 chamadas ao mesmo tempo,
 * pedido mais recente primeiro (a lista rolou: o que está na tela agora importa mais), cancelado
 * quando ninguém mais espera. Cache de 5 min por canal (renovado se o último programa acabou),
 * 60 s de espera depois de falha, até 1.500 canais em memória. Falha vira `{}`: nunca rejeita.
 */
export class EpgStore {
  private client: XtreamClient | null = null;
  private readonly cache = new Map<number, Entry>();
  private readonly failedAt = new Map<number, number>();
  private readonly jobs = new Map<number, Job>();
  /** Fila LIFO dos que esperam vaga. */
  private queue: number[] = [];
  private running = 0;
  private readonly opts: Required<EpgOptions>;

  constructor(options: EpgOptions = {}) {
    this.opts = {
      maxConcurrent: 4,
      ttlMs: 5 * 60_000,
      retryAfterMs: 60_000,
      maxChannels: 1500,
      programsPerChannel: 6,
      now: Date.now,
      ...options,
    };
  }

  setClient(client: XtreamClient | null): void {
    if (client === this.client) return;
    this.client = client;
    this.cache.clear();
    this.failedAt.clear();
    for (const job of Array.from(this.jobs.values())) {
      job.controller.abort();
      this.finish(job);
    }
    this.queue = [];
  }

  /** O que está em cache agora (sem rede), para pintar a linha sem esperar. */
  peek(channelId: number): NowNext | undefined {
    const hit = this.cache.get(channelId);
    return hit ? nowNext(hit.entries, this.opts.now()) : undefined;
  }

  /** Aceita o canal ou o id (o guia do Xtream é pedido pelo `stream_id`). */
  readonly getShortEpg = (
    channel: LiveChannel | number,
    signal?: AbortSignal,
  ): Promise<NowNext> => {
    const channelId = typeof channel === 'number' ? channel : channel.id;
    const now = this.opts.now();
    const hit = this.cache.get(channelId);
    if (hit && this.fresh(hit, now)) return Promise.resolve(nowNext(hit.entries, now));
    const failed = this.failedAt.get(channelId);
    if (
      !this.client ||
      signal?.aborted ||
      (failed !== undefined && now - failed < this.opts.retryAfterMs)
    ) {
      return Promise.resolve(hit ? nowNext(hit.entries, now) : {});
    }
    return new Promise<NowNext>((resolve) => {
      let job = this.jobs.get(channelId);
      if (!job) {
        job = { channelId, waiters: [], controller: new AbortController(), running: false };
        this.jobs.set(channelId, job);
      }
      const theJob = job;
      const waiter: Waiter = {
        resolve,
        signal,
        onAbort: () => {
          this.dropWaiter(theJob, waiter);
        },
      };
      signal?.addEventListener('abort', waiter.onAbort);
      job.waiters.push(waiter);
      if (!job.running) {
        // Mais recente primeiro: sobe para o topo da pilha.
        this.queue = this.queue.filter((id) => id !== channelId);
        this.queue.push(channelId);
      }
      this.schedulePump();
    });
  };

  private fresh(entry: Entry, now: number): boolean {
    if (now - entry.fetchedAt >= this.opts.ttlMs) return false;
    const last = entry.entries[entry.entries.length - 1];
    return !last || last.end > now;
  }

  private dropWaiter(job: Job, waiter: Waiter): void {
    const i = job.waiters.indexOf(waiter);
    if (i === -1) return;
    job.waiters.splice(i, 1);
    waiter.resolve({});
    if (job.waiters.length === 0) {
      // Ninguém mais quer: cancela (na fila ou em andamento).
      job.controller.abort();
      this.queue = this.queue.filter((id) => id !== job.channelId);
      if (!job.running) this.jobs.delete(job.channelId);
    }
  }

  private pumpScheduled = false;

  /** Junta os pedidos do mesmo render antes de escolher: o último pedido sai primeiro. */
  private schedulePump(): void {
    if (this.pumpScheduled) return;
    this.pumpScheduled = true;
    void Promise.resolve().then(() => {
      this.pumpScheduled = false;
      this.pump();
    });
  }

  private pump(): void {
    while (this.running < this.opts.maxConcurrent && this.queue.length > 0) {
      const channelId = this.queue.pop();
      if (channelId === undefined) break;
      const job = this.jobs.get(channelId);
      if (!job || job.running) continue;
      void this.run(job);
    }
  }

  private async run(job: Job): Promise<void> {
    const client = this.client;
    if (!client) {
      this.finish(job);
      return;
    }
    job.running = true;
    this.running++;
    try {
      const entries = await client.shortEpg(
        job.channelId,
        this.opts.programsPerChannel,
        job.controller.signal,
      );
      if (this.client === client) {
        this.cache.delete(job.channelId);
        this.cache.set(job.channelId, { entries, fetchedAt: this.opts.now() });
        this.failedAt.delete(job.channelId);
        this.trim();
      }
    } catch (error) {
      if (!isAborted(error) && this.client === client) {
        this.failedAt.set(job.channelId, this.opts.now());
      }
    } finally {
      this.running--;
      if (this.client === client) this.finish(job);
      this.pump();
    }
  }

  /** Responde todos que esperam com o que houver em cache (dado velho é melhor que nada). */
  private finish(job: Job): void {
    if (this.jobs.get(job.channelId) === job) this.jobs.delete(job.channelId);
    const result = nowNext(this.cache.get(job.channelId)?.entries ?? [], this.opts.now());
    for (const w of job.waiters) {
      w.signal?.removeEventListener('abort', w.onAbort);
      w.resolve(result);
    }
    job.waiters = [];
  }

  /** Passou do teto: tira os mais antigos (Map mantém ordem de inserção). */
  private trim(): void {
    const excess = this.cache.size - this.opts.maxChannels;
    if (excess <= 0) return;
    const keys = this.cache.keys();
    for (let i = 0; i < excess; i++) {
      const k = keys.next();
      if (k.done) break;
      this.cache.delete(k.value);
    }
  }
}
