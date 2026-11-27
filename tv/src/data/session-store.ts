import { XtreamClient, type ClientOptions } from '../api/xtream-client';
import type { AccountInfo, Credentials } from '../api/types';
import { accountKey } from './account-key';
import {
  clearCredentials,
  envCredentials,
  loadCredentials,
  normalizeCredentials,
  saveCredentials,
} from './credentials-store';
import { Observable } from './observable';

export interface SessionState {
  creds: Credentials | null;
  /** Hash de servidor+usuário (sem senha). Separa cache, histórico e favoritos por conta. */
  accountKey: string | null;
  /** Preenchido depois de `login` ou `refreshAccount`. */
  account: AccountInfo | null;
}

export interface SessionDeps {
  load?: () => Credentials | null;
  save?: (creds: Credentials) => void;
  clear?: () => void;
  clientOptions?: ClientOptions;
}

export class SessionStore extends Observable<SessionState> {
  private readonly deps: SessionDeps;
  private clientCache: { creds: Credentials; client: XtreamClient } | null = null;

  constructor(deps: SessionDeps = {}) {
    const creds = (deps.load ?? (() => loadCredentials() ?? envCredentials()))();
    super(SessionStore.stateFor(creds, null));
    this.deps = deps;
  }

  private static stateFor(creds: Credentials | null, account: AccountInfo | null): SessionState {
    return { creds, accountKey: creds ? accountKey(creds) : null, account };
  }

  /** Cliente da conta atual (null sem conta). */
  client(): XtreamClient | null {
    const { creds } = this.getSnapshot();
    if (!creds) return null;
    if (this.clientCache?.creds !== creds) {
      this.clientCache = { creds, client: new XtreamClient(creds, this.deps.clientOptions) };
    }
    return this.clientCache.client;
  }

  /** Valida no servidor e, se der certo, guarda. Lança `XtreamError`. */
  readonly login = async (input: Credentials, signal?: AbortSignal): Promise<AccountInfo> => {
    const creds = normalizeCredentials(input);
    const account = await new XtreamClient(creds, this.deps.clientOptions).login(signal);
    (this.deps.save ?? saveCredentials)(creds);
    this.setState(SessionStore.stateFor(creds, account));
    return account;
  };

  readonly logout = (): void => {
    (this.deps.clear ?? clearCredentials)();
    this.setState(SessionStore.stateFor(null, null));
  };

  /** Status/validade da conta atual (não desloga se expirou). */
  readonly refreshAccount = async (signal?: AbortSignal): Promise<AccountInfo | null> => {
    const client = this.client();
    const { creds } = this.getSnapshot();
    if (!client || !creds) return null;
    const account = await client.accountInfo(signal);
    if (this.getSnapshot().creds === creds) {
      this.setState({ ...this.getSnapshot(), account });
    }
    return account;
  };
}
