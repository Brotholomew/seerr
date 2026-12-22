import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { MediaType } from '@server/constants/media';
import type {
  InteractiveSearchRelease,
  InteractiveSearchTarget,
} from '@server/interfaces/api/interactiveSearchInterfaces';
import {
  clearAllInteractiveRequests,
  isInteractiveRequest,
  markInteractiveRequest,
} from './registry';
import {
  InteractiveSearchSessionStore,
  MAX_RELEASES_PER_RESPONSE,
} from './sessionStore';

const target = (): InteractiveSearchTarget => ({
  mediaType: MediaType.MOVIE,
  tmdbId: 603,
  tvdbId: null,
  title: 'Test Movie',
  is4k: false,
  serverId: 0,
  serverName: 'Radarr',
  arrType: 'radarr',
  arrItemId: 42,
  createdByFlow: true,
  canRollback: true,
  rollbackBlockReason: null,
  requestedSeasons: null,
  seasons: null,
  hasFile: false,
});

const release = (id: string): InteractiveSearchRelease => ({
  id,
  title: `Release ${id}`,
  quality: { name: 'WEBDL-1080p', resolution: 1080, source: 'WEB-DL' },
  languages: [{ id: 1, name: 'English' }],
  size: 100,
  ageHours: 1,
  releaseGroup: 'GRP',
  protocol: 'torrent',
  seeders: 10,
  leechers: 1,
  customFormatScore: 0,
  indexer: 'Indexer',
  rejected: false,
  rejections: [],
});

const result = (count = 1) => ({
  fetchedAt: '2026-12-22T10:00:00.000Z',
  totalResults: count,
  truncated: false,
  episodes: [],
  releases: Array.from({ length: count }, (_, index) =>
    release(`r${index + 1}`)
  ),
});

describe('InteractiveSearchSessionStore', () => {
  it('expires sessions after the session TTL', () => {
    let now = 1_000;
    const store = new InteractiveSearchSessionStore({
      sessionTtlMs: 100,
      now: () => now,
    });
    const session = store.createSession({
      userId: 1,
      mode: 'new',
      target: target(),
    });

    assert.ok(store.getSession(session.id));
    now = 1_100;
    assert.equal(store.getSession(session.id), undefined);
    assert.equal(store.size, 0);
  });

  it('prunes and evicts least-recently-used sessions when over capacity', () => {
    let now = 1_000;
    const store = new InteractiveSearchSessionStore({
      maxSessions: 2,
      sessionTtlMs: 10_000,
      now: () => now,
    });
    const first = store.createSession({
      userId: 1,
      mode: 'new',
      target: target(),
    });
    now += 1;
    const second = store.createSession({
      userId: 1,
      mode: 'new',
      target: target(),
    });
    now += 1;
    // Touch the first session so the second becomes least-recently-used.
    assert.ok(store.getSession(first.id));
    now += 1;
    const third = store.createSession({
      userId: 1,
      mode: 'new',
      target: target(),
    });

    assert.ok(store.getSession(first.id));
    assert.equal(store.getSession(second.id), undefined);
    assert.ok(store.getSession(third.id));
    assert.equal(store.size, 2);

    now += 20_000;
    assert.equal(store.pruneSessions(), 2);
    assert.equal(store.size, 0);
  });

  it('expires short-lived result caches independently from raw releases', () => {
    let now = 1_000;
    const store = new InteractiveSearchSessionStore({
      resultCacheTtlMs: 180_000,
      releaseCacheTtlMs: 1_800_000,
      now: () => now,
    });
    const session = store.createSession({
      userId: 1,
      mode: 'new',
      target: target(),
    });
    store.storeSearchResult(session, 'movie', {
      result: result(),
      rawReleases: [
        {
          releaseId: 'r1',
          release: { guid: 'guid-1' },
          seasonNumber: null,
        },
      ],
    });

    assert.ok(store.getCachedResult(session, 'movie'));
    assert.ok(store.getRawRelease(session, 'r1'));

    now += 180_000;
    assert.equal(store.getCachedResult(session, 'movie'), undefined);
    assert.ok(store.getRawRelease(session, 'r1'));

    now += 1_800_000;
    assert.equal(store.getRawRelease(session, 'r1'), undefined);
  });

  it('replaces raw releases for a scope on a new result but preserves other scopes', () => {
    const store = new InteractiveSearchSessionStore();
    const session = store.createSession({
      userId: 1,
      mode: 'new',
      target: target(),
    });
    store.storeSearchResult(session, 'season:1', {
      result: result(),
      rawReleases: [
        { releaseId: 'old', release: { guid: 'old' }, seasonNumber: 1 },
        { releaseId: 'old2', release: { guid: 'old2' }, seasonNumber: 1 },
      ],
    });
    store.storeSearchResult(session, 'season:2', {
      result: result(),
      rawReleases: [
        { releaseId: 'other', release: { guid: 'other' }, seasonNumber: 2 },
      ],
    });
    store.storeSearchResult(session, 'season:1', {
      result: { ...result(), truncated: true },
      rawReleases: [
        { releaseId: 'new', release: { guid: 'new' }, seasonNumber: 1 },
      ],
    });

    assert.equal(store.getRawRelease(session, 'old'), undefined);
    assert.equal(store.getRawRelease(session, 'old2'), undefined);
    assert.ok(store.getRawRelease(session, 'new'));
    assert.ok(store.getRawRelease(session, 'other'));
    assert.equal(store.isScopeTruncated(session, 'season:1'), true);
    assert.equal(store.isScopeTruncated(session, 'season:2'), false);
  });

  it('caps stored raw releases per response', () => {
    const store = new InteractiveSearchSessionStore();
    const session = store.createSession({
      userId: 1,
      mode: 'new',
      target: target(),
    });
    const rawReleases = Array.from(
      { length: MAX_RELEASES_PER_RESPONSE + 5 },
      (_, index) => ({
        releaseId: `r${index}`,
        release: { guid: `g${index}` },
        seasonNumber: null,
      })
    );
    store.storeSearchResult(session, 'movie', {
      result: result(MAX_RELEASES_PER_RESPONSE),
      rawReleases,
    });

    assert.equal(session.rawReleases.size, MAX_RELEASES_PER_RESPONSE);
    assert.ok(
      store.getRawRelease(session, `r${MAX_RELEASES_PER_RESPONSE - 1}`)
    );
    assert.equal(
      store.getRawRelease(session, `r${MAX_RELEASES_PER_RESPONSE}`),
      undefined
    );
  });

  it('single-flights concurrent searches for the same scope and aborts on delete', async () => {
    const store = new InteractiveSearchSessionStore();
    const session = store.createSession({
      userId: 1,
      mode: 'new',
      target: target(),
    });
    let calls = 0;
    let releaseTask: (value: string) => void = () => undefined;
    const task = (signal: AbortSignal) => {
      calls += 1;
      return new Promise<string>((resolve, reject) => {
        releaseTask = resolve;
        signal.addEventListener('abort', () => reject(new Error('aborted')));
      });
    };

    const first = store.runSingleFlight(session.id, 'movie', task);
    const second = store.runSingleFlight(session.id, 'movie', task);

    assert.equal(calls, 1);
    assert.equal(first, second);
    assert.ok(store.getInFlight(session, 'movie'));

    releaseTask('ok');
    assert.deepStrictEqual(await Promise.all([first, second]), ['ok', 'ok']);
    assert.equal(store.getInFlight(session, 'movie'), undefined);

    const pending = store.runSingleFlight(session.id, 'season:1', task);
    const aborted = store.runSingleFlight(session.id, 'season:1', task);
    assert.equal(
      store.getInFlight(session, 'season:1')?.controller.signal.aborted,
      false
    );
    store.deleteSession(session.id);
    await assert.rejects(() => Promise.all([pending, aborted]), /aborted/);
  });

  it('deleting one session aborts only its searches and clears its caches', async () => {
    const store = new InteractiveSearchSessionStore();
    const first = store.createSession({
      userId: 1,
      mode: 'new',
      target: target(),
    });
    const second = store.createSession({
      userId: 1,
      mode: 'new',
      target: target(),
    });
    store.storeRawRelease(first, 'movie', 'r1', { guid: '1' }, null);
    store.storeRawRelease(second, 'movie', 'r2', { guid: '2' }, null);

    let firstAborted = false;
    let secondResolve: (value: string) => void = () => undefined;
    const firstPending = store.runSingleFlight(
      first.id,
      'movie',
      (signal) =>
        new Promise<string>((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            firstAborted = true;
            reject(new Error('aborted'));
          });
        })
    );
    const secondPending = store.runSingleFlight(
      second.id,
      'movie',
      () =>
        new Promise<string>((resolve) => {
          secondResolve = resolve;
        })
    );

    assert.equal(store.deleteSession(first.id), true);
    await assert.rejects(() => firstPending, /aborted/);
    assert.equal(firstAborted, true);
    assert.equal(store.getRawRelease(first, 'r1'), undefined);
    assert.ok(store.getSession(second.id));

    secondResolve('finished');
    assert.equal(await secondPending, 'finished');
    assert.ok(store.getRawRelease(second, 'r2'));
  });

  it('tracks frozen episodes and clears all sessions', () => {
    const store = new InteractiveSearchSessionStore();
    const session = store.createSession({
      userId: 1,
      mode: 'new',
      target: target(),
    });
    store.recordFrozenEpisodes(session, 1, [3, 1]);
    store.recordFrozenEpisodes(session, 1, [2]);
    assert.deepStrictEqual(store.getFrozenEpisodes(session, 1), [1, 2, 3]);

    store.clearAllSessions();
    assert.equal(store.size, 0);
    assert.equal(store.getSession(session.id), undefined);
  });

  it('clears the request registry when sessions are deleted, expired, pruned, or evicted', () => {
    clearAllInteractiveRequests();

    // Explicit delete.
    const deleteStore = new InteractiveSearchSessionStore();
    const deletedSession = deleteStore.createSession({
      userId: 1,
      mode: 'new',
      target: target(),
      requestId: 101,
    });
    markInteractiveRequest(101);
    assert.equal(deleteStore.deleteSession(deletedSession.id), true);
    assert.equal(isInteractiveRequest(101), false);

    // Expired lookup.
    let now = 1_000;
    const expiryStore = new InteractiveSearchSessionStore({
      sessionTtlMs: 100,
      now: () => now,
    });
    const expiredSession = expiryStore.createSession({
      userId: 1,
      mode: 'new',
      target: target(),
      requestId: 102,
    });
    markInteractiveRequest(102);
    now += 100;
    assert.equal(expiryStore.getSession(expiredSession.id), undefined);
    assert.equal(isInteractiveRequest(102), false);

    // Explicit prune (abandoned session).
    const pruneStore = new InteractiveSearchSessionStore({
      sessionTtlMs: 100,
      now: () => now,
    });
    pruneStore.createSession({
      userId: 1,
      mode: 'new',
      target: target(),
      requestId: 103,
    });
    markInteractiveRequest(103);
    now += 100;
    assert.equal(pruneStore.pruneSessions(), 1);
    assert.equal(isInteractiveRequest(103), false);

    // Capacity eviction.
    const evictionStore = new InteractiveSearchSessionStore({
      maxSessions: 1,
      now: () => now,
    });
    evictionStore.createSession({
      userId: 1,
      mode: 'new',
      target: target(),
      requestId: 104,
    });
    markInteractiveRequest(104);
    evictionStore.createSession({
      userId: 1,
      mode: 'new',
      target: target(),
      requestId: 105,
    });
    markInteractiveRequest(105);
    assert.equal(isInteractiveRequest(104), false);
    assert.equal(isInteractiveRequest(105), true);

    // clearAllSessions also clears registry entries.
    evictionStore.clearAllSessions();
    assert.equal(isInteractiveRequest(105), false);
    clearAllInteractiveRequests();
  });
});
