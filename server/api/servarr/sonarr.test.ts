import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';

import type { AxiosInstance } from 'axios';

import {
  ARR_QUEUE_PAGE_SIZE,
  ArrApiError,
  RELEASE_SEARCH_TIMEOUT_MS,
} from '@server/api/servarr/base';
import type {
  AddSeriesOptions,
  SonarrMissingSeasonsError,
  SonarrRelease,
  SonarrSeason,
} from '@server/api/servarr/sonarr';
import SonarrAPI from '@server/api/servarr/sonarr';
import logger from '@server/logger';
import releaseCacheExpiredFixture from '@server/test/fixtures/servarr/release-cache-expired.json';
import sonarrQueueFixture from '@server/test/fixtures/servarr/sonarr-queue.json';
import sonarrReleasesFixture from '@server/test/fixtures/servarr/sonarr-releases.json';

const sonarrReleases = sonarrReleasesFixture as SonarrRelease[];

function buildSonarr(): SonarrAPI {
  return new SonarrAPI({ url: 'http://localhost:8989/api/v3', apiKey: 'test' });
}

function getAxios(sonarr: SonarrAPI): AxiosInstance {
  return (sonarr as unknown as { axios: AxiosInstance }).axios;
}

describe('SonarrAPI removeSeries', () => {
  afterEach(() => mock.restoreAll());

  it('removes the series when it exists in the library', async () => {
    const sonarr = buildSonarr();
    mock.method(SonarrAPI.prototype, 'getSeriesByTvdbId', async () => ({
      id: 9,
      title: 'Test Series',
    }));
    const del = mock.method(getAxios(sonarr), 'delete', async () => ({}));

    await sonarr.removeSeries(1234);

    assert.strictEqual(del.mock.callCount(), 1);
    assert.strictEqual(del.mock.calls[0].arguments[0], '/series/9');
  });

  it('does nothing when the series is not in the library', async () => {
    const sonarr = buildSonarr();
    mock.method(getAxios(sonarr), 'get', async () => ({
      data: [{ id: 0, title: 'Breaking Bad' }],
    }));
    const del = mock.method(getAxios(sonarr), 'delete', async () => ({}));

    await assert.doesNotReject(() => sonarr.removeSeries(1234));
    assert.strictEqual(del.mock.callCount(), 0);
  });

  it('rejects when the tvdbId is unknown to the lookup', async () => {
    const sonarr = buildSonarr();
    mock.method(getAxios(sonarr), 'get', async () => ({ data: [] }));
    const del = mock.method(getAxios(sonarr), 'delete', async () => ({}));

    await assert.rejects(() => sonarr.removeSeries(1234), /Series not found/);
    assert.strictEqual(del.mock.callCount(), 0);
  });

  it('ignores a 404 when the series was already removed in Sonarr', async () => {
    const sonarr = buildSonarr();
    mock.method(SonarrAPI.prototype, 'getSeriesByTvdbId', async () => ({
      id: 9,
      title: 'Test Series',
    }));
    mock.method(getAxios(sonarr), 'delete', async () => {
      throw { response: { status: 404 } };
    });

    await assert.doesNotReject(() => sonarr.removeSeries(1234));
  });

  it('rethrows errors other than 404', async () => {
    const sonarr = buildSonarr();
    mock.method(SonarrAPI.prototype, 'getSeriesByTvdbId', async () => ({
      id: 9,
      title: 'Test Series',
    }));
    mock.method(getAxios(sonarr), 'delete', async () => {
      throw { response: { status: 500 } };
    });

    await assert.rejects(() => sonarr.removeSeries(1234));
  });

  it('rethrows a 404 from the lookup instead of treating it as removed', async () => {
    const sonarr = buildSonarr();
    mock.method(getAxios(sonarr), 'get', async () => {
      throw { response: { status: 404 } };
    });
    const del = mock.method(getAxios(sonarr), 'delete', async () => ({}));

    await assert.rejects(
      () => sonarr.removeSeries(1234),
      (e: unknown) =>
        (e as { response?: { status?: number } }).response?.status === 404
    );
    assert.strictEqual(del.mock.callCount(), 0);
  });
});

describe('SonarrAPI addSeries', () => {
  afterEach(() => mock.restoreAll());

  const options: AddSeriesOptions = {
    tvdbid: 1234,
    title: 'Test Series',
    profileId: 1,
    seasons: [1, 2],
    seasonFolder: true,
    rootFolderPath: '/tv',
    seriesType: 'standard',
    searchNow: true,
  };

  function stubSonarr(sonarr: SonarrAPI, series: () => object) {
    const echo = async (_url: string, body: object) => ({
      data: { ...body, id: 9 },
    });

    mock.method(SonarrAPI.prototype, 'getSeriesByTvdbId', async () => series());
    mock.method(getAxios(sonarr), 'get', async () => ({ data: [] }));

    return {
      put: mock.method(getAxios(sonarr), 'put', echo),
      post: mock.method(getAxios(sonarr), 'post', echo),
    };
  }

  function sentSeasons(call: { arguments: unknown[] }): SonarrSeason[] {
    return (call.arguments[1] as { seasons: SonarrSeason[] }).seasons;
  }

  function sentUrls(calls: { arguments: unknown[] }[]): unknown[] {
    return calls.map((call) => call.arguments[0]);
  }

  function missesSeasonTwoOfAppliedSeries(e: unknown): boolean {
    const { message, series } = e as SonarrMissingSeasonsError;

    assert.match(message, /seasons 2 of/);
    assert.strictEqual(series?.id, 9);

    return true;
  }

  it('rejects after updating and searching the seasons Sonarr has', async () => {
    const sonarr = buildSonarr();
    const { put, post } = stubSonarr(sonarr, () => ({
      id: 9,
      title: 'Test Series',
      tags: [],
      seasons: [{ seasonNumber: 1, monitored: false }],
    }));

    await assert.rejects(
      () => sonarr.addSeries(options),
      missesSeasonTwoOfAppliedSeries
    );

    assert.deepStrictEqual(sentSeasons(put.mock.calls[0]), [
      { seasonNumber: 1, monitored: true },
    ]);
    assert.deepStrictEqual(sentUrls(post.mock.calls), ['/command']);
  });

  it('rejects after adding a new series with the seasons Sonarr has', async () => {
    const sonarr = buildSonarr();
    const { post } = stubSonarr(sonarr, () => ({
      title: 'Test Series',
      seasons: [
        { seasonNumber: 1, monitored: true },
        { seasonNumber: 3, monitored: true },
      ],
    }));

    await assert.rejects(
      () => sonarr.addSeries(options),
      missesSeasonTwoOfAppliedSeries
    );

    assert.deepStrictEqual(sentUrls(post.mock.calls), ['/series']);
    assert.deepStrictEqual(sentSeasons(post.mock.calls[0]), [
      { seasonNumber: 1, monitored: true },
      { seasonNumber: 3, monitored: false },
    ]);
  });

  it('leaves Sonarr untouched when it has none of the requested seasons', async () => {
    const sonarr = buildSonarr();
    const { put, post } = stubSonarr(sonarr, () => ({
      id: 9,
      title: 'Test Series',
      tags: [],
      seasons: [{ seasonNumber: 3, monitored: true }],
    }));

    await assert.rejects(() => sonarr.addSeries(options), /seasons 1, 2 of/);

    assert.strictEqual(put.mock.callCount(), 0);
    assert.strictEqual(post.mock.callCount(), 0);
  });

  it('monitors the season on a retry once Sonarr has it', async () => {
    const sonarr = buildSonarr();
    const seasons = [{ seasonNumber: 1, monitored: false }];
    const { put } = stubSonarr(sonarr, () => ({
      id: 9,
      title: 'Test Series',
      tags: [],
      seasons,
    }));

    await assert.rejects(() => sonarr.addSeries(options));

    seasons.push({ seasonNumber: 2, monitored: false });
    await sonarr.addSeries(options);

    assert.deepStrictEqual(sentSeasons(put.mock.calls[1]), [
      { seasonNumber: 1, monitored: true },
      { seasonNumber: 2, monitored: true },
    ]);
  });
});

describe('SonarrAPI getSeriesByTvdbId', () => {
  afterEach(() => mock.restoreAll());

  it('rethrows a 401 from the lookup with the status intact', async () => {
    const sonarr = buildSonarr();
    mock.method(getAxios(sonarr), 'get', async () => {
      throw { response: { status: 401 } };
    });

    await assert.rejects(
      () => sonarr.getSeriesByTvdbId(1234),
      (e: unknown) =>
        (e as { response?: { status?: number } }).response?.status === 401
    );
  });

  it('throws "Series not found" when the lookup returns no results', async () => {
    const sonarr = buildSonarr();
    mock.method(getAxios(sonarr), 'get', async () => ({ data: [] }));

    await assert.rejects(() => sonarr.getSeriesByTvdbId(1234), {
      message: 'Series not found',
    });
  });
});

describe('SonarrAPI release search and grab', () => {
  afterEach(() => mock.restoreAll());

  it('retrieves releases with series, season, long timeout, signal and without response caching', async () => {
    const sonarr = buildSonarr();
    const controller = new AbortController();
    const get = mock.method(getAxios(sonarr), 'get', async () => ({
      data: sonarrReleases,
    }));

    const first = await sonarr.getReleases(9, 1, {
      signal: controller.signal,
    });
    const second = await sonarr.getReleases(9, 1, {
      signal: controller.signal,
    });

    assert.deepStrictEqual(first, sonarrReleases);
    assert.deepStrictEqual(second, sonarrReleases);
    assert.strictEqual(get.mock.callCount(), 2);

    const [url, config] = get.mock.calls[0].arguments as [
      string,
      Record<string, unknown>,
    ];
    assert.strictEqual(url, '/release');
    assert.deepStrictEqual(config.params, {
      seriesId: 9,
      seasonNumber: 1,
    });
    assert.strictEqual(config.timeout, RELEASE_SEARCH_TIMEOUT_MS);
    assert.strictEqual(config.signal, controller.signal);
  });

  it('allows overriding the release search timeout', async () => {
    const sonarr = buildSonarr();
    const get = mock.method(getAxios(sonarr), 'get', async () => ({
      data: [],
    }));

    await sonarr.getReleases(9, 1, { timeout: 4321 });

    const config = get.mock.calls[0].arguments[1] as Record<string, unknown>;
    assert.strictEqual(config.timeout, 4321);
  });

  it('maps timeout, auth and unreachable errors to ArrApiError codes', async () => {
    const cases: {
      error: unknown;
      code: string;
      status?: number;
      retryable: boolean;
    }[] = [
      {
        error: {
          isAxiosError: true,
          code: 'ECONNABORTED',
          message: 'timeout of 180000ms exceeded',
          config: { params: { apikey: 'secret-key' } },
        },
        code: 'arr_timeout',
        retryable: true,
      },
      {
        error: { response: { status: 401 } },
        code: 'arr_auth_failed',
        status: 401,
        retryable: false,
      },
      {
        error: {
          isAxiosError: true,
          request: {},
          message: 'connect ECONNREFUSED 10.0.0.6:8989',
        },
        code: 'arr_unreachable',
        retryable: true,
      },
    ];

    for (const testCase of cases) {
      const sonarr = buildSonarr();
      mock.method(getAxios(sonarr), 'get', async () => {
        throw testCase.error;
      });

      await assert.rejects(
        () => sonarr.getReleases(9, 1),
        (e: unknown) => {
          assert.ok(e instanceof ArrApiError);
          assert.strictEqual(e.code, testCase.code);
          assert.strictEqual(e.status, testCase.status);
          assert.strictEqual(e.retryable, testCase.retryable);
          assert.doesNotMatch(e.message, /secret-key|10\.0\.0\.6/);
          return true;
        }
      );
      mock.restoreAll();
    }
  });

  it('maps release cache expiry errors to release_cache_expired', async () => {
    for (const status of [400, 404, 409]) {
      const sonarr = buildSonarr();
      mock.method(getAxios(sonarr), 'get', async () => {
        throw {
          response: { status, data: releaseCacheExpiredFixture },
        };
      });

      await assert.rejects(
        () => sonarr.getReleases(9, 1),
        (e: unknown) => {
          assert.ok(e instanceof ArrApiError);
          assert.strictEqual(e.code, 'release_cache_expired');
          assert.strictEqual(e.status, status);
          assert.strictEqual(e.retryable, true);
          assert.strictEqual(
            e.message,
            "Couldn't find requested release in cache; search again."
          );
          return true;
        }
      );
      mock.restoreAll();
    }
  });

  it('maps other HTTP errors to arr_error', async () => {
    const sonarr = buildSonarr();
    mock.method(getAxios(sonarr), 'get', async () => {
      throw { response: { status: 500, data: { message: 'secret detail' } } };
    });

    await assert.rejects(
      () => sonarr.getReleases(9, 1),
      (e: unknown) => {
        assert.ok(e instanceof ArrApiError);
        assert.strictEqual(e.code, 'arr_error');
        assert.strictEqual(e.status, 500);
        assert.doesNotMatch(e.message, /secret detail/);
        return true;
      }
    );
  });

  it('grabs a release with raw identifiers and override fields', async () => {
    const sonarr = buildSonarr();
    const controller = new AbortController();
    const release: SonarrRelease = {
      ...sonarrReleases[0],
      seriesId: 123,
      episodeIds: [999],
      shouldOverride: false,
    };
    const post = mock.method(getAxios(sonarr), 'post', async () => ({
      data: release,
    }));

    await sonarr.grabRelease(release, {
      seriesId: 9,
      episodeIds: [101, 102, 103],
      signal: controller.signal,
    });

    assert.strictEqual(post.mock.callCount(), 1);
    const [url, payload, config] = post.mock.calls[0].arguments as [
      string,
      Record<string, unknown>,
      Record<string, unknown>,
    ];
    assert.strictEqual(url, '/release');
    assert.strictEqual(payload.guid, release.guid);
    assert.strictEqual(payload.indexerId, release.indexerId);
    assert.strictEqual(payload.shouldOverride, true);
    assert.strictEqual(payload.seriesId, 9);
    assert.deepStrictEqual(payload.episodeIds, [101, 102, 103]);
    assert.deepStrictEqual(payload.quality, release.quality);
    assert.deepStrictEqual(payload.languages, release.languages);
    assert.strictEqual(config.timeout, RELEASE_SEARCH_TIMEOUT_MS);
    assert.strictEqual(config.signal, controller.signal);
  });

  it('honors shouldOverride false and omits undefined payload keys', async () => {
    const sonarr = buildSonarr();
    const release: SonarrRelease = {
      ...sonarrReleases[0],
      releaseGroup: undefined,
      seriesId: undefined,
    };
    const post = mock.method(getAxios(sonarr), 'post', async () => ({}));

    await sonarr.grabRelease(release, {
      seriesId: 9,
      episodeIds: [101],
      shouldOverride: false,
      timeout: 5000,
    });

    const payload = post.mock.calls[0].arguments[1] as Record<string, unknown>;
    const config = post.mock.calls[0].arguments[2] as Record<string, unknown>;
    assert.strictEqual(payload.shouldOverride, false);
    assert.strictEqual(payload.seriesId, 9);
    assert.equal('releaseGroup' in payload, false);
    assert.strictEqual(config.timeout, 5000);
  });

  it('rejects before posting when episodeIds is empty', async () => {
    const sonarr = buildSonarr();
    const post = mock.method(getAxios(sonarr), 'post', async () => ({}));

    await assert.rejects(
      () =>
        sonarr.grabRelease(sonarrReleases[0], {
          seriesId: 9,
          episodeIds: [],
        }),
      (e: unknown) => {
        assert.ok(e instanceof ArrApiError);
        assert.strictEqual(e.code, 'arr_error');
        assert.doesNotMatch(e.message, /apikey/i);
        return true;
      }
    );
    assert.strictEqual(post.mock.callCount(), 0);
  });

  it('maps release cache expiry while grabbing', async () => {
    const sonarr = buildSonarr();
    mock.method(getAxios(sonarr), 'post', async () => {
      throw {
        response: { status: 404, data: releaseCacheExpiredFixture },
      };
    });

    await assert.rejects(
      () =>
        sonarr.grabRelease(sonarrReleases[0], {
          seriesId: 9,
          episodeIds: [101],
        }),
      (e: unknown) => {
        assert.ok(e instanceof ArrApiError);
        assert.strictEqual(e.code, 'release_cache_expired');
        assert.strictEqual(e.status, 404);
        assert.strictEqual(e.retryable, true);
        assert.strictEqual(
          e.message,
          "Couldn't find requested release in cache; search again."
        );
        return true;
      }
    );
  });

  it('maps grab conflicts to arr_error with status', async () => {
    const sonarr = buildSonarr();
    mock.method(getAxios(sonarr), 'post', async () => {
      throw { response: { status: 409 } };
    });

    await assert.rejects(
      () =>
        sonarr.grabRelease(sonarrReleases[0], {
          seriesId: 9,
          episodeIds: [101],
        }),
      (e: unknown) => {
        assert.ok(e instanceof ArrApiError);
        assert.strictEqual(e.code, 'arr_error');
        assert.strictEqual(e.status, 409);
        return true;
      }
    );
  });

  it('maps wrapped cause chains and logs sanitized error fields', async () => {
    const sonarr = buildSonarr();
    const logError = mock.method(logger, 'error', () => {});
    mock.method(getAxios(sonarr), 'get', async () => {
      throw new Error(
        'wrapper http://user:pass@10.0.0.6:8989?apikey=secret-key',
        {
          cause: new Error('inner wrapper', {
            cause: {
              isAxiosError: true,
              message: 'Request failed with status code 403 for 10.0.0.6:8989',
              config: { params: { apikey: 'secret-key' } },
              response: {
                status: 403,
                data: { message: 'internal secret response detail' },
              },
            },
          }),
        }
      );
    });

    await assert.rejects(
      () => sonarr.getReleases(9, 1),
      (e: unknown) => {
        assert.ok(e instanceof ArrApiError);
        assert.strictEqual(e.code, 'arr_auth_failed');
        assert.strictEqual(e.status, 403);
        assert.strictEqual(e.retryable, false);
        assert.strictEqual(
          e.message,
          '[Sonarr] Failed to retrieve releases: authentication failed.'
        );
        assert.doesNotMatch(
          e.message,
          /10\.0\.0\.6|8989|secret-key|user:pass|internal secret response detail/
        );
        return true;
      }
    );

    assert.strictEqual(logError.mock.callCount(), 1);
    const [message, metadata] = logError.mock.calls[0].arguments as unknown as [
      string,
      Record<string, unknown>,
    ];
    assert.strictEqual(message, 'Failed to retrieve Sonarr releases');
    assert.strictEqual(metadata.errorCode, 'arr_auth_failed');
    assert.strictEqual(metadata.errorName, 'ArrApiError');
    assert.strictEqual(
      metadata.errorMessage,
      '[Sonarr] Failed to retrieve releases: authentication failed.'
    );
    const serializedLog = JSON.stringify(logError.mock.calls[0].arguments);
    assert.doesNotMatch(
      serializedLog,
      /10\.0\.0\.6|8989|secret-key|user:pass|internal secret response detail/
    );
  });
});

describe('SonarrAPI addSeriesUnmonitored', () => {
  afterEach(() => mock.restoreAll());

  const options: AddSeriesOptions = {
    tvdbid: 1234,
    title: 'Test Series',
    profileId: 3,
    languageProfileId: 2,
    seasons: [1, 2],
    seasonFolder: true,
    rootFolderPath: '/tv',
    tags: [4],
    seriesType: 'standard',
    monitorNewItems: 'none',
    monitored: true,
    searchNow: true,
  };

  it('creates a new series unmonitored with no searches or episode monitoring', async () => {
    const sonarr = buildSonarr();
    mock.method(SonarrAPI.prototype, 'getSeriesByTvdbId', async () => ({
      title: 'Test Series',
      seasons: [
        { seasonNumber: 0, monitored: true },
        { seasonNumber: 1, monitored: true },
        { seasonNumber: 2, monitored: true },
      ],
    }));
    const post = mock.method(
      getAxios(sonarr),
      'post',
      async (_url: string, body: Record<string, unknown>) => ({
        data: { ...body, id: 9, title: 'Test Series' },
      })
    );
    const put = mock.method(getAxios(sonarr), 'put', async () => ({}));
    const monitorEpisodes = mock.method(
      SonarrAPI.prototype,
      'monitorEpisodes',
      async () => {}
    );
    const searchSeries = mock.method(
      SonarrAPI.prototype,
      'searchSeries',
      async () => {}
    );

    const result = await sonarr.addSeriesUnmonitored(options);

    assert.strictEqual(result.id, 9);
    assert.strictEqual(post.mock.callCount(), 1);
    assert.strictEqual(put.mock.callCount(), 0);
    assert.strictEqual(monitorEpisodes.mock.callCount(), 0);
    assert.strictEqual(searchSeries.mock.callCount(), 0);

    const [url, payload] = post.mock.calls[0].arguments as [
      string,
      Record<string, unknown>,
    ];
    assert.strictEqual(url, '/series');
    assert.strictEqual(payload.tvdbId, options.tvdbid);
    assert.strictEqual(payload.title, options.title);
    assert.strictEqual(payload.qualityProfileId, options.profileId);
    assert.strictEqual(payload.languageProfileId, options.languageProfileId);
    assert.strictEqual(payload.seasonFolder, options.seasonFolder);
    assert.deepStrictEqual(payload.tags, options.tags);
    assert.strictEqual(payload.rootFolderPath, options.rootFolderPath);
    assert.strictEqual(payload.seriesType, options.seriesType);
    assert.strictEqual(payload.monitorNewItems, options.monitorNewItems);
    assert.strictEqual(payload.monitored, false);
    assert.deepStrictEqual(payload.seasons, [
      { seasonNumber: 0, monitored: false },
      { seasonNumber: 1, monitored: false },
      { seasonNumber: 2, monitored: false },
    ]);
    assert.deepStrictEqual(payload.addOptions, {
      ignoreEpisodesWithFiles: true,
      searchForMissingEpisodes: false,
    });
  });

  it('returns an existing series unchanged without PUT, POST or searches', async () => {
    const sonarr = buildSonarr();
    const existing = {
      id: 9,
      title: 'Test Series',
      monitored: true,
      tags: [1],
      seasons: [
        { seasonNumber: 1, monitored: true },
        { seasonNumber: 2, monitored: false },
      ],
    };
    mock.method(SonarrAPI.prototype, 'getSeriesByTvdbId', async () => existing);
    const post = mock.method(getAxios(sonarr), 'post', async () => ({}));
    const put = mock.method(getAxios(sonarr), 'put', async () => ({}));
    const monitorEpisodes = mock.method(
      SonarrAPI.prototype,
      'monitorEpisodes',
      async () => {}
    );
    const searchSeries = mock.method(
      SonarrAPI.prototype,
      'searchSeries',
      async () => {}
    );

    const result = await sonarr.addSeriesUnmonitored(options);

    assert.strictEqual(result, existing);
    assert.strictEqual(post.mock.callCount(), 0);
    assert.strictEqual(put.mock.callCount(), 0);
    assert.strictEqual(monitorEpisodes.mock.callCount(), 0);
    assert.strictEqual(searchSeries.mock.callCount(), 0);
  });

  it('throws missing-seasons error before posting when none of the seasons exist', async () => {
    const sonarr = buildSonarr();
    mock.method(SonarrAPI.prototype, 'getSeriesByTvdbId', async () => ({
      title: 'Test Series',
      seasons: [{ seasonNumber: 3, monitored: true }],
    }));
    const post = mock.method(getAxios(sonarr), 'post', async () => ({}));
    const put = mock.method(getAxios(sonarr), 'put', async () => ({}));

    await assert.rejects(
      () => sonarr.addSeriesUnmonitored(options),
      /seasons 1, 2 of Test Series/
    );
    assert.strictEqual(post.mock.callCount(), 0);
    assert.strictEqual(put.mock.callCount(), 0);
  });

  it('reports missing seasons after creating the available seasons unmonitored', async () => {
    const sonarr = buildSonarr();
    mock.method(SonarrAPI.prototype, 'getSeriesByTvdbId', async () => ({
      title: 'Test Series',
      seasons: [{ seasonNumber: 1, monitored: true }],
    }));
    const post = mock.method(
      getAxios(sonarr),
      'post',
      async (_url: string, body: Record<string, unknown>) => ({
        data: { ...body, id: 9, title: 'Test Series' },
      })
    );

    await assert.rejects(
      () => sonarr.addSeriesUnmonitored(options),
      (e: unknown) => {
        const missing = e as SonarrMissingSeasonsError;
        assert.match(missing.message, /seasons 2 of Test Series/);
        assert.strictEqual(missing.series?.id, 9);
        return true;
      }
    );

    assert.strictEqual(post.mock.callCount(), 1);
    const payload = post.mock.calls[0].arguments[1] as {
      seasons: SonarrSeason[];
      monitored: boolean;
    };
    assert.deepStrictEqual(payload.seasons, [
      { seasonNumber: 1, monitored: false },
    ]);
    assert.strictEqual(payload.monitored, false);
  });

  it('maps add failures to ArrApiError', async () => {
    const sonarr = buildSonarr();
    mock.method(SonarrAPI.prototype, 'getSeriesByTvdbId', async () => ({
      title: 'Test Series',
      seasons: [
        { seasonNumber: 1, monitored: true },
        { seasonNumber: 2, monitored: true },
      ],
    }));
    mock.method(getAxios(sonarr), 'post', async () => {
      throw { response: { status: 401 } };
    });

    await assert.rejects(
      () => sonarr.addSeriesUnmonitored(options),
      (e: unknown) => {
        assert.ok(e instanceof ArrApiError);
        assert.strictEqual(e.code, 'arr_auth_failed');
        assert.strictEqual(e.status, 401);
        return true;
      }
    );
  });
});

describe('SonarrAPI episode and series monitoring', () => {
  afterEach(() => mock.restoreAll());

  it('sets episode monitoring to false and true', async () => {
    const sonarr = buildSonarr();
    const put = mock.method(getAxios(sonarr), 'put', async () => ({}));

    await sonarr.setEpisodesMonitored([101, 102], false);
    await sonarr.monitorEpisodes([101, 102]);

    assert.strictEqual(put.mock.callCount(), 2);
    assert.strictEqual(put.mock.calls[0].arguments[0], '/episode/monitor');
    assert.deepStrictEqual(put.mock.calls[0].arguments[1], {
      episodeIds: [101, 102],
      monitored: false,
    });
    assert.deepStrictEqual(put.mock.calls[1].arguments[1], {
      episodeIds: [101, 102],
      monitored: true,
    });
  });

  it('maps episode monitoring errors to ArrApiError', async () => {
    const sonarr = buildSonarr();
    mock.method(getAxios(sonarr), 'put', async () => {
      throw { response: { status: 500 } };
    });

    await assert.rejects(
      () => sonarr.setEpisodesMonitored([101], false),
      (e: unknown) => {
        assert.ok(e instanceof ArrApiError);
        assert.strictEqual(e.code, 'arr_error');
        assert.strictEqual(e.status, 500);
        return true;
      }
    );
  });

  it('preserves all other series fields when setting series monitoring', async () => {
    const sonarr = buildSonarr();
    const series = {
      id: 9,
      title: 'Test Series',
      monitored: true,
      tvdbId: 1234,
      qualityProfileId: 3,
      languageProfileId: 2,
      profileId: 4,
      rootFolderPath: '/tv',
      seasonFolder: true,
      tags: [4],
      monitorNewItems: 'none',
      seriesType: 'standard',
      seasons: [
        { seasonNumber: 0, monitored: false },
        { seasonNumber: 1, monitored: true },
      ],
    };
    const get = mock.method(getAxios(sonarr), 'get', async () => ({
      data: series,
    }));
    const put = mock.method(getAxios(sonarr), 'put', async () => ({
      data: { ...series, monitored: false },
    }));

    await sonarr.setSeriesMonitored(9, false);

    assert.strictEqual(get.mock.calls[0].arguments[0], '/series/9');
    assert.strictEqual(put.mock.calls[0].arguments[0], '/series');
    assert.deepStrictEqual(put.mock.calls[0].arguments[1], {
      ...series,
      monitored: false,
    });
    assert.strictEqual(series.monitored, true);
  });

  it('maps series monitoring errors to ArrApiError', async () => {
    const sonarr = buildSonarr();
    mock.method(getAxios(sonarr), 'get', async () => {
      throw { response: { status: 403 } };
    });

    await assert.rejects(
      () => sonarr.setSeriesMonitored(9, true),
      (e: unknown) => {
        assert.ok(e instanceof ArrApiError);
        assert.strictEqual(e.code, 'arr_auth_failed');
        assert.strictEqual(e.status, 403);
        return true;
      }
    );
  });

  it('updates only matching seasons when setting season monitoring', async () => {
    const sonarr = buildSonarr();
    const series = {
      id: 9,
      title: 'Test Series',
      monitored: true,
      tvdbId: 1234,
      qualityProfileId: 3,
      languageProfileId: 2,
      rootFolderPath: '/tv',
      tags: [4],
      seasons: [
        { seasonNumber: 0, monitored: false },
        { seasonNumber: 1, monitored: true },
        { seasonNumber: 2, monitored: true },
      ],
    };
    const get = mock.method(getAxios(sonarr), 'get', async () => ({
      data: series,
    }));
    const put = mock.method(getAxios(sonarr), 'put', async () => ({}));

    await sonarr.setSeasonsMonitored(9, [1], false);
    await sonarr.setSeasonsMonitored(9, [2], true);

    assert.strictEqual(get.mock.callCount(), 2);
    const firstSeries = get.mock.calls[0].arguments[0];
    assert.strictEqual(firstSeries, '/series/9');

    assert.strictEqual(put.mock.callCount(), 2);
    assert.strictEqual(put.mock.calls[0].arguments[0], '/series');
    assert.deepStrictEqual(put.mock.calls[0].arguments[1], {
      ...series,
      seasons: [
        { seasonNumber: 0, monitored: false },
        { seasonNumber: 1, monitored: false },
        { seasonNumber: 2, monitored: true },
      ],
    });
    assert.deepStrictEqual(put.mock.calls[1].arguments[1], {
      ...series,
      seasons: [
        { seasonNumber: 0, monitored: false },
        { seasonNumber: 1, monitored: true },
        { seasonNumber: 2, monitored: true },
      ],
    });
    assert.strictEqual(series.monitored, true);
  });

  it('maps season monitoring errors to ArrApiError', async () => {
    const sonarr = buildSonarr();
    mock.method(getAxios(sonarr), 'get', async () => ({
      data: { id: 9, monitored: true, seasons: [] },
    }));
    mock.method(getAxios(sonarr), 'put', async () => {
      throw { response: { status: 500 } };
    });

    await assert.rejects(
      () => sonarr.setSeasonsMonitored(9, [1], false),
      (e: unknown) => {
        assert.ok(e instanceof ArrApiError);
        assert.strictEqual(e.code, 'arr_error');
        assert.strictEqual(e.status, 500);
        return true;
      }
    );
  });
});

describe('SonarrAPI search commands', () => {
  afterEach(() => mock.restoreAll());

  it('runs SeasonSearch with series and season', async () => {
    const sonarr = buildSonarr();
    const post = mock.method(getAxios(sonarr), 'post', async () => ({
      data: { id: 1 },
    }));

    await sonarr.searchSeason(9, 2);

    assert.strictEqual(post.mock.calls[0].arguments[0], '/command');
    assert.deepStrictEqual(post.mock.calls[0].arguments[1], {
      name: 'SeasonSearch',
      seriesId: 9,
      seasonNumber: 2,
    });
  });

  it('runs EpisodeSearch with episode ids', async () => {
    const sonarr = buildSonarr();
    const post = mock.method(getAxios(sonarr), 'post', async () => ({
      data: { id: 1 },
    }));

    await sonarr.searchEpisodes([101, 102]);

    assert.strictEqual(post.mock.calls[0].arguments[0], '/command');
    assert.deepStrictEqual(post.mock.calls[0].arguments[1], {
      name: 'EpisodeSearch',
      episodeIds: [101, 102],
    });
  });

  it('throws mapped ArrApiError when season search fails', async () => {
    const sonarr = buildSonarr();
    mock.method(getAxios(sonarr), 'post', async () => {
      throw { response: { status: 500 } };
    });

    await assert.rejects(
      () => sonarr.searchSeason(9, 2),
      (e: unknown) => {
        assert.ok(e instanceof ArrApiError);
        assert.strictEqual(e.code, 'arr_error');
        assert.strictEqual(e.status, 500);
        return true;
      }
    );
  });

  it('throws mapped ArrApiError when episode search fails', async () => {
    const sonarr = buildSonarr();
    mock.method(getAxios(sonarr), 'post', async () => {
      throw { response: { status: 401 } };
    });

    await assert.rejects(
      () => sonarr.searchEpisodes([101]),
      (e: unknown) => {
        assert.ok(e instanceof ArrApiError);
        assert.strictEqual(e.code, 'arr_auth_failed');
        assert.strictEqual(e.status, 401);
        return true;
      }
    );
  });
});

describe('SonarrAPI removeSeriesById', () => {
  afterEach(() => mock.restoreAll());

  it('deletes by id with deleteFiles and import list exclusion disabled by default', async () => {
    const sonarr = buildSonarr();
    const del = mock.method(getAxios(sonarr), 'delete', async () => ({}));

    await sonarr.removeSeriesById(9);

    assert.strictEqual(del.mock.calls[0].arguments[0], '/series/9');
    assert.deepStrictEqual(del.mock.calls[0].arguments[1], {
      params: { deleteFiles: false, addImportListExclusion: false },
    });
  });

  it('forwards explicit delete options using the Sonarr query parameter name', async () => {
    const sonarr = buildSonarr();
    const del = mock.method(getAxios(sonarr), 'delete', async () => ({}));

    await sonarr.removeSeriesById(9, {
      deleteFiles: true,
      addImportExclusion: true,
    });

    assert.deepStrictEqual(del.mock.calls[0].arguments[1], {
      params: { deleteFiles: true, addImportListExclusion: true },
    });
  });

  it('treats a 404 as already removed', async () => {
    const sonarr = buildSonarr();
    mock.method(getAxios(sonarr), 'delete', async () => {
      throw { response: { status: 404 } };
    });

    await assert.doesNotReject(() => sonarr.removeSeriesById(9));
  });

  it('maps other delete failures to ArrApiError', async () => {
    const sonarr = buildSonarr();
    mock.method(getAxios(sonarr), 'delete', async () => {
      throw { response: { status: 500 } };
    });

    await assert.rejects(
      () => sonarr.removeSeriesById(9),
      (e: unknown) => {
        assert.ok(e instanceof ArrApiError);
        assert.strictEqual(e.code, 'arr_error');
        assert.strictEqual(e.status, 500);
        return true;
      }
    );
  });
});

describe('SonarrAPI getQueue', () => {
  afterEach(() => mock.restoreAll());

  const queuedEpisode = sonarrQueueFixture.records[0];
  const makeQueueRecord = (id: number) => ({
    ...queuedEpisode,
    id,
    seriesId: id,
  });

  it('returns queue records including series, season and episode metadata', async () => {
    const sonarr = buildSonarr();
    const get = mock.method(getAxios(sonarr), 'get', async () => ({
      data: sonarrQueueFixture,
    }));

    const queue = await sonarr.getQueue();

    assert.strictEqual(get.mock.calls[0].arguments[0], '/queue');
    assert.deepStrictEqual(
      (get.mock.calls[0].arguments[1] as { params: unknown }).params,
      {
        includeEpisode: true,
        page: 1,
        pageSize: ARR_QUEUE_PAGE_SIZE,
      }
    );
    assert.strictEqual(queue.length, 1);
    assert.strictEqual(queue[0].seriesId, 9);
    assert.strictEqual(queue[0].episodeId, 101);
    assert.strictEqual(queue[0].seasonNumber, 1);
  });

  it('fetches all queue pages until totalRecords are collected', async () => {
    const sonarr = buildSonarr();
    const totalRecords = ARR_QUEUE_PAGE_SIZE + 2;
    const allRecords = Array.from({ length: totalRecords }, (_, index) =>
      makeQueueRecord(index + 1)
    );
    const get = mock.method(
      getAxios(sonarr),
      'get',
      async (_url: string, config: { params: Record<string, unknown> }) => {
        const page = Number(config.params.page);
        const pageSize = Number(config.params.pageSize);
        const start = (page - 1) * pageSize;

        return {
          data: {
            page,
            pageSize,
            sortKey: 'timeleft',
            sortDirection: 'ascending',
            totalRecords,
            records: allRecords.slice(start, start + pageSize),
          },
        };
      }
    );

    const queue = await sonarr.getQueue();

    assert.strictEqual(queue.length, totalRecords);
    assert.strictEqual(queue[0].seriesId, 1);
    assert.strictEqual(queue[totalRecords - 1].seriesId, totalRecords);
    assert.strictEqual(get.mock.callCount(), 2);
    for (const [index, call] of get.mock.calls.entries()) {
      assert.strictEqual(call.arguments[0], '/queue');
      assert.deepStrictEqual(
        (call.arguments[1] as { params: unknown }).params,
        {
          includeEpisode: true,
          page: index + 1,
          pageSize: ARR_QUEUE_PAGE_SIZE,
        }
      );
    }
  });

  it('stops after the first page when totalRecords is missing', async () => {
    const sonarr = buildSonarr();
    const get = mock.method(getAxios(sonarr), 'get', async () => ({
      data: {
        page: 1,
        pageSize: ARR_QUEUE_PAGE_SIZE,
        records: [makeQueueRecord(1)],
      },
    }));

    const queue = await sonarr.getQueue();

    assert.strictEqual(queue.length, 1);
    assert.strictEqual(get.mock.callCount(), 1);
  });
});
