import type {
  InteractiveSearchEpisodeInfo,
  InteractiveSearchMode,
  InteractiveSearchRelease,
  InteractiveSearchTarget,
} from '@server/interfaces/api/interactiveSearchInterfaces';
import { randomBytes } from 'crypto';
import { clearInteractiveRequest } from './registry';

export const SESSION_TTL_MS = 2 * 60 * 60 * 1000;
export const RELEASE_CACHE_TTL_MS = 30 * 60 * 1000;
export const RESULT_CACHE_TTL_MS = 180_000;
export const MAX_SESSIONS = 1000;
export const MAX_RELEASES_PER_RESPONSE = 500;

export interface StoredRawRelease {
  releaseId: string;
  release: Record<string, unknown>;
  seasonNumber: number | null;
  scope: string;
  fetchedAt: number;
  expiresAt: number;
}

export interface StoredSearchResult {
  fetchedAt: string;
  totalResults: number;
  truncated: boolean;
  episodes: InteractiveSearchEpisodeInfo[];
  releases: InteractiveSearchRelease[];
}

export interface CachedSearchResult extends StoredSearchResult {
  cachedAt: number;
  expiresAt: number;
}

export interface InFlightSearch {
  controller: AbortController;
  promise: Promise<unknown>;
}

export interface InteractiveSearchSession {
  id: string;
  userId: number;
  mode: InteractiveSearchMode;
  target: InteractiveSearchTarget;
  requestId?: number;
  requestedSeasons: number[] | null;
  createdAt: number;
  updatedAt: number;
  lastAccessedAt: number;
  expiresAt: number;
  results: Map<string, CachedSearchResult>;
  rawReleases: Map<string, StoredRawRelease>;
  inFlight: Map<string, InFlightSearch>;
  truncatedScopes: Map<string, boolean>;
  frozenEpisodes: Map<number, Set<number>>;
}

export interface CreateSessionInput {
  userId: number;
  mode: InteractiveSearchMode;
  target: InteractiveSearchTarget;
  requestId?: number;
  requestedSeasons?: number[] | null;
}

export interface StoreResultInput {
  result: StoredSearchResult;
  rawReleases: {
    releaseId: string;
    release: Record<string, unknown>;
    seasonNumber: number | null;
  }[];
}

export interface SessionStoreOptions {
  sessionTtlMs?: number;
  resultCacheTtlMs?: number;
  releaseCacheTtlMs?: number;
  maxSessions?: number;
  now?: () => number;
}

const clone = <T>(value: T): T => structuredClone(value);

export const getScopeKey = (seasonNumber?: number | null): string =>
  seasonNumber === null || seasonNumber === undefined
    ? 'movie'
    : `season:${seasonNumber}`;

export class InteractiveSearchSessionStore {
  private readonly sessions = new Map<string, InteractiveSearchSession>();
  private readonly sessionTtlMs: number;
  private readonly resultCacheTtlMs: number;
  private readonly releaseCacheTtlMs: number;
  private readonly maxSessions: number;
  private readonly now: () => number;

  constructor(options: SessionStoreOptions = {}) {
    this.sessionTtlMs = options.sessionTtlMs ?? SESSION_TTL_MS;
    this.resultCacheTtlMs = options.resultCacheTtlMs ?? RESULT_CACHE_TTL_MS;
    this.releaseCacheTtlMs = options.releaseCacheTtlMs ?? RELEASE_CACHE_TTL_MS;
    this.maxSessions = options.maxSessions ?? MAX_SESSIONS;
    this.now = options.now ?? (() => Date.now());
  }

  public get nowMs(): number {
    return this.now();
  }

  public get size(): number {
    return this.sessions.size;
  }

  private generateId(): string {
    return randomBytes(24).toString('base64url');
  }

  private touch(session: InteractiveSearchSession, now: number): void {
    session.lastAccessedAt = now;
    session.updatedAt = now;
    session.expiresAt = now + this.sessionTtlMs;
    // Refresh the LRU order.
    this.sessions.delete(session.id);
    this.sessions.set(session.id, session);
  }

  public createSession(input: CreateSessionInput): InteractiveSearchSession {
    const now = this.now();
    this.pruneSessions(now);

    while (this.sessions.size >= this.maxSessions) {
      const oldestId = this.sessions.keys().next().value as string | undefined;

      if (!oldestId) {
        break;
      }
      this.deleteSession(oldestId, now);
    }

    let id = this.generateId();
    while (this.sessions.has(id)) {
      id = this.generateId();
    }

    const session: InteractiveSearchSession = {
      id,
      userId: input.userId,
      mode: input.mode,
      target: clone(input.target),
      requestId: input.requestId,
      requestedSeasons:
        input.requestedSeasons === undefined
          ? null
          : input.requestedSeasons === null
            ? null
            : [...input.requestedSeasons],
      createdAt: now,
      updatedAt: now,
      lastAccessedAt: now,
      expiresAt: now + this.sessionTtlMs,
      results: new Map(),
      rawReleases: new Map(),
      inFlight: new Map(),
      truncatedScopes: new Map(),
      frozenEpisodes: new Map(),
    };

    this.sessions.set(id, session);
    return session;
  }

  public getSession(
    sessionId: string,
    now = this.now()
  ): InteractiveSearchSession | undefined {
    if (typeof sessionId !== 'string' || sessionId.length === 0) {
      return undefined;
    }

    const session = this.sessions.get(sessionId);

    if (!session) {
      this.pruneSessions(now);
      return undefined;
    }

    if (session.expiresAt <= now) {
      this.deleteSession(sessionId, now);
      this.pruneSessions(now);
      return undefined;
    }

    this.pruneSessions(now);
    const current = this.sessions.get(sessionId);
    if (!current) {
      return undefined;
    }

    this.touch(current, now);
    return current;
  }

  public abortSessionSearches(sessionId: string, now = this.now()): void {
    const session = this.sessions.get(sessionId);
    if (!session) {
      return;
    }

    for (const entry of session.inFlight.values()) {
      entry.controller.abort();
    }
    session.inFlight.clear();
    session.updatedAt = now;
  }

  public deleteSession(sessionId: string, now = this.now()): boolean {
    const session = this.sessions.get(sessionId);
    if (!session) {
      return false;
    }

    this.abortSessionSearches(sessionId, now);
    session.results.clear();
    session.rawReleases.clear();
    session.truncatedScopes.clear();
    session.frozenEpisodes.clear();
    if (session.requestId != null) {
      clearInteractiveRequest(session.requestId);
    }
    this.sessions.delete(sessionId);
    return true;
  }

  public pruneSessions(now = this.now()): number {
    let removed = 0;

    for (const [sessionId, session] of this.sessions) {
      if (session.expiresAt <= now) {
        this.deleteSession(sessionId, now);
        removed += 1;
      }
    }

    return removed;
  }

  public clearAllSessions(): void {
    const now = this.now();
    for (const sessionId of [...this.sessions.keys()]) {
      this.deleteSession(sessionId, now);
    }
  }

  public abortAllSearches(): void {
    const now = this.now();
    for (const sessionId of [...this.sessions.keys()]) {
      this.abortSessionSearches(sessionId, now);
    }
  }

  public getCachedResult(
    session: InteractiveSearchSession,
    scope: string,
    now = this.now()
  ): CachedSearchResult | undefined {
    const cached = session.results.get(scope);

    if (!cached) {
      return undefined;
    }

    if (cached.expiresAt <= now) {
      session.results.delete(scope);
      return undefined;
    }

    return cached;
  }

  public storeSearchResult(
    session: InteractiveSearchSession,
    scope: string,
    input: StoreResultInput,
    now = this.now()
  ): CachedSearchResult {
    // Replace the release IDs available for this scope so old releases cannot
    // be grabbed after a fresh search.
    for (const [releaseId, raw] of session.rawReleases) {
      if (raw.scope === scope) {
        session.rawReleases.delete(releaseId);
      }
    }

    for (const raw of input.rawReleases.slice(0, MAX_RELEASES_PER_RESPONSE)) {
      this.storeRawRelease(
        session,
        scope,
        raw.releaseId,
        raw.release,
        raw.seasonNumber,
        now
      );
    }

    const cached: CachedSearchResult = {
      ...clone(input.result),
      cachedAt: now,
      expiresAt: now + this.resultCacheTtlMs,
    };

    session.results.set(scope, cached);
    session.truncatedScopes.set(scope, input.result.truncated);
    session.updatedAt = now;
    return cached;
  }

  public storeRawRelease(
    session: InteractiveSearchSession,
    scope: string,
    releaseId: string,
    release: Record<string, unknown>,
    seasonNumber: number | null,
    now = this.now()
  ): StoredRawRelease {
    const entry: StoredRawRelease = {
      releaseId,
      release: clone(release),
      seasonNumber,
      scope,
      fetchedAt: now,
      expiresAt: now + this.releaseCacheTtlMs,
    };

    session.rawReleases.set(releaseId, entry);
    session.updatedAt = now;
    return entry;
  }

  public getRawRelease(
    session: InteractiveSearchSession,
    releaseId: string,
    now = this.now()
  ): StoredRawRelease | undefined {
    const entry = session.rawReleases.get(releaseId);

    if (!entry) {
      return undefined;
    }

    if (entry.expiresAt <= now) {
      session.rawReleases.delete(releaseId);
      return undefined;
    }

    return entry;
  }

  public isScopeTruncated(
    session: InteractiveSearchSession,
    scope: string
  ): boolean {
    return session.truncatedScopes.get(scope) === true;
  }

  public recordFrozenEpisodes(
    session: InteractiveSearchSession,
    seasonNumber: number,
    episodeNumbers: number[],
    now = this.now()
  ): void {
    const existing = session.frozenEpisodes.get(seasonNumber) ?? new Set();
    for (const episodeNumber of episodeNumbers) {
      existing.add(episodeNumber);
    }
    session.frozenEpisodes.set(seasonNumber, existing);
    session.updatedAt = now;
  }

  public getFrozenEpisodes(
    session: InteractiveSearchSession,
    seasonNumber: number
  ): number[] {
    return [...(session.frozenEpisodes.get(seasonNumber) ?? [])].sort(
      (a, b) => a - b
    );
  }

  public getInFlight(
    session: InteractiveSearchSession,
    scope: string
  ): InFlightSearch | undefined {
    return session.inFlight.get(scope);
  }

  public runSingleFlight<T>(
    sessionId: string,
    scope: string,
    task: (signal: AbortSignal, session: InteractiveSearchSession) => Promise<T>
  ): Promise<T> {
    const session = this.getSession(sessionId);

    if (!session) {
      return Promise.reject(new Error('session_expired'));
    }

    const existing = session.inFlight.get(scope);
    if (existing) {
      return existing.promise as Promise<T>;
    }

    const controller = new AbortController();
    const entry = {
      controller,
      promise: undefined as unknown as Promise<T>,
    } as InFlightSearch & { promise: Promise<T> };

    session.inFlight.set(scope, entry);

    let taskPromise: Promise<T>;
    try {
      taskPromise = Promise.resolve(task(controller.signal, session));
    } catch (error) {
      taskPromise = Promise.reject(error);
    }

    entry.promise = taskPromise.finally(() => {
      if (session.inFlight.get(scope) === entry) {
        session.inFlight.delete(scope);
      }
    });

    // A single-flight promise can outlive its first waiter (for example when
    // the session is deleted/aborted). Mark it handled to avoid unhandled
    // rejection noise while keeping the original promise behavior for callers.
    void entry.promise.catch(() => undefined);

    return entry.promise;
  }
}

export const interactiveSearchSessionStore =
  new InteractiveSearchSessionStore();

export const createSession = (
  input: CreateSessionInput,
  store: InteractiveSearchSessionStore = interactiveSearchSessionStore
): InteractiveSearchSession => store.createSession(input);

export const getSession = (
  sessionId: string,
  store: InteractiveSearchSessionStore = interactiveSearchSessionStore
): InteractiveSearchSession | undefined => store.getSession(sessionId);

export const deleteSession = (
  sessionId: string,
  store: InteractiveSearchSessionStore = interactiveSearchSessionStore
): boolean => store.deleteSession(sessionId);

export const pruneSessions = (
  store: InteractiveSearchSessionStore = interactiveSearchSessionStore
): number => store.pruneSessions();

export const clearAllSessions = (
  store: InteractiveSearchSessionStore = interactiveSearchSessionStore
): void => store.clearAllSessions();

export const abortSessionSearches = (
  sessionId: string,
  store: InteractiveSearchSessionStore = interactiveSearchSessionStore
): void => store.abortSessionSearches(sessionId);

export const abortAllSearches = (
  store: InteractiveSearchSessionStore = interactiveSearchSessionStore
): void => store.abortAllSearches();

export const getCachedResult = (
  session: InteractiveSearchSession,
  scope: string,
  store: InteractiveSearchSessionStore = interactiveSearchSessionStore
): CachedSearchResult | undefined => store.getCachedResult(session, scope);

export const storeSearchResult = (
  session: InteractiveSearchSession,
  scope: string,
  input: StoreResultInput,
  store: InteractiveSearchSessionStore = interactiveSearchSessionStore
): CachedSearchResult => store.storeSearchResult(session, scope, input);

export const getRawRelease = (
  session: InteractiveSearchSession,
  releaseId: string,
  store: InteractiveSearchSessionStore = interactiveSearchSessionStore
): StoredRawRelease | undefined => store.getRawRelease(session, releaseId);

export const storeRawRelease = (
  session: InteractiveSearchSession,
  scope: string,
  releaseId: string,
  release: Record<string, unknown>,
  seasonNumber: number | null,
  store: InteractiveSearchSessionStore = interactiveSearchSessionStore
): StoredRawRelease =>
  store.storeRawRelease(session, scope, releaseId, release, seasonNumber);

export const getInFlight = (
  session: InteractiveSearchSession,
  scope: string,
  store: InteractiveSearchSessionStore = interactiveSearchSessionStore
): InFlightSearch | undefined => store.getInFlight(session, scope);

export const runSingleFlight = <T>(
  sessionId: string,
  scope: string,
  task: (signal: AbortSignal, session: InteractiveSearchSession) => Promise<T>,
  store: InteractiveSearchSessionStore = interactiveSearchSessionStore
): Promise<T> => store.runSingleFlight(sessionId, scope, task);

export const isScopeTruncated = (
  session: InteractiveSearchSession,
  scope: string,
  store: InteractiveSearchSessionStore = interactiveSearchSessionStore
): boolean => store.isScopeTruncated(session, scope);

export const recordFrozenEpisodes = (
  session: InteractiveSearchSession,
  seasonNumber: number,
  episodeNumbers: number[],
  store: InteractiveSearchSessionStore = interactiveSearchSessionStore
): void => store.recordFrozenEpisodes(session, seasonNumber, episodeNumbers);

export const getFrozenEpisodes = (
  session: InteractiveSearchSession,
  seasonNumber: number,
  store: InteractiveSearchSessionStore = interactiveSearchSessionStore
): number[] => store.getFrozenEpisodes(session, seasonNumber);

export const sessionStore = interactiveSearchSessionStore;
