import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';

import type { AxiosInstance } from 'axios';

import {
  ArrApiError,
  RELEASE_SEARCH_TIMEOUT_MS,
} from '@server/api/servarr/base';
import type {
  RadarrMovieOptions,
  RadarrRelease,
} from '@server/api/servarr/radarr';
import RadarrAPI from '@server/api/servarr/radarr';
import radarrQueueFixture from '@server/test/fixtures/servarr/radarr-queue.json';
import radarrReleasesFixture from '@server/test/fixtures/servarr/radarr-releases.json';
import releaseCacheExpiredFixture from '@server/test/fixtures/servarr/release-cache-expired.json';

const radarrReleases = radarrReleasesFixture as RadarrRelease[];

function buildRadarr(): RadarrAPI {
  return new RadarrAPI({ url: 'http://localhost:7878/api/v3', apiKey: 'test' });
}

function getAxios(radarr: RadarrAPI): AxiosInstance {
  return (radarr as unknown as { axios: AxiosInstance }).axios;
}

describe('RadarrAPI removeMovie', () => {
  afterEach(() => mock.restoreAll());

  it('removes the movie when it exists in the library', async () => {
    const radarr = buildRadarr();
    mock.method(RadarrAPI.prototype, 'getMovieByTmdbId', async () => ({
      id: 7,
      title: 'Test Movie',
    }));
    const del = mock.method(getAxios(radarr), 'delete', async () => ({}));

    await radarr.removeMovie(550);

    assert.strictEqual(del.mock.callCount(), 1);
    assert.strictEqual(del.mock.calls[0].arguments[0], '/movie/7');
  });

  it('does nothing when the movie is not in the library', async () => {
    const radarr = buildRadarr();
    mock.method(getAxios(radarr), 'get', async () => ({
      data: [{ id: 0, title: 'Fight Club' }],
    }));
    const del = mock.method(getAxios(radarr), 'delete', async () => ({}));

    await assert.doesNotReject(() => radarr.removeMovie(550));
    assert.strictEqual(del.mock.callCount(), 0);
  });

  it('rejects when the tmdbId is unknown to the lookup', async () => {
    const radarr = buildRadarr();
    mock.method(getAxios(radarr), 'get', async () => ({ data: [] }));
    const del = mock.method(getAxios(radarr), 'delete', async () => ({}));

    await assert.rejects(() => radarr.removeMovie(550), /Movie not found/);
    assert.strictEqual(del.mock.callCount(), 0);
  });

  it('ignores a 404 when the movie was already removed in Radarr', async () => {
    const radarr = buildRadarr();
    mock.method(RadarrAPI.prototype, 'getMovieByTmdbId', async () => ({
      id: 7,
      title: 'Test Movie',
    }));
    mock.method(getAxios(radarr), 'delete', async () => {
      throw { response: { status: 404 } };
    });

    await assert.doesNotReject(() => radarr.removeMovie(550));
  });

  it('rethrows errors other than 404', async () => {
    const radarr = buildRadarr();
    mock.method(RadarrAPI.prototype, 'getMovieByTmdbId', async () => ({
      id: 7,
      title: 'Test Movie',
    }));
    mock.method(getAxios(radarr), 'delete', async () => {
      throw { response: { status: 500 } };
    });

    await assert.rejects(() => radarr.removeMovie(550));
  });

  it('rethrows a 404 from the lookup instead of treating it as removed', async () => {
    const radarr = buildRadarr();
    mock.method(getAxios(radarr), 'get', async () => {
      throw { response: { status: 404 } };
    });
    const del = mock.method(getAxios(radarr), 'delete', async () => ({}));

    await assert.rejects(
      () => radarr.removeMovie(550),
      (e: unknown) =>
        (e as { response?: { status?: number } }).response?.status === 404
    );
    assert.strictEqual(del.mock.callCount(), 0);
  });
});

describe('RadarrAPI getMovieByTmdbId', () => {
  afterEach(() => mock.restoreAll());

  it('rethrows a 401 from the lookup with the status intact', async () => {
    const radarr = buildRadarr();
    mock.method(getAxios(radarr), 'get', async () => {
      throw { response: { status: 401 } };
    });

    await assert.rejects(
      () => radarr.getMovieByTmdbId(550),
      (e: unknown) =>
        (e as { response?: { status?: number } }).response?.status === 401
    );
  });

  it('throws "Movie not found" when the lookup returns no results', async () => {
    const radarr = buildRadarr();
    mock.method(getAxios(radarr), 'get', async () => ({ data: [] }));

    await assert.rejects(() => radarr.getMovieByTmdbId(550), {
      message: 'Movie not found',
    });
  });
});

describe('RadarrAPI addMovie', () => {
  afterEach(() => mock.restoreAll());

  it('does not trigger a search for an existing, monitored movie that is not yet available', async () => {
    const radarr = buildRadarr();
    const options: RadarrMovieOptions = {
      title: 'Test Movie',
      qualityProfileId: 1,
      minimumAvailability: 'Released',
      tags: [],
      profileId: 1,
      year: 2026,
      rootFolderPath: '/movies',
      tmdbId: 7,
      searchNow: true,
    };
    mock.method(RadarrAPI.prototype, 'getMovieByTmdbId', async () => ({
      id: 7,
      title: 'Test Movie',
      monitored: true,
      hasFile: false,
      isAvailable: false,
    }));

    const search = mock.method(
      RadarrAPI.prototype,
      'searchMovie',
      async () => {}
    );
    await radarr.addMovie(options);

    assert.strictEqual(search.mock.callCount(), 0);
  });

  it('triggers a search for an existing, monitored movie that is already available', async () => {
    const radarr = buildRadarr();
    const options: RadarrMovieOptions = {
      title: 'Test Movie',
      qualityProfileId: 1,
      minimumAvailability: 'Released',
      tags: [],
      profileId: 1,
      year: 2026,
      rootFolderPath: '/movies',
      tmdbId: 7,
      searchNow: true,
    };
    mock.method(RadarrAPI.prototype, 'getMovieByTmdbId', async () => ({
      id: 7,
      title: 'Test Movie',
      monitored: true,
      hasFile: false,
      isAvailable: true,
    }));

    const search = mock.method(
      RadarrAPI.prototype,
      'searchMovie',
      async () => {}
    );
    await radarr.addMovie(options);

    assert.strictEqual(search.mock.callCount(), 1);
  });

  it('does not trigger a search for an existing, previously unmonitored movie that is not yet available', async () => {
    const radarr = buildRadarr();
    const options: RadarrMovieOptions = {
      title: 'Test Movie',
      qualityProfileId: 1,
      minimumAvailability: 'Released',
      tags: [],
      profileId: 1,
      year: 2026,
      rootFolderPath: '/movies',
      tmdbId: 7,
      monitored: true,
      searchNow: true,
    };
    mock.method(RadarrAPI.prototype, 'getMovieByTmdbId', async () => ({
      id: 7,
      title: 'Test Movie',
      monitored: false,
      hasFile: false,
      tags: [],
    }));
    const put = mock.method(getAxios(radarr), 'put', async () => ({
      data: { id: 7, title: 'Test Movie', monitored: true, isAvailable: false },
    }));

    const search = mock.method(
      RadarrAPI.prototype,
      'searchMovie',
      async () => {}
    );
    await radarr.addMovie(options);

    assert.strictEqual(put.mock.callCount(), 1);
    assert.strictEqual(search.mock.callCount(), 0);
  });

  it('triggers a search for an existing, previously unmonitored movie that is already available', async () => {
    const radarr = buildRadarr();
    const options: RadarrMovieOptions = {
      title: 'Test Movie',
      qualityProfileId: 1,
      minimumAvailability: 'Released',
      tags: [],
      profileId: 1,
      year: 2026,
      rootFolderPath: '/movies',
      tmdbId: 7,
      monitored: true,
      searchNow: true,
    };
    mock.method(RadarrAPI.prototype, 'getMovieByTmdbId', async () => ({
      id: 7,
      title: 'Test Movie',
      monitored: false,
      hasFile: false,
      tags: [],
    }));
    const put = mock.method(getAxios(radarr), 'put', async () => ({
      data: { id: 7, title: 'Test Movie', monitored: true, isAvailable: true },
    }));

    const search = mock.method(
      RadarrAPI.prototype,
      'searchMovie',
      async () => {}
    );
    await radarr.addMovie(options);

    assert.strictEqual(put.mock.callCount(), 1);
    assert.strictEqual(search.mock.callCount(), 1);
    assert.strictEqual(search.mock.calls[0].arguments[0], 7);
  });
});

describe('RadarrAPI release search and grab', () => {
  afterEach(() => mock.restoreAll());

  it('retrieves releases with long timeout, signal and without response caching', async () => {
    const radarr = buildRadarr();
    const controller = new AbortController();
    const get = mock.method(getAxios(radarr), 'get', async () => ({
      data: radarrReleases,
    }));

    const first = await radarr.getReleases(42, { signal: controller.signal });
    const second = await radarr.getReleases(42, {
      signal: controller.signal,
    });

    assert.deepStrictEqual(first, radarrReleases);
    assert.deepStrictEqual(second, radarrReleases);
    assert.strictEqual(get.mock.callCount(), 2);

    const [url, config] = get.mock.calls[0].arguments as [
      string,
      Record<string, unknown>,
    ];
    assert.strictEqual(url, '/release');
    assert.deepStrictEqual(config.params, { movieId: 42 });
    assert.strictEqual(config.timeout, RELEASE_SEARCH_TIMEOUT_MS);
    assert.strictEqual(config.signal, controller.signal);
  });

  it('allows overriding the release search timeout', async () => {
    const radarr = buildRadarr();
    const get = mock.method(getAxios(radarr), 'get', async () => ({
      data: [],
    }));

    await radarr.getReleases(42, { timeout: 1234 });

    const config = get.mock.calls[0].arguments[1] as Record<string, unknown>;
    assert.strictEqual(config.timeout, 1234);
  });

  it('maps timeouts and aborts to arr_timeout', async () => {
    for (const error of [
      {
        isAxiosError: true,
        code: 'ECONNABORTED',
        message: 'timeout of 180000ms exceeded',
        config: {
          baseURL: 'https://user:pass@arr.example',
          params: { apikey: 'secret-api-key' },
        },
      },
      { name: 'AbortError', message: 'canceled' },
    ]) {
      const radarr = buildRadarr();
      mock.method(getAxios(radarr), 'get', async () => {
        throw error;
      });

      await assert.rejects(
        () => radarr.getReleases(42),
        (e: unknown) => {
          assert.ok(e instanceof ArrApiError);
          assert.strictEqual(e.code, 'arr_timeout');
          assert.strictEqual(e.retryable, true);
          assert.doesNotMatch(e.message, /secret-api-key|user:pass|https:\/\//);
          return true;
        }
      );
      mock.restoreAll();
    }
  });

  it('maps 401 and 403 to arr_auth_failed', async () => {
    for (const status of [401, 403]) {
      const radarr = buildRadarr();
      mock.method(getAxios(radarr), 'get', async () => {
        throw { response: { status } };
      });

      await assert.rejects(
        () => radarr.getReleases(42),
        (e: unknown) => {
          assert.ok(e instanceof ArrApiError);
          assert.strictEqual(e.code, 'arr_auth_failed');
          assert.strictEqual(e.status, status);
          assert.strictEqual(e.retryable, false);
          return true;
        }
      );
      mock.restoreAll();
    }
  });

  it('maps network failures without a response to arr_unreachable', async () => {
    const radarr = buildRadarr();
    mock.method(getAxios(radarr), 'get', async () => {
      throw {
        isAxiosError: true,
        request: {},
        message: 'connect ECONNREFUSED 10.0.0.5:7878',
      };
    });

    await assert.rejects(
      () => radarr.getReleases(42),
      (e: unknown) => {
        assert.ok(e instanceof ArrApiError);
        assert.strictEqual(e.code, 'arr_unreachable');
        assert.strictEqual(e.status, undefined);
        assert.strictEqual(e.retryable, true);
        assert.doesNotMatch(e.message, /10\.0\.0\.5/);
        return true;
      }
    );
  });

  it('maps release cache expiry errors to release_cache_expired', async () => {
    for (const status of [400, 404, 409]) {
      const radarr = buildRadarr();
      mock.method(getAxios(radarr), 'get', async () => {
        throw {
          response: { status, data: releaseCacheExpiredFixture },
        };
      });

      await assert.rejects(
        () => radarr.getReleases(42),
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

  it('maps other HTTP errors to arr_error without leaking response bodies', async () => {
    const radarr = buildRadarr();
    mock.method(getAxios(radarr), 'get', async () => {
      throw {
        response: { status: 500, data: { message: 'internal secret detail' } },
      };
    });

    await assert.rejects(
      () => radarr.getReleases(42),
      (e: unknown) => {
        assert.ok(e instanceof ArrApiError);
        assert.strictEqual(e.code, 'arr_error');
        assert.strictEqual(e.status, 500);
        assert.strictEqual(e.retryable, false);
        assert.doesNotMatch(e.message, /internal secret detail/);
        return true;
      }
    );
  });

  it('grabs a release with raw identifiers and override fields', async () => {
    const radarr = buildRadarr();
    const controller = new AbortController();
    const release = radarrReleases[1];
    const post = mock.method(getAxios(radarr), 'post', async () => ({
      data: release,
    }));

    await radarr.grabRelease(release, {
      movieId: 42,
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
    assert.strictEqual(payload.movieId, 42);
    assert.deepStrictEqual(payload.quality, release.quality);
    assert.deepStrictEqual(payload.languages, release.languages);
    assert.strictEqual(config.timeout, RELEASE_SEARCH_TIMEOUT_MS);
    assert.strictEqual(config.signal, controller.signal);
  });

  it('honors shouldOverride false and omits undefined payload keys', async () => {
    const radarr = buildRadarr();
    const release: RadarrRelease = {
      ...radarrReleases[0],
      releaseGroup: undefined,
      movieId: undefined,
    };
    const post = mock.method(getAxios(radarr), 'post', async () => ({}));

    await radarr.grabRelease(release, {
      movieId: 42,
      shouldOverride: false,
      timeout: 5000,
    });

    const payload = post.mock.calls[0].arguments[1] as Record<string, unknown>;
    const config = post.mock.calls[0].arguments[2] as Record<string, unknown>;
    assert.strictEqual(payload.shouldOverride, false);
    assert.strictEqual(payload.movieId, 42);
    assert.strictEqual('releaseGroup' in payload, false);
    assert.strictEqual(config.timeout, 5000);
  });

  it('maps release cache expiry while grabbing', async () => {
    const radarr = buildRadarr();
    mock.method(getAxios(radarr), 'post', async () => {
      throw {
        response: { status: 404, data: releaseCacheExpiredFixture },
      };
    });

    await assert.rejects(
      () => radarr.grabRelease(radarrReleases[0], { movieId: 42 }),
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
    const radarr = buildRadarr();
    mock.method(getAxios(radarr), 'post', async () => {
      throw { response: { status: 409 } };
    });

    await assert.rejects(
      () => radarr.grabRelease(radarrReleases[0], { movieId: 42 }),
      (e: unknown) => {
        assert.ok(e instanceof ArrApiError);
        assert.strictEqual(e.code, 'arr_error');
        assert.strictEqual(e.status, 409);
        return true;
      }
    );
  });
});

describe('RadarrAPI addMovieUnmonitored', () => {
  afterEach(() => mock.restoreAll());

  const options: RadarrMovieOptions = {
    title: 'Test Movie',
    qualityProfileId: 3,
    minimumAvailability: 'Released',
    tags: [4],
    profileId: 2,
    year: 2026,
    rootFolderPath: '/movies',
    tmdbId: 7,
  };

  it('creates a new movie unmonitored without triggering a search', async () => {
    const radarr = buildRadarr();
    mock.method(RadarrAPI.prototype, 'getMovieByTmdbId', async () => ({
      title: 'Test Movie',
      tmdbId: 7,
      year: 2026,
      tags: [],
    }));
    const post = mock.method(getAxios(radarr), 'post', async () => ({
      data: { id: 10, title: 'Test Movie', monitored: false },
    }));
    const put = mock.method(getAxios(radarr), 'put', async () => ({}));
    const search = mock.method(
      RadarrAPI.prototype,
      'searchMovie',
      async () => {}
    );

    const result = await radarr.addMovieUnmonitored(options);

    assert.strictEqual(result.id, 10);
    assert.strictEqual(post.mock.callCount(), 1);
    assert.strictEqual(put.mock.callCount(), 0);
    assert.strictEqual(search.mock.callCount(), 0);

    const [url, payload] = post.mock.calls[0].arguments as [
      string,
      Record<string, unknown>,
    ];
    assert.strictEqual(url, '/movie');
    assert.strictEqual(payload.title, options.title);
    assert.strictEqual(payload.qualityProfileId, options.qualityProfileId);
    assert.strictEqual(payload.profileId, options.profileId);
    assert.strictEqual(payload.rootFolderPath, options.rootFolderPath);
    assert.strictEqual(
      payload.minimumAvailability,
      options.minimumAvailability
    );
    assert.strictEqual(payload.tmdbId, options.tmdbId);
    assert.strictEqual(payload.year, options.year);
    assert.deepStrictEqual(payload.tags, options.tags);
    assert.strictEqual(payload.titleSlug, '7');
    assert.strictEqual(payload.monitored, false);
    assert.deepStrictEqual(payload.addOptions, { searchForMovie: false });
  });

  it('returns an existing movie unchanged without PUT, POST or search', async () => {
    const radarr = buildRadarr();
    const existing = {
      id: 7,
      title: 'Test Movie',
      monitored: true,
      hasFile: false,
      tags: [1],
      qualityProfileId: 1,
    };
    mock.method(RadarrAPI.prototype, 'getMovieByTmdbId', async () => existing);
    const post = mock.method(getAxios(radarr), 'post', async () => ({}));
    const put = mock.method(getAxios(radarr), 'put', async () => ({}));
    const search = mock.method(
      RadarrAPI.prototype,
      'searchMovie',
      async () => {}
    );

    const result = await radarr.addMovieUnmonitored(options);

    assert.strictEqual(result, existing);
    assert.strictEqual(post.mock.callCount(), 0);
    assert.strictEqual(put.mock.callCount(), 0);
    assert.strictEqual(search.mock.callCount(), 0);
  });

  it('maps add failures to ArrApiError', async () => {
    const radarr = buildRadarr();
    mock.method(RadarrAPI.prototype, 'getMovieByTmdbId', async () => ({
      title: 'Test Movie',
      tmdbId: 7,
      year: 2026,
      tags: [],
    }));
    mock.method(getAxios(radarr), 'post', async () => {
      throw { response: { status: 401 } };
    });

    await assert.rejects(
      () => radarr.addMovieUnmonitored(options),
      (e: unknown) => {
        assert.ok(e instanceof ArrApiError);
        assert.strictEqual(e.code, 'arr_auth_failed');
        assert.strictEqual(e.status, 401);
        return true;
      }
    );
  });

  it('throws an ArrApiError when Radarr does not accept the movie', async () => {
    const radarr = buildRadarr();
    mock.method(RadarrAPI.prototype, 'getMovieByTmdbId', async () => ({
      title: 'Test Movie',
      tmdbId: 7,
      year: 2026,
      tags: [],
    }));
    mock.method(getAxios(radarr), 'post', async () => ({ data: {} }));

    await assert.rejects(
      () => radarr.addMovieUnmonitored(options),
      (e: unknown) => {
        assert.ok(e instanceof ArrApiError);
        assert.strictEqual(e.code, 'arr_error');
        return true;
      }
    );
  });
});

describe('RadarrAPI setMovieMonitored', () => {
  afterEach(() => mock.restoreAll());

  it('preserves all other movie fields when updating monitored', async () => {
    const radarr = buildRadarr();
    const movie = {
      id: 42,
      title: 'Test Movie',
      monitored: true,
      qualityProfileId: 3,
      profileId: 2,
      rootFolderPath: '/movies',
      minimumAvailability: 'Released',
      tags: [4],
      hasFile: false,
      tmdbId: 7,
      year: 2026,
    };
    const get = mock.method(getAxios(radarr), 'get', async () => ({
      data: movie,
    }));
    const put = mock.method(getAxios(radarr), 'put', async () => ({
      data: { ...movie, monitored: false },
    }));

    await radarr.setMovieMonitored(42, false);

    assert.strictEqual(get.mock.calls[0].arguments[0], '/movie/42');
    assert.strictEqual(put.mock.calls[0].arguments[0], '/movie');
    assert.deepStrictEqual(put.mock.calls[0].arguments[1], {
      ...movie,
      monitored: false,
    });
    assert.strictEqual(movie.monitored, true);
  });

  it('maps monitoring update errors', async () => {
    const radarr = buildRadarr();
    mock.method(getAxios(radarr), 'get', async () => ({
      data: { id: 42, monitored: true },
    }));
    mock.method(getAxios(radarr), 'put', async () => {
      throw { response: { status: 500 } };
    });

    await assert.rejects(
      () => radarr.setMovieMonitored(42, false),
      (e: unknown) => {
        assert.ok(e instanceof ArrApiError);
        assert.strictEqual(e.code, 'arr_error');
        assert.strictEqual(e.status, 500);
        return true;
      }
    );
  });
});

describe('RadarrAPI removeMovieById', () => {
  afterEach(() => mock.restoreAll());

  it('deletes by id with deleteFiles and import exclusion disabled by default', async () => {
    const radarr = buildRadarr();
    const del = mock.method(getAxios(radarr), 'delete', async () => ({}));

    await radarr.removeMovieById(42);

    assert.strictEqual(del.mock.calls[0].arguments[0], '/movie/42');
    assert.deepStrictEqual(del.mock.calls[0].arguments[1], {
      params: { deleteFiles: false, addImportExclusion: false },
    });
  });

  it('forwards explicit delete options', async () => {
    const radarr = buildRadarr();
    const del = mock.method(getAxios(radarr), 'delete', async () => ({}));

    await radarr.removeMovieById(42, {
      deleteFiles: true,
      addImportExclusion: true,
    });

    assert.deepStrictEqual(del.mock.calls[0].arguments[1], {
      params: { deleteFiles: true, addImportExclusion: true },
    });
  });

  it('treats a 404 as already removed', async () => {
    const radarr = buildRadarr();
    mock.method(getAxios(radarr), 'delete', async () => {
      throw { response: { status: 404 } };
    });

    await assert.doesNotReject(() => radarr.removeMovieById(42));
  });

  it('maps other delete failures to ArrApiError', async () => {
    const radarr = buildRadarr();
    mock.method(getAxios(radarr), 'delete', async () => {
      throw { response: { status: 500 } };
    });

    await assert.rejects(
      () => radarr.removeMovieById(42),
      (e: unknown) => {
        assert.ok(e instanceof ArrApiError);
        assert.strictEqual(e.code, 'arr_error');
        assert.strictEqual(e.status, 500);
        return true;
      }
    );
  });
});

describe('RadarrAPI searchMovie', () => {
  afterEach(() => mock.restoreAll());

  it('runs MoviesSearch with the movie id', async () => {
    const radarr = buildRadarr();
    const post = mock.method(getAxios(radarr), 'post', async () => ({
      data: { id: 1 },
    }));

    await radarr.searchMovie(42);

    assert.strictEqual(post.mock.calls[0].arguments[0], '/command');
    assert.deepStrictEqual(post.mock.calls[0].arguments[1], {
      name: 'MoviesSearch',
      movieIds: [42],
    });
  });

  it('swallows errors by default and throws mapped ArrApiError when requested', async () => {
    const radarr = buildRadarr();
    mock.method(getAxios(radarr), 'post', async () => {
      throw { response: { status: 500 } };
    });

    await assert.doesNotReject(() => radarr.searchMovie(42));

    await assert.rejects(
      () => radarr.searchMovie(42, true),
      (e: unknown) => {
        assert.ok(e instanceof ArrApiError);
        assert.strictEqual(e.code, 'arr_error');
        assert.strictEqual(e.status, 500);
        return true;
      }
    );
  });
});

describe('RadarrAPI getQueue', () => {
  afterEach(() => mock.restoreAll());

  it('returns queue records including movie metadata', async () => {
    const radarr = buildRadarr();
    const get = mock.method(getAxios(radarr), 'get', async () => ({
      data: radarrQueueFixture,
    }));

    const queue = await radarr.getQueue();

    assert.strictEqual(get.mock.calls[0].arguments[0], '/queue');
    assert.deepStrictEqual(
      (get.mock.calls[0].arguments[1] as { params: unknown }).params,
      { includeEpisode: true }
    );
    assert.strictEqual(queue.length, 1);
    assert.strictEqual(queue[0].movieId, 42);
  });
});
