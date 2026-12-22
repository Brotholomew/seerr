import assert from 'node:assert/strict';
import { afterEach, before, beforeEach, describe, it, mock } from 'node:test';

import { ArrApiError } from '@server/api/servarr/base';
import type { RadarrMovie, RadarrRelease } from '@server/api/servarr/radarr';
import RadarrAPI from '@server/api/servarr/radarr';
import type {
  EpisodeResult,
  SonarrRelease,
  SonarrSeries,
} from '@server/api/servarr/sonarr';
import SonarrAPI, {
  SonarrMissingSeasonsError,
} from '@server/api/servarr/sonarr';
import TheMovieDb from '@server/api/themoviedb';
import type {
  TmdbMovieDetails,
  TmdbTvDetails,
} from '@server/api/themoviedb/interfaces';
import {
  MediaRequestStatus,
  MediaStatus,
  MediaType,
} from '@server/constants/media';
import { getRepository } from '@server/datasource';
import Media from '@server/entity/Media';
import { MediaRequest } from '@server/entity/MediaRequest';
import Season from '@server/entity/Season';
import SeasonRequest from '@server/entity/SeasonRequest';
import { User } from '@server/entity/User';
import type {
  InteractiveSearchCreateResponse,
  InteractiveSearchGrabResponse,
  InteractiveSearchReleasesResponse,
  InteractiveSearchRollbackResponse,
  InteractiveSearchTargetResponse,
  InteractiveSearchUseProfileResponse,
} from '@server/interfaces/api/interactiveSearchInterfaces';
import {
  clearAllInteractiveRequests,
  isInteractiveRequest,
  markInteractiveRequest,
} from '@server/lib/interactiveSearch/registry';
import {
  clearAllSessions,
  interactiveSearchSessionStore,
} from '@server/lib/interactiveSearch/sessionStore';
import { Permission } from '@server/lib/permissions';
import type { RadarrSettings, SonarrSettings } from '@server/lib/settings';
import { getSettings } from '@server/lib/settings';
import { checkUser } from '@server/middleware/auth';
import { setupTestDb } from '@server/test/db';
import radarrReleasesFixture from '@server/test/fixtures/servarr/radarr-releases.json';
import sonarrReleasesFixture from '@server/test/fixtures/servarr/sonarr-releases.json';
import type { Express } from 'express';
import express from 'express';
import session from 'express-session';
import request from 'supertest';
import authRoutes from './auth';
import interactiveSearchRoutes from './interactiveSearch';

const radarrReleases = radarrReleasesFixture as RadarrRelease[];
const sonarrReleases = sonarrReleasesFixture as SonarrRelease[];

type Impl = (...args: unknown[]) => unknown;

const radarrMethods = [
  'getMovie',
  'getLibraryMoviesByTmdbId',
  'addMovie',
  'addMovieUnmonitored',
  'getTags',
  'createTag',
  'setMovieMonitored',
  'getQueue',
  'removeMovieById',
  'getReleases',
  'grabRelease',
  'searchMovie',
];
const sonarrMethods = [
  'getSeriesByTvdbId',
  'getSeries',
  'getSeriesById',
  'getEpisodes',
  'addSeries',
  'addSeriesUnmonitored',
  'getTags',
  'createTag',
  'setEpisodesMonitored',
  'setSeriesMonitored',
  'setSeasonsMonitored',
  'searchSeason',
  'searchEpisodes',
  'getQueue',
  'removeSeriesById',
  'getReleases',
  'grabRelease',
];

const radarrCalls: Record<string, unknown[][]> = {};
const sonarrCalls: Record<string, unknown[][]> = {};
const radarrImpl: Record<string, Impl> = {};
const sonarrImpl: Record<string, Impl> = {};

function installPrototypeMocks(
  prototype: object,
  methods: string[],
  calls: Record<string, unknown[][]>,
  impls: Record<string, Impl>
) {
  for (const method of methods) {
    calls[method] = [];
    Object.defineProperty(prototype, method, {
      configurable: true,
      get() {
        return (...args: unknown[]) => {
          calls[method].push(args);
          return impls[method](...args);
        };
      },
      set() {
        // prototype getter is intentionally replaced
      },
    });
  }
}

installPrototypeMocks(
  RadarrAPI.prototype,
  radarrMethods,
  radarrCalls,
  radarrImpl
);
installPrototypeMocks(
  SonarrAPI.prototype,
  sonarrMethods,
  sonarrCalls,
  sonarrImpl
);

function callCount(calls: Record<string, unknown[][]>, method: string): number {
  return calls[method]?.length ?? 0;
}

function fakeEpisodes(
  seriesId: number,
  seasonNumbers: number[] = [1]
): EpisodeResult[] {
  const episodes: EpisodeResult[] = [];
  let id = 100;
  for (const seasonNumber of seasonNumbers) {
    for (let episodeNumber = 1; episodeNumber <= 4; episodeNumber += 1) {
      id += 1;
      episodes.push({
        seriesId,
        episodeFileId: 0,
        seasonNumber,
        episodeNumber,
        title: `Episode ${seasonNumber}x${episodeNumber}`,
        airDate: '2026-01-01',
        airDateUtc: '2026-01-01T00:00:00Z',
        overview: '',
        hasFile: false,
        monitored: false,
        absoluteEpisodeNumber: episodeNumber,
        unverifiedSceneNumbering: false,
        id,
      });
    }
  }
  return episodes;
}

function defaultRadarrImpls(): Record<string, Impl> {
  return {
    getMovie: async (options) => {
      const { id } = options as { id: number };
      return {
        id,
        title: 'Test Movie',
        titleSlug: 'test-movie',
        tmdbId: 603,
        hasFile: false,
        monitored: true,
        tags: [],
      } as unknown as RadarrMovie;
    },
    getLibraryMoviesByTmdbId: async () => [],
    addMovie: async () => ({
      id: 43,
      title: 'Normal Add',
      titleSlug: 'normal-add',
      tmdbId: 603,
      hasFile: false,
      monitored: true,
      tags: [],
    }),
    addMovieUnmonitored: async (options) => {
      const movieOptions = options as {
        title: string;
        tmdbId: number;
      };
      return {
        id: 42,
        title: movieOptions.title,
        titleSlug: 'test-movie',
        tmdbId: movieOptions.tmdbId,
        hasFile: false,
        monitored: false,
        tags: [],
      };
    },
    getTags: async () => [],
    createTag: async (options) => {
      const { label } = options as { label: string };
      return { id: 99, label };
    },
    setMovieMonitored: async () => undefined,
    getQueue: async () => [],
    removeMovieById: async () => undefined,
    getReleases: async () => radarrReleases,
    grabRelease: async () => undefined,
    searchMovie: async () => undefined,
  };
}

function defaultSonarrImpls(): Record<string, Impl> {
  return {
    getSeriesByTvdbId: async () => {
      throw new Error('Series not found');
    },
    getSeries: async () => [],
    getSeriesById: async () => {
      throw new Error('Series not found');
    },
    getEpisodes: async (seriesId) => fakeEpisodes(seriesId as number, [1]),
    addSeries: async () => ({
      id: 10,
      title: 'Normal Series',
      titleSlug: 'normal-series',
      tvdbId: 550,
      seasons: [],
    }),
    addSeriesUnmonitored: async (options) => {
      const seriesOptions = options as { title: string; tvdbid: number };
      return {
        id: 9,
        title: seriesOptions.title,
        titleSlug: 'test-show',
        tvdbId: seriesOptions.tvdbid,
        seasons: [],
      };
    },
    getTags: async () => [],
    createTag: async (options) => {
      const { label } = options as { label: string };
      return { id: 99, label };
    },
    setEpisodesMonitored: async () => undefined,
    setSeriesMonitored: async () => undefined,
    setSeasonsMonitored: async () => undefined,
    searchSeason: async () => undefined,
    searchEpisodes: async () => undefined,
    getQueue: async () => [],
    removeSeriesById: async () => undefined,
    getReleases: async () => sonarrReleases,
    grabRelease: async () => undefined,
  };
}

let getMovieImpl: (args: {
  movieId: number;
  language?: string;
}) => Promise<TmdbMovieDetails> = async ({ movieId }) => fakeTmdbMovie(movieId);
let getTvShowImpl: (args: {
  tvId: number;
  language?: string;
}) => Promise<TmdbTvDetails> = async ({ tvId }) => fakeTmdbShow(tvId);

Object.defineProperty(TheMovieDb.prototype, 'getMovie', {
  configurable: true,
  set() {},
  get() {
    return async (args: { movieId: number; language?: string }) =>
      getMovieImpl(args);
  },
});

Object.defineProperty(TheMovieDb.prototype, 'getTvShow', {
  configurable: true,
  set() {},
  get() {
    return async (args: { tvId: number; language?: string }) =>
      getTvShowImpl(args);
  },
});

function fakeTmdbMovie(tmdbId: number, title = 'Test Movie'): TmdbMovieDetails {
  return {
    id: tmdbId,
    title,
    original_title: title,
    release_date: '2024-01-01',
    overview: '',
    poster_path: '',
    genres: [],
    original_language: 'en',
    keywords: { keywords: [] },
    external_ids: {},
  } as unknown as TmdbMovieDetails;
}

function fakeTmdbShow(
  tmdbId: number,
  {
    tvdbId = 550,
    name = 'Test Show',
    seasons = [
      { season_number: 1, episode_count: 4 },
      { season_number: 2, episode_count: 4 },
      { season_number: 0, episode_count: 2 },
    ],
    keywordIds = [],
  }: {
    tvdbId?: number;
    name?: string;
    seasons?: { season_number: number; episode_count: number }[];
    keywordIds?: number[];
  } = {}
): TmdbTvDetails {
  return {
    id: tmdbId,
    name,
    first_air_date: '2024-01-01',
    overview: '',
    poster_path: '',
    genres: [],
    original_language: 'en',
    seasons: seasons.map((season) => ({
      id: season.season_number,
      air_date: '2024-01-01',
      episode_count: season.episode_count,
      name: `Season ${season.season_number}`,
      overview: '',
      season_number: season.season_number,
    })),
    external_ids: tvdbId ? { tvdb_id: tvdbId } : {},
    keywords: {
      results: keywordIds.map((id) => ({ id, name: `keyword-${id}` })),
    },
  } as unknown as TmdbTvDetails;
}

function configureRadarr(
  overrides: (Partial<RadarrSettings> & { tagRequests?: boolean })[] = [{}]
): void {
  const settings = getSettings();
  settings.radarr = overrides.map((option, index) => ({
    id: index,
    name: `Radarr ${index}`,
    hostname: 'localhost',
    port: 7878,
    apiKey: 'test-key',
    baseUrl: '',
    useSsl: false,
    activeProfileId: 1,
    activeProfileName: 'HD',
    activeDirectory: '/movies',
    is4k: false,
    minimumAvailability: 'released',
    tags: [],
    isDefault: index === 0,
    syncEnabled: true,
    preventSearch: false,
    tagRequests: false,
    overrideRule: [],
    externalUrl: '',
    ...option,
  })) as unknown as RadarrSettings[];
}

function configureSonarr(
  overrides: (Partial<SonarrSettings> & { tagRequests?: boolean })[] = [{}]
): void {
  const settings = getSettings();
  settings.sonarr = overrides.map((option, index) => ({
    id: index,
    name: `Sonarr ${index}`,
    hostname: 'localhost',
    port: 8989,
    apiKey: 'test-key',
    baseUrl: '',
    useSsl: false,
    activeProfileId: 1,
    activeProfileName: 'HD',
    activeDirectory: '/tv',
    activeLanguageProfileId: 1,
    languageProfileName: 'English',
    animeTags: [],
    is4k: false,
    enableSeasonFolders: true,
    tags: [],
    isDefault: index === 0,
    syncEnabled: true,
    preventSearch: false,
    tagRequests: false,
    overrideRule: [],
    externalUrl: '',
    seriesType: 'standard',
    animeSeriesType: 'anime',
    monitorNewItems: 'all',
    ...option,
  })) as unknown as SonarrSettings[];
}

let app: Express;

before(async () => {
  app = express();
  app.use(express.json());
  app.use(
    session({
      secret: 'test-secret',
      resave: false,
      saveUninitialized: false,
    })
  );
  app.use(checkUser);
  app.use('/auth', authRoutes);
  app.use('/interactiveSearch', interactiveSearchRoutes);
});

setupTestDb();

beforeEach(() => {
  const settings = getSettings();
  settings.radarr = [];
  settings.sonarr = [];
  settings.main.enableSpecialEpisodes = false;
  clearAllSessions();
  clearAllInteractiveRequests();
  Object.assign(radarrImpl, defaultRadarrImpls());
  Object.assign(sonarrImpl, defaultSonarrImpls());
  for (const method of radarrMethods) {
    radarrCalls[method] = [];
  }
  for (const method of sonarrMethods) {
    sonarrCalls[method] = [];
  }
  getMovieImpl = async ({ movieId }) => fakeTmdbMovie(movieId);
  getTvShowImpl = async ({ tvId }) => fakeTmdbShow(tvId);
});

afterEach(() => {
  mock.restoreAll();
});

async function loginAs(email: string, password = 'test1234') {
  const settings = getSettings();
  const priorLocalLogin = settings.main.localLogin;
  settings.main.localLogin = true;

  try {
    const agent = request.agent(app);
    const res = await agent.post('/auth/local').send({ email, password });
    assert.equal(res.status, 200);
    return agent;
  } finally {
    settings.main.localLogin = priorLocalLogin;
  }
}

async function setPermissions(
  email: string,
  permissions: number
): Promise<User> {
  const repo = getRepository(User);
  const user = await repo.findOneOrFail({ where: { email } });
  user.permissions = permissions;
  return repo.save(user);
}

const advancedMoviePermissions =
  Permission.REQUEST |
  Permission.REQUEST_ADVANCED |
  Permission.AUTO_APPROVE_MOVIE;
const advancedTvPermissions =
  Permission.REQUEST | Permission.REQUEST_ADVANCED | Permission.AUTO_APPROVE_TV;

function seedSession({
  userId,
  mode = 'new',
  mediaType = MediaType.MOVIE,
  arrItemId = mediaType === MediaType.MOVIE ? 42 : 9,
  is4k = false,
  serverId = 0,
  requestedSeasons = null,
  seasons = null,
  requestId,
}: {
  userId: number;
  mode?: 'new' | 'existing';
  mediaType?: MediaType;
  arrItemId?: number;
  is4k?: boolean;
  serverId?: number;
  requestedSeasons?: number[] | null;
  seasons?: InteractiveSearchTargetResponse['target']['seasons'];
  requestId?: number;
}) {
  return interactiveSearchSessionStore.createSession({
    userId,
    mode,
    requestId,
    requestedSeasons,
    target: {
      mediaType,
      tmdbId: mediaType === MediaType.MOVIE ? 603 : 1399,
      tvdbId: mediaType === MediaType.MOVIE ? null : 550,
      title: mediaType === MediaType.MOVIE ? 'Test Movie' : 'Test Show',
      is4k,
      serverId,
      serverName: mediaType === MediaType.MOVIE ? 'Radarr 0' : 'Sonarr 0',
      arrType: mediaType === MediaType.MOVIE ? 'radarr' : 'sonarr',
      arrItemId,
      createdByFlow: mode === 'new',
      canRollback: mode === 'new',
      rollbackBlockReason: mode === 'new' ? null : 'existing_title',
      requestedSeasons,
      seasons,
      ...(mediaType === MediaType.MOVIE ? { hasFile: false } : {}),
    },
  });
}

async function searchMovieReleases(
  agent: ReturnType<typeof request.agent>,
  sessionId: string
): Promise<InteractiveSearchReleasesResponse> {
  const res = await agent.get(
    `/interactiveSearch/session/${sessionId}/releases`
  );
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body as InteractiveSearchReleasesResponse;
}

async function searchTvReleases(
  agent: ReturnType<typeof request.agent>,
  sessionId: string,
  seasonNumber: number
): Promise<InteractiveSearchReleasesResponse> {
  const res = await agent.get(
    `/interactiveSearch/session/${sessionId}/releases?seasonNumber=${seasonNumber}`
  );
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body as InteractiveSearchReleasesResponse;
}

describe('interactive search permissions and request creation', () => {
  it('requires REQUEST_ADVANCED for new requests and existing targets', async () => {
    configureRadarr();
    await setPermissions('demo@seerr.dev', Permission.REQUEST);
    const agent = await loginAs('demo@seerr.dev');

    const createRes = await agent
      .post('/interactiveSearch/request')
      .send({ mediaType: 'movie', mediaId: 603 });
    assert.equal(createRes.status, 403);
    assert.equal(createRes.body.code, 'missing_permission');

    const targetRes = await agent.get(
      '/interactiveSearch/target?mediaType=movie&mediaId=603'
    );
    assert.equal(targetRes.status, 403);
    assert.equal(targetRes.body.code, 'missing_permission');
  });

  it('requires auto-approve eligibility for new requests', async () => {
    configureRadarr();
    await setPermissions(
      'demo@seerr.dev',
      Permission.REQUEST | Permission.REQUEST_ADVANCED
    );
    const agent = await loginAs('demo@seerr.dev');

    const res = await agent
      .post('/interactiveSearch/request')
      .send({ mediaType: 'movie', mediaId: 603 });
    assert.equal(res.status, 403);
    assert.equal(res.body.code, 'not_auto_approved');
  });

  it('requires matching request permission for existing targets', async () => {
    configureRadarr();
    await setPermissions('demo@seerr.dev', Permission.REQUEST_ADVANCED);
    const agent = await loginAs('demo@seerr.dev');

    const res = await agent.get(
      '/interactiveSearch/target?mediaType=movie&mediaId=603'
    );
    assert.equal(res.status, 403);
    assert.equal(res.body.code, 'missing_permission');
  });

  it('maps quota, duplicate, blocklist and no-season request errors', async () => {
    configureRadarr();
    const demo = await setPermissions(
      'demo@seerr.dev',
      advancedMoviePermissions
    );
    const agent = await loginAs('demo@seerr.dev');

    // Quota exceeded after seeding one active movie request.
    demo.movieQuotaLimit = 1;
    await getRepository(User).save(demo);
    const quotaMedia = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.MOVIE,
        tmdbId: 700,
        status: MediaStatus.UNKNOWN,
        status4k: MediaStatus.UNKNOWN,
      })
    );
    await getRepository(MediaRequest).save(
      new MediaRequest({
        type: MediaType.MOVIE,
        status: MediaRequestStatus.APPROVED,
        media: quotaMedia,
        requestedBy: demo,
        is4k: false,
      })
    );
    const quotaRes = await agent
      .post('/interactiveSearch/request')
      .send({ mediaType: 'movie', mediaId: 603 });
    assert.equal(quotaRes.status, 403);
    assert.equal(quotaRes.body.code, 'quota_exceeded');

    // Reset quota and create the first request.
    (demo as unknown as { movieQuotaLimit?: number | null }).movieQuotaLimit =
      null;
    await getRepository(User).save(demo);
    const firstRes = await agent
      .post('/interactiveSearch/request')
      .send({ mediaType: 'movie', mediaId: 603 });
    assert.equal(firstRes.status, 201, JSON.stringify(firstRes.body));
    clearAllInteractiveRequests();

    const duplicateRes = await agent
      .post('/interactiveSearch/request')
      .send({ mediaType: 'movie', mediaId: 603 });
    assert.equal(duplicateRes.status, 409);
    assert.equal(duplicateRes.body.code, 'duplicate_request');

    // Blocklisted media.
    const blockedMedia = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.MOVIE,
        tmdbId: 604,
        status: MediaStatus.BLOCKLISTED,
        status4k: MediaStatus.UNKNOWN,
      })
    );
    assert.ok(blockedMedia.id);
    const blockedRes = await agent
      .post('/interactiveSearch/request')
      .send({ mediaType: 'movie', mediaId: 604 });
    assert.equal(blockedRes.status, 403);
    assert.equal(blockedRes.body.code, 'blocklisted');

    // No available TV seasons.
    configureSonarr();
    await setPermissions('demo@seerr.dev', advancedTvPermissions);
    getTvShowImpl = async ({ tvId }) =>
      fakeTmdbShow(tvId, {
        seasons: [{ season_number: 1, episode_count: 10 }],
      });
    const noSeasonRes = await agent
      .post('/interactiveSearch/request')
      .send({ mediaType: 'tv', mediaId: 1399, seasons: [9] });
    assert.equal(noSeasonRes.status, 202);
    assert.equal(noSeasonRes.body.code, 'no_seasons_available');
  });

  it('rejects missing TVDB IDs before creating a request', async () => {
    configureSonarr();
    await setPermissions('demo@seerr.dev', advancedTvPermissions);
    getTvShowImpl = async ({ tvId }) => fakeTmdbShow(tvId, { tvdbId: 0 });
    const agent = await loginAs('demo@seerr.dev');

    const res = await agent
      .post('/interactiveSearch/request')
      .send({ mediaType: 'tv', mediaId: 1399, seasons: [1] });
    assert.equal(res.status, 409);
    assert.equal(res.body.code, 'tvdb_id_missing');
    assert.equal(await getRepository(MediaRequest).count(), 0);
  });

  it('creates a normal auto-approved movie request and adds it unmonitored without search', async () => {
    configureRadarr([
      {
        tagRequests: true,
        activeProfileId: 1,
        activeDirectory: '/movies',
        tags: [],
      },
    ]);
    radarrImpl.getTags = async () => [];
    radarrImpl.createTag = async (options) => ({
      id: 88,
      label: (options as { label: string }).label,
    });
    await setPermissions('demo@seerr.dev', advancedMoviePermissions);
    const agent = await loginAs('demo@seerr.dev');

    const res = await agent.post('/interactiveSearch/request').send({
      mediaType: 'movie',
      mediaId: 603,
      is4k: false,
      profileId: 3,
      rootFolder: '/override',
      tags: [5],
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const body = res.body as InteractiveSearchCreateResponse;

    assert.equal(body.request.status, MediaRequestStatus.APPROVED);
    assert.equal(body.request.is4k, false);
    assert.equal(body.request.serverId, null);
    assert.equal(body.request.profileId, 3);
    assert.equal(body.request.rootFolder, '/override');
    assert.deepStrictEqual(body.request.tags, [5]);
    assert.equal(body.target.title, 'Test Movie');
    assert.equal(body.target.arrType, 'radarr');
    assert.equal(body.target.arrItemId, 42);
    assert.equal(body.target.createdByFlow, true);
    assert.equal(body.target.canRollback, true);
    assert.equal(body.target.rollbackBlockReason, null);
    assert.equal(body.target.hasFile, false);
    assert.equal(body.target.requestedSeasons, null);
    assert.equal(body.target.seasons, null);
    assert.equal(isInteractiveRequest(body.request.id), true);

    // Subscriber did not double-add; service added once unmonitored/no search.
    assert.equal(callCount(radarrCalls, 'addMovie'), 0);
    assert.equal(callCount(radarrCalls, 'addMovieUnmonitored'), 1);
    const options = radarrCalls.addMovieUnmonitored[0][0] as Record<
      string,
      unknown
    >;
    assert.equal(options.title, 'Test Movie');
    assert.equal(options.tmdbId, 603);
    assert.equal(options.profileId, 3);
    assert.equal(options.qualityProfileId, 3);
    assert.equal(options.rootFolderPath, '/override');
    assert.equal(options.minimumAvailability, 'released');
    assert.equal(options.year, 2024);
    assert.equal(options.monitored, false);
    assert.equal(options.searchNow, false);
    assert.deepStrictEqual(options.tags, [5, 88]);
    assert.equal(callCount(radarrCalls, 'createTag'), 1);
    assert.deepStrictEqual(radarrCalls.createTag[0][0], {
      label: `${body.request.requestedBy.id}-demo`,
    });

    const media = await getRepository(Media).findOneOrFail({
      where: { tmdbId: 603, mediaType: MediaType.MOVIE },
    });
    assert.equal(media.serviceId, 0);
    assert.equal(media.externalServiceId, 42);
    assert.equal(media.externalServiceSlug, 'test-movie');
    assert.equal(media.status, MediaStatus.PROCESSING);
    assert.equal(media.status4k, MediaStatus.UNKNOWN);

    const serialized = JSON.stringify(res.body);
    assert.ok(!serialized.includes('test-key'));
  });

  it('supports 4K new requests end-to-end with 4K auto-approve', async () => {
    configureRadarr([
      { id: 0, is4k: false, isDefault: true },
      {
        id: 1,
        name: 'Radarr 4K',
        is4k: true,
        isDefault: true,
        activeDirectory: '/movies4k',
      },
    ]);
    await setPermissions(
      'demo@seerr.dev',
      Permission.REQUEST_4K |
        Permission.REQUEST_4K_MOVIE |
        Permission.REQUEST_ADVANCED |
        Permission.AUTO_APPROVE_4K_MOVIE
    );
    const agent = await loginAs('demo@seerr.dev');

    const res = await agent.post('/interactiveSearch/request').send({
      mediaType: 'movie',
      mediaId: 603,
      is4k: true,
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const body = res.body as InteractiveSearchCreateResponse;
    assert.equal(body.target.is4k, true);
    assert.equal(body.target.serverId, 1);
    assert.equal(body.request.is4k, true);

    const media = await getRepository(Media).findOneOrFail({
      where: { tmdbId: 603, mediaType: MediaType.MOVIE },
    });
    assert.equal(media.serviceId4k, 1);
    assert.equal(media.externalServiceId4k, 42);
  });

  it('links an existing movie without mutating monitoring or profile', async () => {
    configureRadarr([{ tagRequests: true }]);
    radarrImpl.getLibraryMoviesByTmdbId = async () => [
      {
        id: 77,
        title: 'Already in Radarr',
        titleSlug: 'already-in-radarr',
        tmdbId: 603,
        hasFile: true,
        monitored: true,
        tags: [1],
      } as RadarrMovie,
    ];
    await setPermissions('demo@seerr.dev', advancedMoviePermissions);
    const agent = await loginAs('demo@seerr.dev');

    const res = await agent
      .post('/interactiveSearch/request')
      .send({ mediaType: 'movie', mediaId: 603 });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const body = res.body as InteractiveSearchCreateResponse;

    assert.equal(body.target.arrItemId, 77);
    assert.equal(body.target.title, 'Already in Radarr');
    assert.equal(body.target.createdByFlow, false);
    assert.equal(body.target.canRollback, false);
    assert.equal(body.target.rollbackBlockReason, 'not_created_by_flow');
    assert.equal(body.target.hasFile, true);
    assert.equal(callCount(radarrCalls, 'addMovieUnmonitored'), 0);
    assert.equal(callCount(radarrCalls, 'setMovieMonitored'), 0);
    assert.equal(callCount(radarrCalls, 'getTags'), 0);
    assert.equal(callCount(radarrCalls, 'createTag'), 0);

    const media = await getRepository(Media).findOneOrFail({
      where: { tmdbId: 603, mediaType: MediaType.MOVIE },
    });
    assert.equal(media.externalServiceId, 77);
    assert.equal(media.serviceId, 0);
    assert.equal(isInteractiveRequest(body.request.id), true);
  });

  it('creates a TV request with unmonitored requested seasons and no automatic search', async () => {
    configureSonarr();
    getTvShowImpl = async ({ tvId }) => fakeTmdbShow(tvId, { tvdbId: 550 });
    sonarrImpl.getEpisodes = async (seriesId) =>
      fakeEpisodes(seriesId as number, [1, 2]);
    await setPermissions('demo@seerr.dev', advancedTvPermissions);
    const agent = await loginAs('demo@seerr.dev');

    const res = await agent.post('/interactiveSearch/request').send({
      mediaType: 'tv',
      mediaId: 1399,
      seasons: [1, 2],
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const body = res.body as InteractiveSearchCreateResponse;

    assert.equal(body.request.type, MediaType.TV);
    assert.equal(body.request.status, MediaRequestStatus.APPROVED);
    assert.deepStrictEqual(
      body.request.seasons.map((season) => season.seasonNumber).sort(),
      [1, 2]
    );
    assert.equal(callCount(sonarrCalls, 'addSeries'), 0);
    assert.equal(callCount(sonarrCalls, 'addSeriesUnmonitored'), 1);
    const options = sonarrCalls.addSeriesUnmonitored[0][0] as Record<
      string,
      unknown
    >;
    assert.equal(options.tvdbid, 550);
    assert.equal(options.title, 'Test Show');
    assert.deepStrictEqual(options.seasons, [1, 2]);
    assert.equal(options.monitored, false);
    assert.equal(options.searchNow, false);
    assert.equal(options.monitorNewItems, 'all');

    assert.equal(body.target.arrItemId, 9);
    assert.equal(body.target.tvdbId, 550);
    assert.equal(body.target.createdByFlow, true);
    assert.equal(body.target.canRollback, true);
    assert.deepStrictEqual(body.target.requestedSeasons, [1, 2]);
    assert.deepStrictEqual(body.target.seasons, [
      { seasonNumber: 1, episodeCount: 4, monitored: false, hasFile: false },
      { seasonNumber: 2, episodeCount: 4, monitored: false, hasFile: false },
    ]);

    const media = await getRepository(Media).findOneOrFail({
      where: { tmdbId: 1399, mediaType: MediaType.TV },
    });
    assert.equal(media.serviceId, 0);
    assert.equal(media.externalServiceId, 9);
    assert.equal(media.status, MediaStatus.PROCESSING);
  });

  it('does not mutate an existing Sonarr series during new-TV creation', async () => {
    configureSonarr();
    sonarrImpl.getSeriesByTvdbId = async () =>
      ({
        id: 9,
        title: 'Existing Show',
        titleSlug: 'existing-show',
        tvdbId: 550,
        monitored: true,
        tags: [],
        seasons: [
          { seasonNumber: 1, monitored: true, statistics: { episodeCount: 4 } },
          {
            seasonNumber: 2,
            monitored: false,
            statistics: { episodeCount: 4 },
          },
        ],
      }) as unknown as SonarrSeries;
    const episodes = fakeEpisodes(9, [1, 2]);
    episodes[0].hasFile = true;
    episodes[0].monitored = true;
    sonarrImpl.getEpisodes = async () => episodes;
    await setPermissions('demo@seerr.dev', advancedTvPermissions);
    const agent = await loginAs('demo@seerr.dev');

    const res = await agent.post('/interactiveSearch/request').send({
      mediaType: 'tv',
      mediaId: 1399,
      seasons: [1],
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const body = res.body as InteractiveSearchCreateResponse;

    assert.equal(body.target.arrItemId, 9);
    assert.equal(body.target.createdByFlow, false);
    assert.equal(body.target.canRollback, false);
    assert.equal(body.target.rollbackBlockReason, 'not_created_by_flow');
    assert.deepStrictEqual(body.target.requestedSeasons, [1]);
    assert.deepStrictEqual(body.target.seasons, [
      { seasonNumber: 1, episodeCount: 4, monitored: true, hasFile: true },
    ]);
    assert.equal(callCount(sonarrCalls, 'addSeriesUnmonitored'), 0);
    assert.equal(callCount(sonarrCalls, 'setSeriesMonitored'), 0);
    assert.equal(callCount(sonarrCalls, 'setSeasonsMonitored'), 0);
    assert.equal(callCount(sonarrCalls, 'removeSeriesById'), 0);
  });

  it('rolls back the request when adding to Radarr or Sonarr fails', async () => {
    configureRadarr();
    radarrImpl.addMovieUnmonitored = async () => {
      throw new ArrApiError('arr_unreachable', 'unreachable', {
        retryable: true,
      });
    };
    await setPermissions('demo@seerr.dev', advancedMoviePermissions);
    const agent = await loginAs('demo@seerr.dev');

    const res = await agent
      .post('/interactiveSearch/request')
      .send({ mediaType: 'movie', mediaId: 603 });
    assert.equal(res.status, 502);
    assert.equal(res.body.code, 'arr_unreachable');
    assert.equal(await getRepository(MediaRequest).count(), 0);
    assert.equal(interactiveSearchSessionStore.size, 0);
    assert.equal(callCount(radarrCalls, 'removeMovieById'), 0);
    assert.ok(!JSON.stringify(res.body).includes('test-key'));

    configureSonarr();
    await setPermissions('demo@seerr.dev', advancedTvPermissions);
    sonarrImpl.addSeriesUnmonitored = async () => {
      throw new SonarrMissingSeasonsError([2], 'Test Show');
    };
    const tvRes = await agent.post('/interactiveSearch/request').send({
      mediaType: 'tv',
      mediaId: 1399,
      seasons: [1, 2],
    });
    assert.equal(tvRes.status, 409);
    assert.equal(tvRes.body.code, 'arr_conflict');
    assert.equal(await getRepository(MediaRequest).count(), 0);
    assert.equal(callCount(sonarrCalls, 'removeSeriesById'), 0);
  });

  it('removes a created Radarr movie when linking the media fails', async () => {
    configureRadarr();
    await setPermissions('demo@seerr.dev', advancedMoviePermissions);
    const agent = await loginAs('demo@seerr.dev');
    const mediaRepo = getRepository(Media);
    const originalSave = mediaRepo.save.bind(mediaRepo);
    let saveCount = 0;
    mock.method(
      mediaRepo,
      'save',
      async (...args: unknown[]): Promise<unknown> => {
        saveCount += 1;
        if (saveCount === 2) {
          throw new Error('link failed');
        }
        return originalSave(...(args as Parameters<typeof mediaRepo.save>));
      }
    );

    const res = await agent
      .post('/interactiveSearch/request')
      .send({ mediaType: 'movie', mediaId: 603 });
    assert.equal(res.status, 409);
    assert.equal(res.body.code, 'arr_conflict');
    assert.equal(callCount(radarrCalls, 'addMovieUnmonitored'), 1);
    assert.equal(callCount(radarrCalls, 'removeMovieById'), 1);
    assert.deepStrictEqual(radarrCalls.removeMovieById[0], [
      42,
      { deleteFiles: false, addImportExclusion: false },
    ]);
    assert.equal(await getRepository(MediaRequest).count(), 0);
    assert.equal(interactiveSearchSessionStore.size, 0);
  });

  it('removes a created Sonarr series when the add reports missing seasons after creating it', async () => {
    configureSonarr();
    await setPermissions('demo@seerr.dev', advancedTvPermissions);
    sonarrImpl.addSeriesUnmonitored = async () => {
      throw new SonarrMissingSeasonsError([2], 'Test Show', {
        id: 9,
        title: 'Test Show',
        titleSlug: 'test-show',
        tvdbId: 550,
        seasons: [],
      } as unknown as SonarrSeries);
    };
    const agent = await loginAs('demo@seerr.dev');

    const res = await agent.post('/interactiveSearch/request').send({
      mediaType: 'tv',
      mediaId: 1399,
      seasons: [1, 2],
    });
    assert.equal(res.status, 409);
    assert.equal(res.body.code, 'arr_conflict');
    assert.equal(callCount(sonarrCalls, 'addSeriesUnmonitored'), 1);
    assert.equal(callCount(sonarrCalls, 'removeSeriesById'), 1);
    assert.deepStrictEqual(sonarrCalls.removeSeriesById[0], [
      9,
      { deleteFiles: false, addImportExclusion: false },
    ]);
    assert.equal(await getRepository(MediaRequest).count(), 0);
    assert.equal(interactiveSearchSessionStore.size, 0);
  });

  it('removes a created Sonarr series when linking the media fails', async () => {
    configureSonarr();
    await setPermissions('demo@seerr.dev', advancedTvPermissions);
    const agent = await loginAs('demo@seerr.dev');
    const mediaRepo = getRepository(Media);
    const originalSave = mediaRepo.save.bind(mediaRepo);
    let saveCount = 0;
    mock.method(
      mediaRepo,
      'save',
      async (...args: unknown[]): Promise<unknown> => {
        saveCount += 1;
        if (saveCount === 2) {
          throw new Error('link failed');
        }
        return originalSave(...(args as Parameters<typeof mediaRepo.save>));
      }
    );

    const res = await agent.post('/interactiveSearch/request').send({
      mediaType: 'tv',
      mediaId: 1399,
      seasons: [1],
    });
    assert.equal(res.status, 409);
    assert.equal(res.body.code, 'arr_conflict');
    assert.equal(callCount(sonarrCalls, 'addSeriesUnmonitored'), 1);
    assert.equal(callCount(sonarrCalls, 'removeSeriesById'), 1);
    assert.deepStrictEqual(sonarrCalls.removeSeriesById[0], [
      9,
      { deleteFiles: false, addImportExclusion: false },
    ]);
    assert.equal(await getRepository(MediaRequest).count(), 0);
    assert.equal(interactiveSearchSessionStore.size, 0);
  });

  it('does not remove a pre-existing Sonarr series when linking fails', async () => {
    configureSonarr();
    sonarrImpl.getSeriesByTvdbId = async () =>
      ({
        id: 9,
        title: 'Existing Show',
        titleSlug: 'existing-show',
        tvdbId: 550,
        monitored: true,
        tags: [],
        seasons: [
          { seasonNumber: 1, monitored: true, statistics: { episodeCount: 4 } },
        ],
      }) as unknown as SonarrSeries;
    await setPermissions('demo@seerr.dev', advancedTvPermissions);
    const agent = await loginAs('demo@seerr.dev');
    const mediaRepo = getRepository(Media);
    const originalSave = mediaRepo.save.bind(mediaRepo);
    let saveCount = 0;
    mock.method(
      mediaRepo,
      'save',
      async (...args: unknown[]): Promise<unknown> => {
        saveCount += 1;
        if (saveCount === 2) {
          throw new Error('link failed');
        }
        return originalSave(...(args as Parameters<typeof mediaRepo.save>));
      }
    );

    const res = await agent.post('/interactiveSearch/request').send({
      mediaType: 'tv',
      mediaId: 1399,
      seasons: [1],
    });
    assert.equal(res.status, 409);
    assert.equal(res.body.code, 'arr_conflict');
    assert.equal(callCount(sonarrCalls, 'addSeriesUnmonitored'), 0);
    assert.equal(callCount(sonarrCalls, 'removeSeriesById'), 0);
    assert.equal(await getRepository(MediaRequest).count(), 0);
  });
});

describe('interactive search existing target resolution', () => {
  it('resolves a linked movie and 4K variants without exposing credentials', async () => {
    configureRadarr([
      { id: 0, is4k: false, isDefault: true },
      { id: 1, name: 'Radarr 4K', is4k: true, isDefault: true },
    ]);
    const demo = await setPermissions(
      'demo@seerr.dev',
      Permission.REQUEST |
        Permission.REQUEST_4K |
        Permission.REQUEST_4K_MOVIE |
        Permission.REQUEST_ADVANCED
    );
    radarrImpl.getMovie = async (options) => {
      const { id } = options as { id: number };
      return {
        id,
        title: id === 77 ? '4K Movie' : 'Test Movie',
        titleSlug: 'test-movie',
        tmdbId: 603,
        hasFile: id === 77,
        monitored: true,
        tags: [],
      } as unknown as RadarrMovie;
    };
    await getRepository(Media).save(
      new Media({
        mediaType: MediaType.MOVIE,
        tmdbId: 603,
        status: MediaStatus.PROCESSING,
        status4k: MediaStatus.UNKNOWN,
        serviceId: 0,
        externalServiceId: 42,
        serviceId4k: 1,
        externalServiceId4k: 77,
      })
    );
    const agent = await loginAs('demo@seerr.dev');

    const standardRes = await agent.get(
      '/interactiveSearch/target?mediaType=movie&mediaId=603&is4k=false'
    );
    assert.equal(standardRes.status, 200, JSON.stringify(standardRes.body));
    const standard = standardRes.body as InteractiveSearchTargetResponse;
    assert.equal(standard.target.arrItemId, 42);
    assert.equal(standard.target.serverId, 0);
    assert.equal(standard.target.is4k, false);
    assert.equal(standard.target.createdByFlow, false);
    assert.equal(standard.target.rollbackBlockReason, 'existing_title');
    assert.equal(standard.target.hasFile, false);
    assert.equal(standard.target.requestedSeasons, null);
    assert.equal(standard.target.seasons, null);
    const session = interactiveSearchSessionStore.getSession(
      standard.sessionId
    );
    assert.equal(session?.userId, demo.id);
    assert.equal(session?.mode, 'existing');

    const fourKRes = await agent.get(
      '/interactiveSearch/target?mediaType=movie&mediaId=603&is4k=true'
    );
    assert.equal(fourKRes.status, 200, JSON.stringify(fourKRes.body));
    const fourK = fourKRes.body as InteractiveSearchTargetResponse;
    assert.equal(fourK.target.arrItemId, 77);
    assert.equal(fourK.target.serverId, 1);
    assert.equal(fourK.target.serverName, 'Radarr 4K');
    assert.equal(fourK.target.hasFile, true);
    assert.ok(!JSON.stringify(fourKRes.body).includes('test-key'));
  });

  it('falls back to the default server when the linked server is not configured', async () => {
    configureRadarr([{ id: 0, is4k: false, isDefault: true }]);
    await setPermissions(
      'demo@seerr.dev',
      Permission.REQUEST | Permission.REQUEST_ADVANCED
    );
    await getRepository(Media).save(
      new Media({
        mediaType: MediaType.MOVIE,
        tmdbId: 603,
        status: MediaStatus.UNKNOWN,
        status4k: MediaStatus.UNKNOWN,
        serviceId: 99,
        externalServiceId: 500,
      })
    );
    radarrImpl.getLibraryMoviesByTmdbId = async () => [
      {
        id: 42,
        title: 'Default Movie',
        titleSlug: 'default-movie',
        tmdbId: 603,
        hasFile: false,
      } as RadarrMovie,
    ];
    const agent = await loginAs('demo@seerr.dev');

    const res = await agent
      .get('/interactiveSearch/target?mediaType=movie&mediaId=603')
      .set('Accept', 'application/json');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const body = res.body as InteractiveSearchTargetResponse;
    assert.equal(body.target.arrItemId, 42);
    assert.equal(body.target.serverId, 0);
    assert.equal(callCount(radarrCalls, 'getMovie'), 0);
    assert.equal(callCount(radarrCalls, 'getLibraryMoviesByTmdbId'), 1);
  });

  it('returns 404 not_in_arr when a title is missing in Radarr or Sonarr', async () => {
    configureRadarr();
    configureSonarr();
    await setPermissions(
      'demo@seerr.dev',
      Permission.REQUEST | Permission.REQUEST_ADVANCED
    );
    const agent = await loginAs('demo@seerr.dev');

    const movieRes = await agent.get(
      '/interactiveSearch/target?mediaType=movie&mediaId=603'
    );
    assert.equal(movieRes.status, 404);
    assert.equal(movieRes.body.code, 'not_in_arr');

    const tvRes = await agent.get(
      '/interactiveSearch/target?mediaType=tv&mediaId=1399'
    );
    assert.equal(tvRes.status, 404);
    assert.equal(tvRes.body.code, 'not_in_arr');
  });

  it('resolves existing TV seasons, active requested seasons, specials setting, and TVDB fallback', async () => {
    configureSonarr();
    await setPermissions(
      'demo@seerr.dev',
      Permission.REQUEST | Permission.REQUEST_ADVANCED
    );
    const series = {
      id: 9,
      title: 'Existing Show',
      titleSlug: 'existing-show',
      tvdbId: 550,
      monitored: true,
      tags: [],
      seasons: [
        {
          seasonNumber: 0,
          monitored: true,
          statistics: { episodeCount: 2, episodeFileCount: 1 },
        },
        {
          seasonNumber: 1,
          monitored: true,
          statistics: { episodeCount: 4, episodeFileCount: 0 },
        },
        {
          seasonNumber: 2,
          monitored: false,
          statistics: { episodeCount: 4, episodeFileCount: 0 },
        },
      ],
    } as unknown as SonarrSeries;
    sonarrImpl.getSeriesByTvdbId = async () => series;
    const episodes = fakeEpisodes(9, [0, 1, 2]);
    episodes.find(
      (e) => e.seasonNumber === 1 && e.episodeNumber === 1
    )!.hasFile = true;
    episodes.find(
      (e) => e.seasonNumber === 0 && e.episodeNumber === 1
    )!.hasFile = true;
    sonarrImpl.getEpisodes = async () => episodes;

    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.TV,
        tmdbId: 1399,
        tvdbId: 550,
        status: MediaStatus.PROCESSING,
        status4k: MediaStatus.UNKNOWN,
      })
    );
    await getRepository(MediaRequest).save(
      new MediaRequest({
        type: MediaType.TV,
        status: MediaRequestStatus.APPROVED,
        media,
        requestedBy: await getRepository(User).findOneOrFail({
          where: { email: 'demo@seerr.dev' },
        }),
        is4k: false,
        seasons: [
          new SeasonRequest({
            seasonNumber: 1,
            status: MediaRequestStatus.APPROVED,
          }),
        ],
      })
    );
    const agent = await loginAs('demo@seerr.dev');

    const res = await agent.get(
      '/interactiveSearch/target?mediaType=tv&mediaId=1399'
    );
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const body = res.body as InteractiveSearchTargetResponse;
    assert.equal(body.target.tvdbId, 550);
    assert.deepStrictEqual(body.target.requestedSeasons, [1]);
    assert.deepStrictEqual(
      body.target.seasons?.map((season) => season.seasonNumber),
      [1, 2]
    );
    assert.deepStrictEqual(body.target.seasons?.[0], {
      seasonNumber: 1,
      episodeCount: 4,
      monitored: true,
      hasFile: true,
    });
    assert.equal(callCount(sonarrCalls, 'addSeriesUnmonitored'), 0);

    // Specials are included when enabled.
    getSettings().main.enableSpecialEpisodes = true;
    const specialsRes = await agent.get(
      '/interactiveSearch/target?mediaType=tv&mediaId=1399'
    );
    assert.equal(specialsRes.status, 200);
    const specials = specialsRes.body as InteractiveSearchTargetResponse;
    assert.deepStrictEqual(
      specials.target.seasons?.map((season) => season.seasonNumber),
      [0, 1, 2]
    );
    assert.equal(specials.target.seasons?.[0].hasFile, true);

    // TVDB lookup from TMDB when the media row is absent.
    await getRepository(Media).clear();
    getTvShowImpl = async ({ tvId }) => fakeTmdbShow(tvId, { tvdbId: 550 });
    const tmdbRes = await agent.get(
      '/interactiveSearch/target?mediaType=tv&mediaId=1399'
    );
    assert.equal(tmdbRes.status, 200, JSON.stringify(tmdbRes.body));
    const tmdbBody = tmdbRes.body as InteractiveSearchTargetResponse;
    assert.equal(tmdbBody.target.tvdbId, 550);
    assert.deepStrictEqual(tmdbBody.target.requestedSeasons, []);
  });

  it('returns 409 tvdb_id_missing when a TV target has no TVDB ID', async () => {
    configureSonarr();
    await setPermissions(
      'demo@seerr.dev',
      Permission.REQUEST | Permission.REQUEST_ADVANCED
    );
    getTvShowImpl = async ({ tvId }) => fakeTmdbShow(tvId, { tvdbId: 0 });
    const agent = await loginAs('demo@seerr.dev');

    const res = await agent.get(
      '/interactiveSearch/target?mediaType=tv&mediaId=1399'
    );
    assert.equal(res.status, 409);
    assert.equal(res.body.code, 'tvdb_id_missing');
  });
});

describe('interactive search release listing', () => {
  it('normalizes movie releases, strips URLs/credentials, caches, and refreshes', async () => {
    configureRadarr();
    radarrImpl.getReleases = async () => radarrReleases;
    const demo = await setPermissions(
      'demo@seerr.dev',
      Permission.REQUEST | Permission.REQUEST_ADVANCED
    );
    const session = seedSession({
      userId: demo.id,
      mode: 'existing',
    });
    const agent = await loginAs('demo@seerr.dev');

    const body = await searchMovieReleases(agent, session.id);
    assert.equal(body.sessionId, session.id);
    assert.equal(body.mediaType, 'movie');
    assert.equal(body.seasonNumber, null);
    assert.equal(body.totalResults, 2);
    assert.equal(body.truncated, false);
    assert.deepStrictEqual(body.episodes, []);
    assert.equal(body.releases.length, 2);

    const first = body.releases[0];
    assert.ok(first.id.startsWith('rel_'));
    assert.ok(!first.id.includes('radarr-guid-approved'));
    assert.equal(first.title, 'Test Movie 2026 1080p BluRay x264-GRP');
    assert.deepStrictEqual(first.quality, {
      name: 'Bluray-1080p',
      resolution: 1080,
      source: 'bluray',
    });
    assert.deepStrictEqual(first.languages, [{ id: 1, name: 'English' }]);
    assert.equal(first.size, 8589934592);
    assert.equal(first.ageHours, 50.5);
    assert.equal(first.releaseGroup, 'GRP');
    assert.equal(first.protocol, 'torrent');
    assert.equal(first.seeders, 120);
    assert.equal(first.leechers, 15);
    assert.equal(first.customFormatScore, 100);
    assert.equal(first.indexer, 'Indexer A');
    assert.equal(first.rejected, false);
    assert.deepStrictEqual(first.rejections, []);
    assert.equal(first.seasonNumber, null);

    const second = body.releases[1];
    assert.equal(second.rejected, true);
    assert.equal(second.rejections.length, 2);

    const serialized = JSON.stringify(body);
    assert.ok(!serialized.includes('downloadUrl'));
    assert.ok(!serialized.includes('magnetUrl'));
    assert.ok(!serialized.includes('infoUrl'));
    assert.ok(!serialized.includes('commentUrl'));
    assert.ok(!serialized.includes('indexer.example'));
    assert.ok(!serialized.includes('approvedhash'));
    assert.ok(!serialized.includes('magnet:'));

    // Cached result: no extra Radarr call.
    await searchMovieReleases(agent, session.id);
    assert.equal(callCount(radarrCalls, 'getReleases'), 1);

    // refresh=true bypasses the result cache.
    const refreshRes = await agent.get(
      `/interactiveSearch/session/${session.id}/releases?refresh=true`
    );
    assert.equal(refreshRes.status, 200);
    assert.equal(callCount(radarrCalls, 'getReleases'), 2);
  });

  it('treats releases with a missing approved flag as rejected', async () => {
    configureRadarr();
    const raw: Record<string, unknown> = {
      ...(radarrReleases[0] as unknown as Record<string, unknown>),
      guid: 'missing-approved',
      title: 'Test Movie 2026 1080p BluRay x264-NOAPPROVED',
      rejected: false,
      temporarilyRejected: false,
      downloadRejected: false,
    };
    delete raw.approved;
    radarrImpl.getReleases = async () => [raw] as unknown as RadarrRelease[];
    const demo = await setPermissions(
      'demo@seerr.dev',
      Permission.REQUEST | Permission.REQUEST_ADVANCED
    );
    const session = seedSession({ userId: demo.id, mode: 'existing' });
    const agent = await loginAs('demo@seerr.dev');

    const body = await searchMovieReleases(agent, session.id);
    assert.equal(body.releases.length, 1);
    assert.equal(body.releases[0].rejected, true);
  });

  it('normalizes TV releases and returns sorted episode metadata', async () => {
    configureSonarr();
    const episodes = fakeEpisodes(9, [1, 2]);
    episodes[1].monitored = true;
    episodes[2].hasFile = true;
    sonarrImpl.getEpisodes = async () => episodes;
    sonarrImpl.getReleases = async () => sonarrReleases;
    const demo = await setPermissions(
      'demo@seerr.dev',
      Permission.REQUEST | Permission.REQUEST_ADVANCED
    );
    const session = seedSession({
      userId: demo.id,
      mediaType: MediaType.TV,
      requestedSeasons: [1],
    });
    const agent = await loginAs('demo@seerr.dev');

    const body = await searchTvReleases(agent, session.id, 1);
    assert.equal(body.mediaType, 'tv');
    assert.equal(body.seasonNumber, 1);
    assert.equal(body.episodes.length, 4);
    assert.deepStrictEqual(
      body.episodes.map((episode) => episode.episodeNumber),
      [1, 2, 3, 4]
    );
    assert.deepStrictEqual(body.episodes[1], {
      episodeNumber: 2,
      monitored: true,
      hasFile: false,
    });
    assert.deepStrictEqual(body.episodes[2], {
      episodeNumber: 3,
      monitored: false,
      hasFile: true,
    });

    const pack = body.releases.find((release) => release.fullSeason);
    assert.ok(pack);
    assert.equal(pack.seasonNumber, 1);
    assert.equal(pack.fullSeason, true);
    assert.deepStrictEqual(pack.episodeNumbers, [1, 2, 3]);
    assert.deepStrictEqual(pack.absoluteEpisodeNumbers, [1, 2, 3]);
    assert.equal(pack.episodeCount, 4);
    assert.equal(pack.isPartialSeason, false);

    const single = body.releases.find((release) =>
      release.title.includes('S01E01 720p')
    );
    assert.ok(single);
    assert.equal(single.rejected, true);
    assert.equal(single.episodeCount, 1);
    assert.equal(single.isPartialSeason, false);

    const multi = body.releases.find(
      (release) => !release.fullSeason && release.episodeCount === 2
    );
    assert.ok(multi);
    assert.deepStrictEqual(multi.episodeNumbers, [2, 3]);
    assert.equal(multi.episodeCount, 2);
    assert.equal(multi.isPartialSeason, true);

    assert.ok(!JSON.stringify(body).includes('magnet:'));
    assert.ok(!JSON.stringify(body).includes('indexer.example'));
  });

  it('validates TV season queries and session season scope', async () => {
    configureSonarr();
    const demo = await setPermissions(
      'demo@seerr.dev',
      Permission.REQUEST | Permission.REQUEST_ADVANCED
    );
    const session = seedSession({
      userId: demo.id,
      mediaType: MediaType.TV,
      requestedSeasons: [1],
    });
    const agent = await loginAs('demo@seerr.dev');

    const missing = await agent.get(
      `/interactiveSearch/session/${session.id}/releases`
    );
    assert.equal(missing.status, 400);
    assert.equal(missing.body.code, 'invalid_season');

    const malformed = await agent.get(
      `/interactiveSearch/session/${session.id}/releases?seasonNumber=abc`
    );
    assert.equal(malformed.status, 400);
    assert.equal(malformed.body.code, 'invalid_season');

    const outOfScope = await agent.get(
      `/interactiveSearch/session/${session.id}/releases?seasonNumber=2`
    );
    assert.equal(outOfScope.status, 409);
    assert.equal(outOfScope.body.code, 'season_not_in_request');
  });

  it('single-flights concurrent identical searches and rate-limits per user/server', async () => {
    configureSonarr();
    const demo = await setPermissions(
      'demo@seerr.dev',
      Permission.REQUEST | Permission.REQUEST_ADVANCED
    );
    const agent = await loginAs('demo@seerr.dev');

    // Single-flight same session+season.
    let resolveSearch: (value: SonarrRelease[]) => void = () => undefined;
    sonarrImpl.getReleases = async () =>
      await new Promise<SonarrRelease[]>((resolve) => {
        resolveSearch = resolve;
      });
    const singleSession = seedSession({
      userId: demo.id,
      mediaType: MediaType.TV,
      requestedSeasons: [1],
    });
    const first = agent
      .get(
        `/interactiveSearch/session/${singleSession.id}/releases?seasonNumber=1`
      )
      .then((response) => response);
    const second = agent
      .get(
        `/interactiveSearch/session/${singleSession.id}/releases?seasonNumber=1`
      )
      .then((response) => response);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(callCount(sonarrCalls, 'getReleases'), 1);
    resolveSearch(sonarrReleases);
    const [firstRes, secondRes] = await Promise.all([first, second]);
    assert.equal(firstRes.status, 200);
    assert.equal(secondRes.status, 200);

    // Rate limit: 3 concurrent searches for the same user/server; distinct
    // sessions avoid single-flight sharing.
    configureRadarr();
    const pendingResolvers: ((value: RadarrRelease[]) => void)[] = [];
    radarrImpl.getReleases = async () =>
      await new Promise<RadarrRelease[]>((resolve) => {
        pendingResolvers.push(resolve);
      });
    const sessionOne = seedSession({
      userId: demo.id,
      mode: 'existing',
    });
    const sessionTwo = seedSession({
      userId: demo.id,
      mode: 'existing',
    });
    const sessionThree = seedSession({
      userId: demo.id,
      mode: 'existing',
    });
    const requestOne = agent
      .get(`/interactiveSearch/session/${sessionOne.id}/releases`)
      .then((response) => response);
    const requestTwo = agent
      .get(`/interactiveSearch/session/${sessionTwo.id}/releases`)
      .then((response) => response);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(callCount(radarrCalls, 'getReleases'), 2);
    const thirdRes = await agent.get(
      `/interactiveSearch/session/${sessionThree.id}/releases`
    );
    assert.equal(thirdRes.status, 429);
    assert.equal(thirdRes.body.code, 'rate_limited');
    assert.equal(thirdRes.headers['retry-after'], '5');

    pendingResolvers.forEach((resolve) => resolve(radarrReleases));
    const [firstRateRes, secondRateRes] = await Promise.all([
      requestOne,
      requestTwo,
    ]);
    assert.equal(firstRateRes.status, 200);
    assert.equal(secondRateRes.status, 200);
  });

  it('caps releases at 500, marks truncation, and skips fill remaining for truncated seasons', async () => {
    configureSonarr();
    const rawReleases: SonarrRelease[] = Array.from(
      { length: 501 },
      (_, index) =>
        ({
          guid: `guid-${index}`,
          indexerId: 1,
          indexer: 'Indexer',
          title: `Release ${index}`,
          quality: {
            quality: {
              name: 'WEBDL-1080p',
              resolution: 1080,
              source: 'WEB-DL',
            },
          },
          languages: [{ id: 1, name: 'English' }],
          size: 1000,
          ageHours: 1,
          releaseGroup: 'GRP',
          protocol: 'torrent',
          customFormatScore: 0,
          approved: true,
          rejected: false,
          temporarilyRejected: false,
          rejections: [],
          seasonNumber: 1,
          fullSeason: false,
          episodeNumbers: [1],
          absoluteEpisodeNumbers: [1],
        }) as SonarrRelease
    );
    sonarrImpl.getReleases = async () => rawReleases;
    sonarrImpl.getEpisodes = async (seriesId) =>
      fakeEpisodes(seriesId as number, [1]);
    const demo = await setPermissions(
      'demo@seerr.dev',
      Permission.REQUEST | Permission.REQUEST_ADVANCED
    );
    const session = seedSession({
      userId: demo.id,
      mediaType: MediaType.TV,
      requestedSeasons: [1],
    });
    const agent = await loginAs('demo@seerr.dev');

    const body = await searchTvReleases(agent, session.id, 1);
    assert.equal(body.totalResults, 501);
    assert.equal(body.truncated, true);
    assert.equal(body.releases.length, 500);
    const stored = interactiveSearchSessionStore.getSession(session.id);
    assert.equal(stored?.rawReleases.size, 500);

    const grabRes = await agent
      .post(`/interactiveSearch/session/${session.id}/grab`)
      .send({
        selections: [{ releaseId: body.releases[0].id, seasonNumber: 1 }],
        fillRemaining: true,
      });
    assert.equal(grabRes.status, 200, JSON.stringify(grabRes.body));
    const grab = grabRes.body as InteractiveSearchGrabResponse;
    assert.equal(grab.status, 'partial');
    assert.match(grab.message, /follow-up actions failed/i);
    assert.equal(grab.fillRemaining.requested, true);
    assert.equal(grab.fillRemaining.seasons.length, 1);
    assert.equal(grab.fillRemaining.seasons[0].searchTriggered, false);
    assert.match(grab.fillRemaining.seasons[0].error ?? '', /truncated/i);
    assert.equal(callCount(sonarrCalls, 'searchEpisodes'), 0);
    assert.ok(interactiveSearchSessionStore.getSession(session.id));
  });

  it('maps arr timeout, auth, unreachable and generic errors without leaking credentials', async () => {
    configureRadarr();
    const demo = await setPermissions(
      'demo@seerr.dev',
      Permission.REQUEST | Permission.REQUEST_ADVANCED
    );
    const session = seedSession({ userId: demo.id, mode: 'existing' });
    const agent = await loginAs('demo@seerr.dev');

    const cases: {
      error: unknown;
      status: number;
      code: string;
    }[] = [
      {
        error: new ArrApiError('arr_timeout', 'timed out'),
        status: 504,
        code: 'arr_timeout',
      },
      {
        error: new ArrApiError('arr_auth_failed', 'auth failed'),
        status: 502,
        code: 'arr_auth_failed',
      },
      {
        error: new ArrApiError('arr_unreachable', 'unreachable'),
        status: 502,
        code: 'arr_unreachable',
      },
      {
        error: new ArrApiError('arr_error', 'internal detail test-key'),
        status: 502,
        code: 'unknown_error',
      },
    ];

    for (const testCase of cases) {
      radarrImpl.getReleases = async () => {
        throw testCase.error;
      };
      const res = await agent.get(
        `/interactiveSearch/session/${session.id}/releases?refresh=true`
      );
      assert.equal(res.status, testCase.status);
      assert.equal(res.body.code, testCase.code);
      assert.ok(!JSON.stringify(res.body).includes('test-key'));
      assert.ok(!JSON.stringify(res.body).includes('http://'));
    }
  });

  it('rejects session access for other users, missing permissions, and expired sessions', async () => {
    configureRadarr();
    radarrImpl.getReleases = async () => radarrReleases;
    const demo = await setPermissions(
      'demo@seerr.dev',
      Permission.REQUEST | Permission.REQUEST_ADVANCED
    );
    const session = seedSession({ userId: demo.id, mode: 'existing' });

    // Create another advanced user.
    const userRepo = getRepository(User);
    const other = await userRepo.save(
      new User({
        email: 'other@seerr.dev',
        username: 'other',
        permissions: Permission.REQUEST | Permission.REQUEST_ADVANCED,
        password:
          '$2b$12$Z5V2P5HZgmx4/AnWFMZN1.aD5AM1NucNi.mhNTSQ9oVtmdzu7Le/a',
        avatar: '',
      })
    );
    assert.ok(other.id);
    const otherAgent = await loginAs('other@seerr.dev');
    const forbidden = await otherAgent.get(
      `/interactiveSearch/session/${session.id}/releases`
    );
    assert.equal(forbidden.status, 403);
    assert.equal(forbidden.body.code, 'missing_permission');

    // Manager with REQUEST_ADVANCED can access another user's session.
    await setPermissions(
      'demo@seerr.dev',
      Permission.MANAGE_REQUESTS | Permission.REQUEST_ADVANCED
    );
    const managerAgent = await loginAs('demo@seerr.dev');
    const managerRes = await managerAgent.get(
      `/interactiveSearch/session/${session.id}/releases`
    );
    assert.equal(managerRes.status, 200);

    // Session owner without REQUEST_ADVANCED cannot use session routes.
    await setPermissions('demo@seerr.dev', Permission.REQUEST);
    const noAdvanced = await managerAgent.get(
      `/interactiveSearch/session/${session.id}/releases`
    );
    assert.equal(noAdvanced.status, 403);
    assert.equal(noAdvanced.body.code, 'missing_permission');

    const expired = await managerAgent.get(
      '/interactiveSearch/session/does-not-exist/releases'
    );
    assert.equal(expired.status, 404);
    assert.equal(expired.body.code, 'session_expired');
  });

  it('clears the request registry when an expired session is removed', async () => {
    configureRadarr();
    radarrImpl.getReleases = async () => radarrReleases;
    const demo = await setPermissions(
      'demo@seerr.dev',
      Permission.REQUEST | Permission.REQUEST_ADVANCED
    );
    const session = seedSession({
      userId: demo.id,
      mode: 'new',
      requestId: 140,
    });
    markInteractiveRequest(140);
    assert.equal(isInteractiveRequest(140), true);
    session.expiresAt = Date.now() - 1;
    const agent = await loginAs('demo@seerr.dev');

    const res = await agent.get(
      `/interactiveSearch/session/${session.id}/releases`
    );
    assert.equal(res.status, 404);
    assert.equal(res.body.code, 'session_expired');
    assert.equal(isInteractiveRequest(140), false);
    assert.equal(interactiveSearchSessionStore.size, 0);
  });
});

describe('interactive search grabbing', () => {
  it('grabs a movie with override, freezes monitoring, and cleans up on success', async () => {
    configureRadarr();
    radarrImpl.getReleases = async () => radarrReleases;
    const demo = await setPermissions(
      'demo@seerr.dev',
      Permission.REQUEST | Permission.REQUEST_ADVANCED
    );
    const session = seedSession({
      userId: demo.id,
      mode: 'new',
      requestId: 123,
    });
    const agent = await loginAs('demo@seerr.dev');
    const releases = await searchMovieReleases(agent, session.id);
    const selected = releases.releases[0];

    const res = await agent
      .post(`/interactiveSearch/session/${session.id}/grab`)
      .send({
        selections: [{ releaseId: selected.id }],
        fillRemaining: true,
      });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const body = res.body as InteractiveSearchGrabResponse;
    assert.equal(body.status, 'success');
    assert.deepStrictEqual(body.results, [
      { releaseId: selected.id, seasonNumber: null, success: true },
    ]);
    assert.deepStrictEqual(body.freeze, {
      movieMonitored: false,
      episodes: [],
      errors: [],
    });
    assert.deepStrictEqual(body.fillRemaining, {
      requested: false,
      seasons: [],
    });
    assert.equal(body.message, 'Selections grabbed.');

    assert.equal(callCount(radarrCalls, 'grabRelease'), 1);
    const [rawRelease, options] = radarrCalls.grabRelease[0] as [
      RadarrRelease,
      Record<string, unknown>,
    ];
    assert.equal(rawRelease.guid, 'radarr-guid-approved-1080p');
    assert.equal(options.movieId, 42);
    assert.equal(options.shouldOverride, true);
    assert.equal(callCount(radarrCalls, 'setMovieMonitored'), 1);
    assert.deepStrictEqual(radarrCalls.setMovieMonitored[0], [42, false]);

    const after = await agent.get(
      `/interactiveSearch/session/${session.id}/releases`
    );
    assert.equal(after.status, 404);
    assert.equal(after.body.code, 'session_expired');
  });

  it('keeps the session and reports per-selection cache expiry or timeout failures', async () => {
    configureRadarr();
    radarrImpl.getReleases = async () => radarrReleases;
    const demo = await setPermissions(
      'demo@seerr.dev',
      Permission.REQUEST | Permission.REQUEST_ADVANCED
    );
    const session = seedSession({
      userId: demo.id,
      mode: 'new',
      requestId: 124,
    });
    const agent = await loginAs('demo@seerr.dev');
    const releases = await searchMovieReleases(agent, session.id);
    const selected = releases.releases[0];
    radarrImpl.grabRelease = async () => {
      throw new ArrApiError('release_cache_expired', 'cache miss', {
        status: 404,
        retryable: true,
      });
    };

    const res = await agent
      .post(`/interactiveSearch/session/${session.id}/grab`)
      .send({ selections: [{ releaseId: selected.id }] });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const body = res.body as InteractiveSearchGrabResponse;
    assert.equal(body.status, 'failed');
    assert.equal(body.results[0].success, false);
    assert.deepStrictEqual(body.results[0].error, {
      code: 'release_cache_expired',
      message: "Couldn't find requested release in cache; search again.",
      retryable: true,
    });
    assert.equal(body.freeze.movieMonitored, null);
    assert.equal(callCount(radarrCalls, 'setMovieMonitored'), 0);
    assert.ok(await interactiveSearchSessionStore.getSession(session.id));

    // Session is kept for retry; second attempt can succeed.
    radarrImpl.grabRelease = async () => undefined;
    const retry = await agent
      .post(`/interactiveSearch/session/${session.id}/grab`)
      .send({ selections: [{ releaseId: selected.id }] });
    assert.equal(retry.status, 200);
    assert.equal(
      (retry.body as InteractiveSearchGrabResponse).status,
      'success'
    );
  });

  it('rejects invalid movie selections, duplicate selections, expired releases, and coverage conflicts before grabbing', async () => {
    configureRadarr();
    radarrImpl.getReleases = async () => radarrReleases;
    const demo = await setPermissions(
      'demo@seerr.dev',
      Permission.REQUEST | Permission.REQUEST_ADVANCED
    );
    const movieSession = seedSession({
      userId: demo.id,
      mode: 'existing',
    });
    const agent = await loginAs('demo@seerr.dev');
    const movieReleases = await searchMovieReleases(agent, movieSession.id);
    const firstId = movieReleases.releases[0].id;

    const empty = await agent
      .post(`/interactiveSearch/session/${movieSession.id}/grab`)
      .send({ selections: [] });
    assert.equal(empty.status, 400);
    assert.equal(empty.body.code, 'invalid_body');

    const multiple = await agent
      .post(`/interactiveSearch/session/${movieSession.id}/grab`)
      .send({
        selections: [
          { releaseId: firstId },
          { releaseId: movieReleases.releases[1].id },
        ],
      });
    assert.equal(multiple.status, 400);
    assert.equal(multiple.body.code, 'multiple_movie_selections');

    const expired = await agent
      .post(`/interactiveSearch/session/${movieSession.id}/grab`)
      .send({ selections: [{ releaseId: 'rel_missing' }] });
    assert.equal(expired.status, 409);
    assert.equal(expired.body.code, 'release_expired');
    assert.equal(expired.body.message, 'Release list expired; search again.');
    assert.equal(callCount(radarrCalls, 'grabRelease'), 0);

    // TV coverage conflicts and duplicate releases.
    configureSonarr();
    sonarrImpl.getEpisodes = async (seriesId) =>
      fakeEpisodes(seriesId as number, [1]);
    const customReleases: SonarrRelease[] = [
      {
        ...sonarrReleases[0],
        guid: 'multi-12',
        title: 'Show S01E01E02',
        fullSeason: false,
        episodeNumbers: [1, 2],
        mappedEpisodeNumbers: [1, 2],
      },
      {
        ...sonarrReleases[1],
        guid: 'single-2',
        title: 'Show S01E02',
        fullSeason: false,
        episodeNumbers: [2],
        mappedEpisodeNumbers: [2],
      },
    ];
    sonarrImpl.getReleases = async () => customReleases;
    const tvSession = seedSession({
      userId: demo.id,
      mediaType: MediaType.TV,
      requestedSeasons: [1],
    });
    const tvReleases = await searchTvReleases(agent, tvSession.id, 1);
    const multiId = tvReleases.releases.find(
      (r) => r.title === 'Show S01E01E02'
    )!.id;
    const singleId = tvReleases.releases.find(
      (r) => r.title === 'Show S01E02'
    )!.id;

    const overlap = await agent
      .post(`/interactiveSearch/session/${tvSession.id}/grab`)
      .send({
        selections: [
          { releaseId: multiId, seasonNumber: 1 },
          { releaseId: singleId, seasonNumber: 1 },
        ],
      });
    assert.equal(overlap.status, 400);
    assert.equal(overlap.body.code, 'overlapping_selections');

    const duplicate = await agent
      .post(`/interactiveSearch/session/${tvSession.id}/grab`)
      .send({
        selections: [
          { releaseId: multiId, seasonNumber: 1 },
          { releaseId: multiId, seasonNumber: 1 },
        ],
      });
    assert.equal(duplicate.status, 400);
    assert.equal(duplicate.body.code, 'invalid_body');

    const wrongSeason = await agent
      .post(`/interactiveSearch/session/${tvSession.id}/grab`)
      .send({
        selections: [{ releaseId: multiId, seasonNumber: 2 }],
      });
    assert.equal(wrongSeason.status, 400);
    assert.equal(wrongSeason.body.code, 'season_not_in_request');

    const prevalidation = await agent
      .post(`/interactiveSearch/session/${tvSession.id}/grab`)
      .send({
        selections: [
          { releaseId: multiId, seasonNumber: 1 },
          { releaseId: 'rel_expired', seasonNumber: 1 },
        ],
      });
    assert.equal(prevalidation.status, 409);
    assert.equal(prevalidation.body.code, 'release_expired');
    assert.equal(callCount(sonarrCalls, 'grabRelease'), 0);
  });

  it('grabs a TV season pack and freezes all covered episodes without fill search', async () => {
    configureSonarr();
    sonarrImpl.getEpisodes = async (seriesId) =>
      fakeEpisodes(seriesId as number, [1]);
    sonarrImpl.getReleases = async () => sonarrReleases;
    const demo = await setPermissions(
      'demo@seerr.dev',
      Permission.REQUEST | Permission.REQUEST_ADVANCED
    );
    const session = seedSession({
      userId: demo.id,
      mediaType: MediaType.TV,
      requestedSeasons: [1],
    });
    const agent = await loginAs('demo@seerr.dev');
    const releases = await searchTvReleases(agent, session.id, 1);
    const pack = releases.releases.find((release) => release.fullSeason)!;

    const res = await agent
      .post(`/interactiveSearch/session/${session.id}/grab`)
      .send({
        selections: [{ releaseId: pack.id, seasonNumber: 1 }],
        fillRemaining: true,
      });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const body = res.body as InteractiveSearchGrabResponse;
    assert.equal(body.status, 'success');
    assert.equal(callCount(sonarrCalls, 'grabRelease'), 1);
    const [, options] = sonarrCalls.grabRelease[0] as [
      SonarrRelease,
      Record<string, unknown>,
    ];
    assert.equal(options.seriesId, 9);
    assert.deepStrictEqual(options.episodeIds, [101, 102, 103, 104]);
    assert.equal(options.shouldOverride, true);
    assert.deepStrictEqual(body.freeze.episodes, [
      { seasonNumber: 1, episodeNumbers: [1, 2, 3, 4], monitored: false },
    ]);
    assert.deepStrictEqual(body.freeze.errors, []);
    assert.equal(callCount(sonarrCalls, 'setEpisodesMonitored'), 1);
    assert.deepStrictEqual(sonarrCalls.setEpisodesMonitored[0], [
      [101, 102, 103, 104],
      false,
    ]);
    assert.deepStrictEqual(body.fillRemaining, {
      requested: true,
      seasons: [
        {
          seasonNumber: 1,
          missingEpisodeNumbers: [],
          searchTriggered: false,
          error: null,
        },
      ],
    });
    assert.equal(callCount(sonarrCalls, 'searchEpisodes'), 0);
    assert.equal(
      interactiveSearchSessionStore.getSession(session.id),
      undefined
    );
  });

  it('grabs an episode release and fills remaining gaps with EpisodeSearch', async () => {
    configureSonarr();
    sonarrImpl.getEpisodes = async (seriesId) =>
      fakeEpisodes(seriesId as number, [1]);
    sonarrImpl.getReleases = async () => sonarrReleases;
    const demo = await setPermissions(
      'demo@seerr.dev',
      Permission.REQUEST | Permission.REQUEST_ADVANCED
    );
    const session = seedSession({
      userId: demo.id,
      mediaType: MediaType.TV,
      requestedSeasons: [1],
    });
    const agent = await loginAs('demo@seerr.dev');
    const releases = await searchTvReleases(agent, session.id, 1);
    const single = releases.releases.find(
      (release) => !release.fullSeason && release.episodeCount === 1
    )!;

    const res = await agent
      .post(`/interactiveSearch/session/${session.id}/grab`)
      .send({
        selections: [{ releaseId: single.id, seasonNumber: 1 }],
        fillRemaining: true,
      });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const body = res.body as InteractiveSearchGrabResponse;
    assert.equal(body.status, 'success');
    const [, options] = sonarrCalls.grabRelease[0] as [
      SonarrRelease,
      Record<string, unknown>,
    ];
    assert.deepStrictEqual(options.episodeIds, [101]);
    assert.equal(callCount(sonarrCalls, 'setEpisodesMonitored'), 2);
    assert.deepStrictEqual(sonarrCalls.setEpisodesMonitored[0], [[101], false]);
    assert.deepStrictEqual(sonarrCalls.setEpisodesMonitored[1], [
      [102, 103, 104],
      true,
    ]);
    assert.equal(callCount(sonarrCalls, 'searchEpisodes'), 1);
    assert.deepStrictEqual(sonarrCalls.searchEpisodes[0], [[102, 103, 104]]);
    assert.deepStrictEqual(body.freeze.episodes, [
      { seasonNumber: 1, episodeNumbers: [1], monitored: false },
    ]);
    assert.deepStrictEqual(body.fillRemaining, {
      requested: true,
      seasons: [
        {
          seasonNumber: 1,
          missingEpisodeNumbers: [2, 3, 4],
          searchTriggered: true,
          error: null,
        },
      ],
    });
  });

  it('returns partial and keeps the session when freeze or fill follow-up fails', async () => {
    configureRadarr();
    radarrImpl.getReleases = async () => radarrReleases;
    radarrImpl.setMovieMonitored = async () => {
      throw new ArrApiError('arr_unreachable', 'unreachable');
    };
    const demo = await setPermissions(
      'demo@seerr.dev',
      Permission.REQUEST | Permission.REQUEST_ADVANCED
    );
    const movieSession = seedSession({
      userId: demo.id,
      mode: 'new',
      requestId: 130,
    });
    markInteractiveRequest(130);
    const agent = await loginAs('demo@seerr.dev');
    const movieReleases = await searchMovieReleases(agent, movieSession.id);

    const movieRes = await agent
      .post(`/interactiveSearch/session/${movieSession.id}/grab`)
      .send({ selections: [{ releaseId: movieReleases.releases[0].id }] });
    assert.equal(movieRes.status, 200, JSON.stringify(movieRes.body));
    const movieBody = movieRes.body as InteractiveSearchGrabResponse;
    assert.equal(movieBody.status, 'partial');
    assert.equal(movieBody.results[0].success, true);
    assert.equal(movieBody.freeze.errors.length, 1);
    assert.match(movieBody.message, /follow-up actions failed/i);
    assert.ok(await interactiveSearchSessionStore.getSession(movieSession.id));
    assert.equal(isInteractiveRequest(130), true);

    configureSonarr();
    sonarrImpl.getEpisodes = async (seriesId) =>
      fakeEpisodes(seriesId as number, [1]);
    sonarrImpl.getReleases = async () => sonarrReleases;
    sonarrImpl.searchEpisodes = async () => {
      throw new ArrApiError('arr_unreachable', 'unreachable');
    };
    const tvSession = seedSession({
      userId: demo.id,
      mode: 'new',
      mediaType: MediaType.TV,
      requestedSeasons: [1],
      requestId: 131,
    });
    markInteractiveRequest(131);
    const tvReleases = await searchTvReleases(agent, tvSession.id, 1);
    const single = tvReleases.releases.find(
      (release) => !release.fullSeason && release.episodeCount === 1
    )!;

    const tvRes = await agent
      .post(`/interactiveSearch/session/${tvSession.id}/grab`)
      .send({
        selections: [{ releaseId: single.id, seasonNumber: 1 }],
        fillRemaining: true,
      });
    assert.equal(tvRes.status, 200, JSON.stringify(tvRes.body));
    const tvBody = tvRes.body as InteractiveSearchGrabResponse;
    assert.equal(tvBody.status, 'partial');
    assert.equal(tvBody.results[0].success, true);
    assert.deepStrictEqual(tvBody.freeze.errors, []);
    assert.equal(tvBody.fillRemaining.seasons[0].searchTriggered, false);
    assert.match(
      tvBody.fillRemaining.seasons[0].error ?? '',
      /fill remaining/i
    );
    assert.match(tvBody.message, /follow-up actions failed/i);
    assert.ok(await interactiveSearchSessionStore.getSession(tvSession.id));
    assert.equal(isInteractiveRequest(131), true);
  });

  it('keeps partial failures selected, freezes only successful picks, and skips fill for that season', async () => {
    configureSonarr();
    sonarrImpl.getEpisodes = async (seriesId) =>
      fakeEpisodes(seriesId as number, [1]);
    const customReleases: SonarrRelease[] = [
      {
        ...sonarrReleases[2],
        guid: 'approved-ep1',
        title: 'Show S01E01',
        fullSeason: false,
        episodeNumbers: [1],
        mappedEpisodeNumbers: [1],
        mappedEpisodeInfo: [
          { id: 101, seasonNumber: 1, episodeNumber: 1, title: 'Pilot' },
        ],
        approved: true,
        rejected: false,
        temporarilyRejected: false,
        rejections: [],
      },
      {
        ...sonarrReleases[2],
        guid: 'approved-ep2',
        title: 'Show S01E02',
        fullSeason: false,
        episodeNumbers: [2],
        mappedEpisodeNumbers: [2],
        mappedEpisodeInfo: [
          { id: 102, seasonNumber: 1, episodeNumber: 2, title: 'Second' },
        ],
        approved: true,
        rejected: false,
        temporarilyRejected: false,
        rejections: [],
      },
    ];
    sonarrImpl.getReleases = async () => customReleases;
    let grabCount = 0;
    sonarrImpl.grabRelease = async () => {
      grabCount += 1;
      if (grabCount === 2) {
        throw new ArrApiError('arr_error', 'failed second');
      }
    };
    const demo = await setPermissions(
      'demo@seerr.dev',
      Permission.REQUEST | Permission.REQUEST_ADVANCED
    );
    const session = seedSession({
      userId: demo.id,
      mediaType: MediaType.TV,
      requestedSeasons: [1],
    });
    const agent = await loginAs('demo@seerr.dev');
    const releases = await searchTvReleases(agent, session.id, 1);
    const firstId = releases.releases.find((r) => r.title.endsWith('E01'))!.id;
    const secondId = releases.releases.find((r) => r.title.endsWith('E02'))!.id;

    const res = await agent
      .post(`/interactiveSearch/session/${session.id}/grab`)
      .send({
        selections: [
          { releaseId: firstId, seasonNumber: 1 },
          { releaseId: secondId, seasonNumber: 1 },
        ],
        fillRemaining: true,
      });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const body = res.body as InteractiveSearchGrabResponse;
    assert.equal(body.status, 'partial');
    assert.equal(
      body.message,
      'Some selections could not be grabbed. Your selections are kept for retry.'
    );
    assert.equal(body.results.length, 2);
    assert.deepStrictEqual(body.results[0], {
      releaseId: firstId,
      seasonNumber: 1,
      success: true,
    });
    assert.equal(body.results[1].success, false);
    assert.equal(body.results[1].error?.code, 'grab_failed');
    assert.equal(body.results[1].error?.retryable, true);

    // Only episode 1 was frozen.
    assert.deepStrictEqual(body.freeze.episodes, [
      { seasonNumber: 1, episodeNumbers: [1], monitored: false },
    ]);
    assert.equal(callCount(sonarrCalls, 'setEpisodesMonitored'), 1);
    assert.deepStrictEqual(sonarrCalls.setEpisodesMonitored[0], [[101], false]);

    // Fill remaining skipped because a selection failed.
    assert.deepStrictEqual(body.fillRemaining, {
      requested: true,
      seasons: [
        {
          seasonNumber: 1,
          missingEpisodeNumbers: [3, 4],
          searchTriggered: false,
          error:
            'Not all selections in this season were grabbed; fill remaining skipped.',
        },
      ],
    });
    assert.equal(callCount(sonarrCalls, 'searchEpisodes'), 0);
    assert.ok(await interactiveSearchSessionStore.getSession(session.id));
  });
});

describe('interactive search use profile settings', () => {
  it('sets a movie monitored, triggers MoviesSearch, and cleans up on success', async () => {
    configureRadarr();
    const demo = await setPermissions(
      'demo@seerr.dev',
      Permission.REQUEST | Permission.REQUEST_ADVANCED
    );
    const session = seedSession({
      userId: demo.id,
      mode: 'new',
      requestId: 200,
    });
    const agent = await loginAs('demo@seerr.dev');

    const res = await agent
      .post(`/interactiveSearch/session/${session.id}/use-profile-settings`)
      .send({});
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const body = res.body as InteractiveSearchUseProfileResponse;
    assert.equal(body.success, true);
    assert.deepStrictEqual(body.monitored, {
      movie: true,
      seasons: [],
      episodes: [],
    });
    assert.deepStrictEqual(body.searches, {
      movie: true,
      seasons: [],
    });
    assert.deepStrictEqual(body.errors, []);
    assert.deepStrictEqual(radarrCalls.setMovieMonitored[0], [42, true]);
    assert.deepStrictEqual(radarrCalls.searchMovie[0], [42, true]);
    assert.equal(callCount(radarrCalls, 'addMovieUnmonitored'), 0);
    assert.equal(
      interactiveSearchSessionStore.getSession(session.id),
      undefined
    );
  });

  it('reports movie search failures without masking monitoring success', async () => {
    configureRadarr();
    radarrImpl.searchMovie = async () => {
      throw new ArrApiError('arr_timeout', 'timeout');
    };
    const demo = await setPermissions(
      'demo@seerr.dev',
      Permission.REQUEST | Permission.REQUEST_ADVANCED
    );
    const session = seedSession({ userId: demo.id, mode: 'existing' });
    const agent = await loginAs('demo@seerr.dev');

    const res = await agent
      .post(`/interactiveSearch/session/${session.id}/use-profile-settings`)
      .send({});
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const body = res.body as InteractiveSearchUseProfileResponse;
    assert.equal(body.success, false);
    assert.equal(body.monitored.movie, true);
    assert.equal(body.searches.movie, false);
    assert.equal(body.errors.length, 1);
    assert.match(body.errors[0], /timed out/i);
    assert.ok(await interactiveSearchSessionStore.getSession(session.id));
  });

  it('restores TV monitoring and seasons, preserving profile settings, and searches requested seasons for new flow', async () => {
    configureSonarr();
    const episodes = fakeEpisodes(9, [1, 2]);
    // Season 1 has unmonitored episodes, season 2 remains monitored.
    episodes
      .filter((episode) => episode.seasonNumber === 2)
      .forEach((episode) => {
        episode.monitored = true;
      });
    sonarrImpl.getEpisodes = async () => episodes;
    const demo = await setPermissions(
      'demo@seerr.dev',
      Permission.REQUEST | Permission.REQUEST_ADVANCED
    );
    const session = seedSession({
      userId: demo.id,
      mode: 'new',
      mediaType: MediaType.TV,
      requestedSeasons: [1],
      seasons: [
        { seasonNumber: 1, episodeCount: 4, monitored: false },
        { seasonNumber: 2, episodeCount: 4, monitored: true },
      ],
    });
    interactiveSearchSessionStore.recordFrozenEpisodes(session, 1, [1, 2]);
    interactiveSearchSessionStore.recordFrozenEpisodes(session, 2, [3]);
    const agent = await loginAs('demo@seerr.dev');

    const res = await agent
      .post(`/interactiveSearch/session/${session.id}/use-profile-settings`)
      .send({});
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const body = res.body as InteractiveSearchUseProfileResponse;
    assert.equal(body.success, true);
    assert.deepStrictEqual(body.monitored, {
      movie: false,
      seasons: [1],
      episodes: [1, 2],
    });
    assert.deepStrictEqual(body.searches, {
      movie: null,
      seasons: [{ seasonNumber: 1, triggered: true, error: null }],
    });
    assert.deepStrictEqual(body.errors, []);
    assert.deepStrictEqual(sonarrCalls.setSeriesMonitored[0], [9, true]);
    assert.deepStrictEqual(sonarrCalls.setSeasonsMonitored[0], [9, [1], true]);
    assert.deepStrictEqual(sonarrCalls.setEpisodesMonitored[0], [
      [101, 102],
      true,
    ]);
    assert.deepStrictEqual(sonarrCalls.searchSeason, [[9, 1]]);
    assert.equal(
      interactiveSearchSessionStore.getSession(session.id),
      undefined
    );
  });

  it('leaves pre-existing unmonitored episodes untouched when none were frozen', async () => {
    configureSonarr();
    const episodes = fakeEpisodes(9, [1]);
    sonarrImpl.getEpisodes = async () => episodes;
    const demo = await setPermissions(
      'demo@seerr.dev',
      Permission.REQUEST | Permission.REQUEST_ADVANCED
    );
    const session = seedSession({
      userId: demo.id,
      mode: 'existing',
      mediaType: MediaType.TV,
      seasons: [{ seasonNumber: 1, episodeCount: 4, monitored: false }],
      requestedSeasons: [1],
    });
    const agent = await loginAs('demo@seerr.dev');

    const res = await agent
      .post(`/interactiveSearch/session/${session.id}/use-profile-settings`)
      .send({ seasons: [1] });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const body = res.body as InteractiveSearchUseProfileResponse;
    assert.equal(body.success, true);
    assert.deepStrictEqual(body.monitored.seasons, [1]);
    assert.deepStrictEqual(body.monitored.episodes, []);
    assert.equal(callCount(sonarrCalls, 'setEpisodesMonitored'), 0);
    assert.deepStrictEqual(sonarrCalls.setSeasonsMonitored[0], [9, [1], true]);
  });

  it('uses all non-special seasons for existing TV defaults, validates overrides, and reports partial search failures', async () => {
    configureSonarr();
    sonarrImpl.getEpisodes = async () => fakeEpisodes(9, [1, 2]);
    let searchCalls = 0;
    sonarrImpl.searchSeason = async () => {
      searchCalls += 1;
      if (searchCalls === 2) {
        throw new ArrApiError('arr_unreachable', 'unreachable');
      }
    };
    const demo = await setPermissions(
      'demo@seerr.dev',
      Permission.REQUEST | Permission.REQUEST_ADVANCED
    );
    const session = seedSession({
      userId: demo.id,
      mode: 'existing',
      mediaType: MediaType.TV,
      seasons: [
        { seasonNumber: 0, episodeCount: 2, monitored: true },
        { seasonNumber: 1, episodeCount: 4, monitored: true },
        { seasonNumber: 2, episodeCount: 4, monitored: true },
      ],
    });
    const agent = await loginAs('demo@seerr.dev');

    const empty = await agent
      .post(`/interactiveSearch/session/${session.id}/use-profile-settings`)
      .send({ seasons: [] });
    assert.equal(empty.status, 400);
    assert.equal(empty.body.code, 'invalid_season');

    const notAllowed = await agent
      .post(`/interactiveSearch/session/${session.id}/use-profile-settings`)
      .send({ seasons: [3] });
    assert.equal(notAllowed.status, 409);
    assert.equal(notAllowed.body.code, 'season_not_in_request');

    const res = await agent
      .post(`/interactiveSearch/session/${session.id}/use-profile-settings`)
      .send({});
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const body = res.body as InteractiveSearchUseProfileResponse;
    assert.equal(body.success, false);
    assert.deepStrictEqual(body.monitored.seasons, [1, 2]);
    assert.deepStrictEqual(
      sonarrCalls.searchSeason.map((call) => call),
      [
        [9, 1],
        [9, 2],
      ]
    );
    assert.deepStrictEqual(body.searches.seasons, [
      { seasonNumber: 1, triggered: true, error: null },
      {
        seasonNumber: 2,
        triggered: false,
        error:
          'Failed to start search for season 2: Radarr/Sonarr is unreachable.',
      },
    ]);
    assert.equal(body.errors.length, 1);
    assert.ok(await interactiveSearchSessionStore.getSession(session.id));
  });
});

describe('interactive search rollback', () => {
  it('rolls back a new movie flow: removes arr title without files then deletes request and updates media', async () => {
    configureRadarr();
    await setPermissions('demo@seerr.dev', advancedMoviePermissions);
    const agent = await loginAs('demo@seerr.dev');
    const createRes = await agent
      .post('/interactiveSearch/request')
      .send({ mediaType: 'movie', mediaId: 603 });
    assert.equal(createRes.status, 201, JSON.stringify(createRes.body));
    const create = createRes.body as InteractiveSearchCreateResponse;
    radarrImpl.getQueue = async () => [];

    const res = await agent.delete(
      `/interactiveSearch/session/${create.sessionId}`
    );
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const body = res.body as InteractiveSearchRollbackResponse;
    assert.deepStrictEqual(body, {
      rolledBack: true,
      reason: null,
      keptTitle: false,
      deletedRequest: true,
      removedFromArr: true,
    });
    assert.equal(callCount(radarrCalls, 'removeMovieById'), 1);
    assert.deepStrictEqual(radarrCalls.removeMovieById[0], [
      42,
      { deleteFiles: false, addImportExclusion: false },
    ]);
    assert.equal(await getRepository(MediaRequest).count(), 0);
    assert.equal(isInteractiveRequest(create.request.id), false);
    assert.equal(
      interactiveSearchSessionStore.getSession(create.sessionId),
      undefined
    );
    const media = await getRepository(Media).findOneOrFail({
      where: { tmdbId: 603, mediaType: MediaType.MOVIE },
    });
    assert.equal(media.status, MediaStatus.UNKNOWN);
  });

  it('cleans up existing-title and existing-arr sessions without deleting titles or requests', async () => {
    configureRadarr();
    const demo = await setPermissions(
      'demo@seerr.dev',
      Permission.REQUEST | Permission.REQUEST_ADVANCED
    );
    await getRepository(Media).save(
      new Media({
        mediaType: MediaType.MOVIE,
        tmdbId: 603,
        status: MediaStatus.PROCESSING,
        status4k: MediaStatus.UNKNOWN,
        serviceId: 0,
        externalServiceId: 42,
      })
    );
    const agent = await loginAs('demo@seerr.dev');
    const targetRes = await agent.get(
      '/interactiveSearch/target?mediaType=movie&mediaId=603'
    );
    assert.equal(targetRes.status, 200, JSON.stringify(targetRes.body));
    const target = targetRes.body as InteractiveSearchTargetResponse;

    const existingRes = await agent.delete(
      `/interactiveSearch/session/${target.sessionId}`
    );
    assert.equal(existingRes.status, 200);
    const existingBody = existingRes.body as InteractiveSearchRollbackResponse;
    assert.equal(existingBody.rolledBack, false);
    assert.equal(existingBody.reason, 'existing_title');
    assert.equal(existingBody.keptTitle, true);
    assert.equal(existingBody.deletedRequest, false);
    assert.equal(existingBody.removedFromArr, false);
    assert.equal(callCount(radarrCalls, 'removeMovieById'), 0);
    assert.ok(!demo.id ? false : true);

    // Existing title flow just cleans up.
    await setPermissions('demo@seerr.dev', advancedMoviePermissions);
    configureRadarr();
    radarrImpl.getLibraryMoviesByTmdbId = async () => [
      {
        id: 77,
        title: 'Existing',
        titleSlug: 'existing',
        tmdbId: 604,
        hasFile: false,
      } as unknown as RadarrMovie,
    ];
    const createRes = await agent
      .post('/interactiveSearch/request')
      .send({ mediaType: 'movie', mediaId: 604 });
    assert.equal(createRes.status, 201, JSON.stringify(createRes.body));
    const created = createRes.body as InteractiveSearchCreateResponse;
    const newExistingRes = await agent.delete(
      `/interactiveSearch/session/${created.sessionId}`
    );
    assert.equal(newExistingRes.status, 200);
    const newExistingBody =
      newExistingRes.body as InteractiveSearchRollbackResponse;
    assert.equal(newExistingBody.reason, 'not_created_by_flow');
    assert.equal(newExistingBody.keptTitle, true);
    assert.equal(newExistingBody.deletedRequest, false);
    assert.equal(callCount(radarrCalls, 'removeMovieById'), 0);
    assert.equal(await getRepository(MediaRequest).count(), 1);
  });

  it('blocks rollback for has_file, active_download, other_requests, missing or terminal request', async () => {
    configureRadarr();
    await setPermissions('demo@seerr.dev', advancedMoviePermissions);
    const agent = await loginAs('demo@seerr.dev');

    const makeSession = async (tmdbId: number) => {
      getMovieImpl = async ({ movieId }) =>
        fakeTmdbMovie(movieId, `Movie ${movieId}`);
      radarrImpl.getLibraryMoviesByTmdbId = async () => [];
      const res = await agent
        .post('/interactiveSearch/request')
        .send({ mediaType: 'movie', mediaId: tmdbId });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      return res.body as InteractiveSearchCreateResponse;
    };

    // has_file
    let created = await makeSession(801);
    radarrImpl.getMovie = async (options) => ({
      ...((await defaultRadarrImpls().getMovie(options)) as Record<
        string,
        unknown
      >),
      hasFile: true,
    });
    let res = await agent.delete(
      `/interactiveSearch/session/${created.sessionId}`
    );
    assert.equal(res.status, 200);
    let body = res.body as InteractiveSearchRollbackResponse;
    assert.equal(body.rolledBack, false);
    assert.equal(body.reason, 'has_file');
    assert.equal(body.keptTitle, true);
    assert.equal(body.deletedRequest, false);
    assert.equal(body.removedFromArr, false);
    assert.equal(callCount(radarrCalls, 'removeMovieById'), 0);
    assert.equal(await getRepository(MediaRequest).count(), 1);

    // active_download
    created = await makeSession(802);
    radarrImpl.getMovie = async (options) =>
      defaultRadarrImpls().getMovie(options);
    radarrImpl.getQueue = async () => [
      {
        id: 1,
        movieId: 42,
        seriesId: undefined,
        status: 'downloading',
      },
    ];
    res = await agent.delete(`/interactiveSearch/session/${created.sessionId}`);
    body = res.body as InteractiveSearchRollbackResponse;
    assert.equal(body.reason, 'active_download');
    assert.equal(callCount(radarrCalls, 'removeMovieById'), 0);

    // other_requests
    created = await makeSession(803);
    radarrImpl.getQueue = async () => [];
    const requestRepo = getRepository(MediaRequest);
    const originalRequest = await requestRepo.findOneOrFail({
      where: { id: created.request.id },
      relations: { media: true },
    });
    const otherUser = await getRepository(User).findOneOrFail({
      where: { email: 'admin@seerr.dev' },
    });
    await requestRepo.save(
      new MediaRequest({
        type: MediaType.MOVIE,
        status: MediaRequestStatus.PENDING,
        media: originalRequest.media,
        requestedBy: otherUser,
        is4k: false,
      })
    );
    res = await agent.delete(`/interactiveSearch/session/${created.sessionId}`);
    body = res.body as InteractiveSearchRollbackResponse;
    assert.equal(body.reason, 'other_requests');
    assert.equal(callCount(radarrCalls, 'removeMovieById'), 0);

    // request_missing
    configureRadarr();
    await setPermissions('demo@seerr.dev', advancedMoviePermissions);
    created = await makeSession(804);
    await requestRepo.remove(
      await requestRepo.findOneOrFail({
        where: { id: created.request.id },
        relations: { media: true, seasons: true },
      })
    );
    res = await agent.delete(`/interactiveSearch/session/${created.sessionId}`);
    body = res.body as InteractiveSearchRollbackResponse;
    assert.equal(body.reason, 'request_missing');
    assert.equal(body.keptTitle, true);

    // terminal request
    created = await makeSession(805);
    const requestToComplete = await requestRepo.findOneOrFail({
      where: { id: created.request.id },
      relations: { media: true, seasons: true },
    });
    requestToComplete.status = MediaRequestStatus.COMPLETED;
    await requestRepo.save(requestToComplete);
    res = await agent.delete(`/interactiveSearch/session/${created.sessionId}`);
    body = res.body as InteractiveSearchRollbackResponse;
    assert.equal(body.rolledBack, false);
    assert.equal(body.keptTitle, true);
    assert.equal(body.reason, 'request_not_active');
    assert.equal(callCount(radarrCalls, 'removeMovieById'), 0);
  });

  it('reports partial rollback failures and allows retry to finish cleanup', async () => {
    configureRadarr();
    await setPermissions('demo@seerr.dev', advancedMoviePermissions);
    const agent = await loginAs('demo@seerr.dev');

    const createRes = await agent
      .post('/interactiveSearch/request')
      .send({ mediaType: 'movie', mediaId: 603 });
    assert.equal(createRes.status, 201);
    const created = createRes.body as InteractiveSearchCreateResponse;
    radarrImpl.removeMovieById = async () => {
      throw new ArrApiError('arr_unreachable', 'unreachable');
    };

    let res = await agent.delete(
      `/interactiveSearch/session/${created.sessionId}`
    );
    assert.equal(res.status, 200, JSON.stringify(res.body));
    let body = res.body as InteractiveSearchRollbackResponse;
    assert.equal(body.rolledBack, false);
    assert.equal(body.reason, 'arr_removal_failed');
    assert.equal(body.keptTitle, true);
    assert.equal(body.deletedRequest, false);
    assert.equal(body.removedFromArr, false);
    assert.equal(await getRepository(MediaRequest).count(), 1);
    assert.ok(isInteractiveRequest(created.request.id));
    assert.ok(interactiveSearchSessionStore.getSession(created.sessionId));

    // Retry after arr removal begins working.
    radarrImpl.removeMovieById = async () => undefined;
    res = await agent.delete(`/interactiveSearch/session/${created.sessionId}`);
    body = res.body as InteractiveSearchRollbackResponse;
    assert.equal(body.rolledBack, true);
    assert.equal(callCount(radarrCalls, 'removeMovieById'), 2);
  });

  it('reports request deletion failure after arr removal and completes on retry without removing arr twice', async () => {
    configureRadarr();
    await setPermissions('demo@seerr.dev', advancedMoviePermissions);
    const agent = await loginAs('demo@seerr.dev');
    const createRes = await agent
      .post('/interactiveSearch/request')
      .send({ mediaType: 'movie', mediaId: 603 });
    assert.equal(createRes.status, 201);
    const created = createRes.body as InteractiveSearchCreateResponse;
    const requestRepo = getRepository(MediaRequest);
    const removeMock = mock.method(requestRepo, 'remove', async () => {
      throw new Error('database failure');
    });

    let res = await agent.delete(
      `/interactiveSearch/session/${created.sessionId}`
    );
    assert.equal(res.status, 200, JSON.stringify(res.body));
    let body = res.body as InteractiveSearchRollbackResponse;
    assert.equal(body.rolledBack, false);
    assert.equal(body.reason, 'request_deletion_failed');
    assert.equal(body.keptTitle, false);
    assert.equal(body.deletedRequest, false);
    assert.equal(body.removedFromArr, true);
    assert.equal(callCount(radarrCalls, 'removeMovieById'), 1);
    assert.equal(await requestRepo.count(), 1);
    assert.ok(isInteractiveRequest(created.request.id));
    assert.ok(interactiveSearchSessionStore.getSession(created.sessionId));

    // Retry: array title is already gone (404), request deletion succeeds.
    removeMock.mock.restore();
    radarrImpl.getMovie = async () => {
      throw {
        response: { status: 404 },
      };
    };
    res = await agent.delete(`/interactiveSearch/session/${created.sessionId}`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    body = res.body as InteractiveSearchRollbackResponse;
    assert.equal(body.rolledBack, true);
    assert.equal(body.deletedRequest, true);
    assert.equal(body.removedFromArr, true);
    assert.equal(callCount(radarrCalls, 'removeMovieById'), 1);
    assert.equal(await requestRepo.count(), 0);
  });

  it('rolls back a new TV flow and updates season/media statuses', async () => {
    configureSonarr();
    await setPermissions('demo@seerr.dev', advancedTvPermissions);
    const agent = await loginAs('demo@seerr.dev');
    const createRes = await agent
      .post('/interactiveSearch/request')
      .send({ mediaType: 'tv', mediaId: 1399, seasons: [1] });
    assert.equal(createRes.status, 201, JSON.stringify(createRes.body));
    const created = createRes.body as InteractiveSearchCreateResponse;
    sonarrImpl.getEpisodes = async () => [];
    sonarrImpl.getQueue = async () => [];
    const mediaRepo = getRepository(Media);
    const createdMedia = await mediaRepo.findOneOrFail({
      where: { id: created.request.media.id },
    });
    await getRepository(Season).save(
      new Season({
        seasonNumber: 1,
        status: MediaStatus.PROCESSING,
        status4k: MediaStatus.UNKNOWN,
        media: Promise.resolve(createdMedia),
      })
    );

    const res = await agent.delete(
      `/interactiveSearch/session/${created.sessionId}`
    );
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const body = res.body as InteractiveSearchRollbackResponse;
    assert.equal(body.rolledBack, true);
    assert.equal(callCount(sonarrCalls, 'removeSeriesById'), 1);
    assert.deepStrictEqual(sonarrCalls.removeSeriesById[0], [
      9,
      { deleteFiles: false, addImportExclusion: false },
    ]);
    assert.equal(await getRepository(MediaRequest).count(), 0);
    const media = await getRepository(Media).findOneOrFail({
      where: { tmdbId: 1399, mediaType: MediaType.TV },
      relations: { seasons: true },
    });
    assert.equal(media.status, MediaStatus.UNKNOWN);
    assert.equal(media.seasons[0]?.status, MediaStatus.UNKNOWN);
  });
});
