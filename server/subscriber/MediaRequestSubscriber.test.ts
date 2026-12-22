import type { RadarrMovieOptions } from '@server/api/servarr/radarr';
import RadarrAPI from '@server/api/servarr/radarr';
import type { AddSeriesOptions } from '@server/api/servarr/sonarr';
import SonarrAPI from '@server/api/servarr/sonarr';
import TheMovieDb from '@server/api/themoviedb';
import { ANIME_KEYWORD_ID } from '@server/api/themoviedb/constants';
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
import MediaRequest from '@server/entity/MediaRequest';
import Season from '@server/entity/Season';
import SeasonRequest from '@server/entity/SeasonRequest';
import { User } from '@server/entity/User';
import {
  clearAllInteractiveRequests,
  clearInteractiveRequest,
  isInteractiveRequest,
  markInteractiveRequest,
} from '@server/lib/interactiveSearch/registry';
import { Notification } from '@server/lib/notifications';
import { Permission } from '@server/lib/permissions';
import type { RadarrSettings, SonarrSettings } from '@server/lib/settings';
import { getSettings } from '@server/lib/settings';
import { MediaRequestSubscriber } from '@server/subscriber/MediaRequestSubscriber';
import { setupTestDb } from '@server/test/db';
import assert from 'node:assert/strict';
import { beforeEach, describe, it, mock } from 'node:test';

function fakeTmdbMovie(tmdbId: number): TmdbMovieDetails {
  return {
    id: tmdbId,
    title: 'Test Movie',
    original_title: 'Test Movie',
    overview: '',
    release_date: '2024-01-01',
    poster_path: '',
    genres: [],
    original_language: 'en',
    keywords: { keywords: [] },
    external_ids: {},
    videos: { results: [] },
  } as unknown as TmdbMovieDetails;
}

function fakeTmdbShow(
  tmdbId: number,
  keywordIds: number[] = []
): TmdbTvDetails {
  return {
    id: tmdbId,
    content_ratings: { results: [] },
    created_by: [],
    episode_run_time: [],
    first_air_date: '2024-01-01',
    genres: [],
    homepage: '',
    in_production: false,
    languages: ['en'],
    last_air_date: '2024-01-01',
    name: 'Test Show',
    networks: [],
    number_of_episodes: 10,
    number_of_seasons: 1,
    origin_country: ['US'],
    original_language: 'en',
    original_name: 'Test Show',
    overview: '',
    popularity: 0,
    production_companies: [],
    production_countries: [],
    spoken_languages: [],
    seasons: [
      {
        id: 1,
        air_date: '2024-01-01',
        episode_count: 10,
        name: 'Season 1',
        overview: '',
        season_number: 1,
      },
    ],
    status: 'Ended',
    type: 'Scripted',
    vote_average: 0,
    vote_count: 0,
    aggregate_credits: { cast: [] },
    credits: { crew: [] },
    external_ids: { tvdb_id: 550 },
    keywords: {
      results: keywordIds.map((id) => ({ id, name: `keyword-${id}` })),
    },
    videos: { results: [] },
  } as unknown as TmdbTvDetails;
}

let getTvShowImpl: () => Promise<TmdbTvDetails> = async () => fakeTmdbShow(1);

Object.defineProperty(TheMovieDb.prototype, 'getTvShow', {
  set() {},
  get() {
    return async () => getTvShowImpl();
  },
  configurable: true,
});

let getMovieImpl: (args: {
  movieId: number;
  language?: string;
}) => Promise<TmdbMovieDetails> = async ({ movieId }) => fakeTmdbMovie(movieId);

Object.defineProperty(TheMovieDb.prototype, 'getMovie', {
  set() {},
  get() {
    return async (args: { movieId: number; language?: string }) =>
      getMovieImpl(args);
  },
  configurable: true,
});

let addSeriesOptions: AddSeriesOptions | null = null;
let addSeriesCallCount = 0;

Object.defineProperty(SonarrAPI.prototype, 'addSeries', {
  set() {},
  get() {
    return async (options: AddSeriesOptions) => {
      addSeriesOptions = options;
      addSeriesCallCount += 1;
      return { id: 1, titleSlug: 'test-show' };
    };
  },
  configurable: true,
});

let addMovieOptions: RadarrMovieOptions | null = null;
let addMovieCallCount = 0;

Object.defineProperty(RadarrAPI.prototype, 'addMovie', {
  set() {},
  get() {
    return async (options: RadarrMovieOptions) => {
      addMovieOptions = options;
      addMovieCallCount += 1;
      return { id: 2, titleSlug: 'test-movie' };
    };
  },
  configurable: true,
});

const sendNotificationMock = mock.method(
  MediaRequest,
  'sendNotification',
  async () => undefined
).mock;

setupTestDb();

function configureSonarr(overrides: Partial<SonarrSettings> = {}): void {
  const settings = getSettings();
  settings.sonarr = [
    {
      id: 0,
      name: 'Sonarr',
      hostname: 'localhost',
      port: 8989,
      apiKey: 'test-key',
      baseUrl: '',
      useSsl: false,
      activeProfileId: 1,
      activeDirectory: '/tv',
      activeLanguageProfileId: 1,
      activeAnimeProfileId: undefined,
      activeAnimeDirectory: '',
      activeAnimeLanguageProfileId: undefined,
      animeTags: [],
      is4k: false,
      enableSeasonFolders: true,
      tags: [],
      isDefault: true,
      syncEnabled: true,
      preventSearch: false,
      externalUrl: '',
      ...overrides,
    },
  ] as SonarrSettings[];
  settings.radarr = [];
}

function configureRadarr(overrides: Partial<RadarrSettings> = {}): void {
  const settings = getSettings();
  settings.radarr = [
    {
      id: 0,
      name: 'Radarr',
      hostname: 'localhost',
      port: 7878,
      apiKey: 'test-key',
      baseUrl: '',
      useSsl: false,
      activeProfileId: 1,
      activeDirectory: '/movies',
      minimumAvailability: 'released',
      is4k: false,
      tags: [],
      isDefault: true,
      syncEnabled: true,
      preventSearch: false,
      externalUrl: '',
      ...overrides,
    },
  ] as RadarrSettings[];
  settings.sonarr = [];
}

async function setDemoPermissions(permissions: number): Promise<User> {
  const userRepo = getRepository(User);
  const requester = await userRepo.findOneOrFail({
    where: { email: 'demo@seerr.dev' },
  });
  requester.permissions = permissions;
  return userRepo.save(requester);
}

async function flushAsync(): Promise<void> {
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
}

async function seedApprovedTvRequest(
  overrides: Partial<MediaRequest> = {}
): Promise<MediaRequest> {
  const userRepo = getRepository(User);
  const mediaRepo = getRepository(Media);
  const requestRepo = getRepository(MediaRequest);

  const requestedBy = await userRepo.findOneOrFail({
    where: { email: 'demo@seerr.dev' },
  });

  const media = await mediaRepo.save(
    new Media({
      mediaType: MediaType.TV,
      tmdbId: 1050,
      tvdbId: 550,
      status: MediaStatus.PROCESSING,
      status4k: MediaStatus.UNKNOWN,
      seasons: [
        new Season({
          seasonNumber: 1,
          status: MediaStatus.PROCESSING,
          status4k: MediaStatus.UNKNOWN,
        }),
      ],
    })
  );

  const created = await requestRepo.save(
    new MediaRequest({
      type: MediaType.TV,
      status: MediaRequestStatus.PENDING,
      media,
      requestedBy,
      is4k: false,
      seasons: [
        new SeasonRequest({
          seasonNumber: 1,
          status: MediaRequestStatus.PENDING,
        }),
      ],
      ...overrides,
    })
  );

  const request = await requestRepo.findOneOrFail({
    where: { id: created.id },
    relations: { requestedBy: true, media: true, seasons: true },
  });

  // Approved in memory only, as saving it would dispatch through the subscriber
  request.status = MediaRequestStatus.APPROVED;

  return request;
}

async function sendToSonarr(request: MediaRequest): Promise<void> {
  const subscriber = new MediaRequestSubscriber();
  await subscriber.sendToSonarr(request, getRepository(MediaRequest).manager);
  // addSeries is dispatched detached from the send, so let it settle
  await new Promise((resolve) => setImmediate(resolve));
}

describe('MediaRequestSubscriber', () => {
  beforeEach(() => {
    addSeriesOptions = null;
    addSeriesCallCount = 0;
    addMovieOptions = null;
    addMovieCallCount = 0;
    getTvShowImpl = async () => fakeTmdbShow(1050, [ANIME_KEYWORD_ID]);
    getMovieImpl = async ({ movieId }) => fakeTmdbMovie(movieId);
    sendNotificationMock.resetCalls();
    clearAllInteractiveRequests();
    const settings = getSettings();
    settings.radarr = [];
    settings.sonarr = [];
  });

  describe('sonarr anime routing', () => {
    it('uses the anime directory and profile when the request stores no overrides', async () => {
      configureSonarr({
        activeAnimeDirectory: '/anime',
        activeAnimeProfileId: 7,
      });

      await sendToSonarr(await seedApprovedTvRequest());

      assert.equal(addSeriesOptions?.rootFolderPath, '/anime');
      assert.equal(addSeriesOptions?.profileId, 7);
    });

    it('honors a stored override that matches the standard directory', async () => {
      configureSonarr({
        activeAnimeDirectory: '/anime',
        activeAnimeProfileId: 7,
      });

      await sendToSonarr(
        await seedApprovedTvRequest({ rootFolder: '/tv', profileId: 1 })
      );

      assert.equal(addSeriesOptions?.rootFolderPath, '/tv');
      assert.equal(addSeriesOptions?.profileId, 1);
    });

    it('stores the anime default an advanced requester sent as null and dispatches it', async () => {
      configureSonarr({ activeAnimeDirectory: '/anime' });

      const userRepo = getRepository(User);
      const requester = await userRepo.findOneOrFail({
        where: { email: 'demo@seerr.dev' },
      });
      requester.permissions =
        Permission.REQUEST |
        Permission.REQUEST_ADVANCED |
        Permission.AUTO_APPROVE;
      await userRepo.save(requester);

      const request = await MediaRequest.request(
        {
          mediaType: MediaType.TV,
          mediaId: 1050,
          seasons: [1],
          serverId: 0,
          rootFolder: '/anime',
        },
        requester
      );
      await new Promise((resolve) => setImmediate(resolve));

      const saved = await getRepository(MediaRequest).findOneOrFail({
        where: { id: request.id },
      });
      assert.equal(saved.rootFolder, null);
      assert.equal(addSeriesOptions?.rootFolderPath, '/anime');
    });
  });

  describe('interactive request arr sync skipping', () => {
    it('skips Radarr on afterInsert when skipArrSync is set, but updates media status and notifications', async () => {
      configureRadarr();
      const requester = await setDemoPermissions(
        Permission.REQUEST |
          Permission.REQUEST_ADVANCED |
          Permission.AUTO_APPROVE
      );

      const request = await MediaRequest.request(
        { mediaType: MediaType.MOVIE, mediaId: 90001, is4k: false },
        requester,
        { skipArrSync: true }
      );
      await flushAsync();

      assert.strictEqual(request.skipArrSync, true);
      assert.strictEqual(addMovieCallCount, 0);
      assert.strictEqual(addMovieOptions, null);

      const media = await getRepository(Media).findOneOrFail({
        where: { tmdbId: 90001, mediaType: MediaType.MOVIE },
      });
      assert.strictEqual(media.status, MediaStatus.PROCESSING);

      const persisted = await getRepository(MediaRequest).findOneOrFail({
        where: { id: request.id },
      });
      assert.strictEqual(persisted.skipArrSync, undefined);
      assert.ok(
        sendNotificationMock.calls.some(
          (call) => call.arguments[2] === Notification.MEDIA_AUTO_APPROVED
        )
      );
    });

    it('skips Sonarr on afterInsert when skipArrSync is set, but updates parent and season status', async () => {
      configureSonarr();
      getTvShowImpl = async () => fakeTmdbShow(1050);
      const requester = await setDemoPermissions(
        Permission.REQUEST |
          Permission.REQUEST_ADVANCED |
          Permission.AUTO_APPROVE
      );

      const request = await MediaRequest.request(
        { mediaType: MediaType.TV, mediaId: 1050, seasons: [1], is4k: false },
        requester,
        { skipArrSync: true }
      );
      await flushAsync();

      assert.strictEqual(request.skipArrSync, true);
      assert.strictEqual(addSeriesCallCount, 0);
      assert.strictEqual(addSeriesOptions, null);

      const persisted = await getRepository(MediaRequest).findOneOrFail({
        where: { id: request.id },
        relations: { media: true, seasons: true },
      });
      assert.strictEqual(persisted.media.status, MediaStatus.PROCESSING);
      assert.strictEqual(
        persisted.seasons.find((season) => season.seasonNumber === 1)?.status,
        MediaRequestStatus.APPROVED
      );
    });

    it('still sends normal approved movie requests to Radarr on afterInsert', async () => {
      configureRadarr();
      const requester = await setDemoPermissions(
        Permission.REQUEST | Permission.AUTO_APPROVE
      );

      const request = await MediaRequest.request(
        { mediaType: MediaType.MOVIE, mediaId: 90002, is4k: false },
        requester
      );
      await flushAsync();

      assert.strictEqual(request.skipArrSync, undefined);
      assert.strictEqual(addMovieCallCount, 1);
      assert.strictEqual(addMovieOptions?.tmdbId, 90002);
    });

    it('still sends normal approved series requests to Sonarr on afterInsert', async () => {
      configureSonarr();
      getTvShowImpl = async () => fakeTmdbShow(1050);
      const requester = await setDemoPermissions(
        Permission.REQUEST | Permission.AUTO_APPROVE
      );

      await MediaRequest.request(
        { mediaType: MediaType.TV, mediaId: 1050, seasons: [1], is4k: false },
        requester
      );
      await flushAsync();

      assert.strictEqual(addSeriesCallCount, 1);
      assert.deepStrictEqual(addSeriesOptions?.seasons, [1]);
    });

    it('keeps the transient skipArrSync flag on TypeORM afterUpdate and skips Sonarr while updating status', async () => {
      configureSonarr();
      getTvShowImpl = async () => fakeTmdbShow(1050);
      const requester = await getRepository(User).findOneOrFail({
        where: { email: 'demo@seerr.dev' },
      });
      const requestRepo = getRepository(MediaRequest);

      const request = await MediaRequest.request(
        { mediaType: MediaType.TV, mediaId: 1050, seasons: [1], is4k: false },
        requester,
        { skipArrSync: true }
      );
      await flushAsync();
      assert.strictEqual(addSeriesCallCount, 0);

      request.status = MediaRequestStatus.APPROVED;
      await requestRepo.save(request);
      await flushAsync();

      // The registry is empty, so only the transient flag can suppress arr sync.
      assert.strictEqual(addSeriesCallCount, 0);
      assert.strictEqual(request.skipArrSync, true);

      const persisted = await requestRepo.findOneOrFail({
        where: { id: request.id },
        relations: { media: true, seasons: true },
      });
      assert.strictEqual(persisted.media.status, MediaStatus.PROCESSING);
      assert.strictEqual(
        persisted.seasons.find((season) => season.seasonNumber === 1)?.status,
        MediaRequestStatus.APPROVED
      );
      assert.ok(
        sendNotificationMock.calls.some(
          (call) => call.arguments[2] === Notification.MEDIA_APPROVED
        )
      );
      assert.ok(
        !sendNotificationMock.calls.some(
          (call) => call.arguments[2] === Notification.MEDIA_AVAILABLE
        )
      );
    });

    it('keeps the transient skipArrSync flag on TypeORM afterUpdate and skips Radarr', async () => {
      configureRadarr();
      const requester = await getRepository(User).findOneOrFail({
        where: { email: 'demo@seerr.dev' },
      });
      const requestRepo = getRepository(MediaRequest);

      const request = await MediaRequest.request(
        { mediaType: MediaType.MOVIE, mediaId: 90003, is4k: false },
        requester,
        { skipArrSync: true }
      );
      await flushAsync();
      assert.strictEqual(addMovieCallCount, 0);

      request.status = MediaRequestStatus.APPROVED;
      await requestRepo.save(request);
      await flushAsync();

      assert.strictEqual(addMovieCallCount, 0);
      const media = await getRepository(Media).findOneOrFail({
        where: { tmdbId: 90003, mediaType: MediaType.MOVIE },
      });
      assert.strictEqual(media.status, MediaStatus.PROCESSING);
    });

    it('still sends a normal approved request update to Sonarr', async () => {
      configureSonarr();
      getTvShowImpl = async () => fakeTmdbShow(1050);
      const requester = await getRepository(User).findOneOrFail({
        where: { email: 'demo@seerr.dev' },
      });
      const requestRepo = getRepository(MediaRequest);

      const request = await MediaRequest.request(
        { mediaType: MediaType.TV, mediaId: 1050, seasons: [1], is4k: false },
        requester
      );
      await flushAsync();
      assert.strictEqual(addSeriesCallCount, 0);

      request.status = MediaRequestStatus.APPROVED;
      await requestRepo.save(request);
      await flushAsync();

      assert.strictEqual(addSeriesCallCount, 1);
    });

    it('skips arr sends on afterUpdate for a registered interactive request and resumes after clear', async () => {
      configureSonarr();
      getTvShowImpl = async () => fakeTmdbShow(1050);
      const requester = await getRepository(User).findOneOrFail({
        where: { email: 'demo@seerr.dev' },
      });
      const requestRepo = getRepository(MediaRequest);

      const request = await MediaRequest.request(
        { mediaType: MediaType.TV, mediaId: 1050, seasons: [1], is4k: false },
        requester
      );
      await flushAsync();
      assert.strictEqual(addSeriesCallCount, 0);

      markInteractiveRequest(request.id);
      request.status = MediaRequestStatus.APPROVED;
      await requestRepo.save(request);
      await flushAsync();

      assert.strictEqual(addSeriesCallCount, 0);
      const persisted = await requestRepo.findOneOrFail({
        where: { id: request.id },
        relations: { media: true, seasons: true },
      });
      assert.strictEqual(persisted.media.status, MediaStatus.PROCESSING);
      assert.strictEqual(
        persisted.seasons.find((season) => season.seasonNumber === 1)?.status,
        MediaRequestStatus.APPROVED
      );

      clearInteractiveRequest(request.id);
      request.rootFolder = '/after-clear';
      await requestRepo.save(request);
      await flushAsync();

      assert.strictEqual(addSeriesCallCount, 1);
      assert.strictEqual(isInteractiveRequest(request.id), false);
    });

    it('skips arr sends on afterInsert for a request id registered as interactive', async () => {
      configureSonarr();
      getTvShowImpl = async () => fakeTmdbShow(1050);
      const requester = await setDemoPermissions(
        Permission.REQUEST | Permission.AUTO_APPROVE
      );
      const mediaRepo = getRepository(Media);
      const requestRepo = getRepository(MediaRequest);
      const requestId = 424242;

      const media = await mediaRepo.save(
        new Media({
          mediaType: MediaType.TV,
          tmdbId: 1050,
          tvdbId: 550,
          status: MediaStatus.PENDING,
          status4k: MediaStatus.UNKNOWN,
          seasons: [
            new Season({
              seasonNumber: 1,
              status: MediaStatus.PENDING,
              status4k: MediaStatus.UNKNOWN,
            }),
          ],
        })
      );

      markInteractiveRequest(requestId);
      await requestRepo.save(
        new MediaRequest({
          id: requestId,
          type: MediaType.TV,
          status: MediaRequestStatus.APPROVED,
          media,
          requestedBy: requester,
          is4k: false,
          seasons: [
            new SeasonRequest({
              seasonNumber: 1,
              status: MediaRequestStatus.PENDING,
            }),
          ],
        })
      );
      await flushAsync();

      assert.strictEqual(addSeriesCallCount, 0);
      const persisted = await requestRepo.findOneOrFail({
        where: { id: requestId },
        relations: { media: true, seasons: true },
      });
      assert.strictEqual(persisted.media.status, MediaStatus.PROCESSING);
      assert.strictEqual(
        persisted.seasons.find((season) => season.seasonNumber === 1)?.status,
        MediaRequestStatus.APPROVED
      );

      clearInteractiveRequest(requestId);
      persisted.rootFolder = '/after-clear';
      await requestRepo.save(persisted);
      await flushAsync();

      assert.strictEqual(addSeriesCallCount, 1);
    });
  });

  describe('interactive request registry', () => {
    it('tracks marked ids and ignores invalid ids', () => {
      assert.strictEqual(isInteractiveRequest(42), false);
      markInteractiveRequest(42);
      assert.strictEqual(isInteractiveRequest(42), true);
      clearInteractiveRequest(42);
      assert.strictEqual(isInteractiveRequest(42), false);

      assert.doesNotThrow(() => {
        markInteractiveRequest(0);
        markInteractiveRequest(-1);
        markInteractiveRequest(Number.NaN);
        markInteractiveRequest(1.5);
        markInteractiveRequest(undefined as unknown as number);
        clearInteractiveRequest(0);
        clearInteractiveRequest(undefined as unknown as number);
      });
      assert.strictEqual(isInteractiveRequest(0), false);
      assert.strictEqual(isInteractiveRequest(-1), false);
      assert.strictEqual(isInteractiveRequest(Number.NaN), false);
      assert.strictEqual(isInteractiveRequest(1.5), false);
      assert.strictEqual(
        isInteractiveRequest(undefined as unknown as number),
        false
      );
    });

    it('clears all marked ids', () => {
      markInteractiveRequest(1);
      markInteractiveRequest(2);
      clearAllInteractiveRequests();
      assert.strictEqual(isInteractiveRequest(1), false);
      assert.strictEqual(isInteractiveRequest(2), false);
    });
  });
});
