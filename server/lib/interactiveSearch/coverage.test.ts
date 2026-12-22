import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  InteractiveSearchCoverageError,
  computeMissingEpisodeNumbers,
  getCoveredEpisodeNumbersForRelease,
  getReleaseEpisodeNumbers,
  validateMovieSelections,
  validateTvSelections,
  type CoverageReleaseInfo,
  type SeasonCoverageResult,
} from './coverage';

const releases = (
  entries: CoverageReleaseInfo[]
): Map<string, CoverageReleaseInfo> =>
  new Map(entries.map((entry) => [entry.releaseId, entry]));

const expectCoverageError = (fn: () => unknown, code: string): void => {
  assert.throws(fn, (error: unknown) => {
    assert.ok(error instanceof InteractiveSearchCoverageError);
    assert.equal(error.code, code);
    return true;
  });
};

describe('movie selection coverage', () => {
  it('accepts exactly one selection', () => {
    assert.equal(validateMovieSelections([{ releaseId: 'r1' }]), 'r1');
  });

  it('rejects zero selections as invalid_body', () => {
    expectCoverageError(() => validateMovieSelections([]), 'invalid_body');
  });

  it('rejects multiple selections with multiple_movie_selections', () => {
    expectCoverageError(
      () => validateMovieSelections([{ releaseId: 'r1' }, { releaseId: 'r2' }]),
      'multiple_movie_selections'
    );
  });
});

describe('TV selection coverage', () => {
  const seasonEpisodes = new Map([
    [0, [1, 2]],
    [1, [1, 2, 3, 4]],
  ]);

  it('expands a full season pack to every episode in the season list', () => {
    const result = validateTvSelections({
      selections: [{ releaseId: 'pack', seasonNumber: 1 }],
      allowedSeasons: [1],
      seasonEpisodes,
      releases: releases([
        {
          releaseId: 'pack',
          seasonNumber: 1,
          fullSeason: true,
          episodeNumbers: [],
          mappedEpisodeNumbers: [1, 2],
        },
      ]),
    });

    assert.equal(result.length, 1);
    assert.deepStrictEqual(result[0].coveredEpisodeNumbers, [1, 2, 3, 4]);
    assert.deepStrictEqual(result[0].missingEpisodeNumbers, []);
    assert.equal(result[0].packReleaseId, 'pack');
    assert.deepStrictEqual(result[0].coveredByRelease, {
      pack: [1, 2, 3, 4],
    });
  });

  it('rejects combining a season pack and episode-level selections', () => {
    expectCoverageError(
      () =>
        validateTvSelections({
          selections: [
            { releaseId: 'pack', seasonNumber: 1 },
            { releaseId: 'e1', seasonNumber: 1 },
          ],
          allowedSeasons: [1],
          seasonEpisodes,
          releases: releases([
            { releaseId: 'pack', seasonNumber: 1, fullSeason: true },
            {
              releaseId: 'e1',
              seasonNumber: 1,
              fullSeason: false,
              episodeNumbers: [1],
            },
          ]),
        }),
      'overlapping_selections'
    );
  });

  it('rejects more than one season pack', () => {
    expectCoverageError(
      () =>
        validateTvSelections({
          selections: [
            { releaseId: 'pack1', seasonNumber: 1 },
            { releaseId: 'pack2', seasonNumber: 1 },
          ],
          allowedSeasons: [1],
          seasonEpisodes,
          releases: releases([
            { releaseId: 'pack1', seasonNumber: 1, fullSeason: true },
            { releaseId: 'pack2', seasonNumber: 1, fullSeason: true },
          ]),
        }),
      'overlapping_selections'
    );
  });

  it('rejects overlapping episode selections', () => {
    expectCoverageError(
      () =>
        validateTvSelections({
          selections: [
            { releaseId: 'multi', seasonNumber: 1 },
            { releaseId: 'single', seasonNumber: 1 },
          ],
          allowedSeasons: [1],
          seasonEpisodes,
          releases: releases([
            {
              releaseId: 'multi',
              seasonNumber: 1,
              fullSeason: false,
              episodeNumbers: [1, 2],
            },
            {
              releaseId: 'single',
              seasonNumber: 1,
              fullSeason: false,
              episodeNumbers: [2],
            },
          ]),
        }),
      'overlapping_selections'
    );
  });

  it('allows non-overlapping multi-episode selections and computes gaps', () => {
    const result = validateTvSelections({
      selections: [
        { releaseId: 'multi', seasonNumber: 1 },
        { releaseId: 'single', seasonNumber: 1 },
      ],
      allowedSeasons: [1],
      seasonEpisodes,
      releases: releases([
        {
          releaseId: 'multi',
          seasonNumber: 1,
          fullSeason: false,
          episodeNumbers: [1, 2],
        },
        {
          releaseId: 'single',
          seasonNumber: 1,
          fullSeason: false,
          episodeNumbers: [4],
        },
      ]),
    });

    assert.deepStrictEqual(result[0].coveredEpisodeNumbers, [1, 2, 4]);
    assert.deepStrictEqual(result[0].missingEpisodeNumbers, [3]);
    assert.deepStrictEqual(
      getCoveredEpisodeNumbersForRelease(result[0], 'multi'),
      [1, 2]
    );
    assert.deepStrictEqual(
      getCoveredEpisodeNumbersForRelease(result[0], 'single'),
      [4]
    );
  });

  it('falls back to mappedEpisodeNumbers for episode-level releases', () => {
    assert.deepStrictEqual(
      getReleaseEpisodeNumbers({
        episodeNumbers: [],
        mappedEpisodeNumbers: [2, 3],
      }),
      [2, 3]
    );
    const result = validateTvSelections({
      selections: [{ releaseId: 'mapped', seasonNumber: 1 }],
      allowedSeasons: [1],
      seasonEpisodes,
      releases: releases([
        {
          releaseId: 'mapped',
          seasonNumber: 1,
          fullSeason: false,
          episodeNumbers: [],
          mappedEpisodeNumbers: [2, 3],
        },
      ]),
    });
    assert.deepStrictEqual(result[0].coveredEpisodeNumbers, [2, 3]);
    assert.deepStrictEqual(result[0].missingEpisodeNumbers, [1, 4]);
  });

  it('rejects duplicate release IDs', () => {
    expectCoverageError(
      () =>
        validateTvSelections({
          selections: [
            { releaseId: 'same', seasonNumber: 1 },
            { releaseId: 'same', seasonNumber: 1 },
          ],
          allowedSeasons: [1],
          seasonEpisodes,
          releases: releases([
            {
              releaseId: 'same',
              seasonNumber: 1,
              fullSeason: false,
              episodeNumbers: [1],
            },
          ]),
        }),
      'invalid_body'
    );
  });

  it('validates season membership and allowed seasons', () => {
    expectCoverageError(
      () =>
        validateTvSelections({
          selections: [{ releaseId: 'r', seasonNumber: 2 }],
          allowedSeasons: [1],
          seasonEpisodes,
          releases: releases([
            {
              releaseId: 'r',
              seasonNumber: 2,
              fullSeason: false,
              episodeNumbers: [1],
            },
          ]),
        }),
      'season_not_in_request'
    );

    expectCoverageError(
      () =>
        validateTvSelections({
          selections: [{ releaseId: 'r', seasonNumber: 1 }],
          allowedSeasons: [1],
          seasonEpisodes,
          releases: releases([
            {
              releaseId: 'r',
              seasonNumber: 2,
              fullSeason: false,
              episodeNumbers: [1],
            },
          ]),
        }),
      'season_not_in_request'
    );

    expectCoverageError(
      () =>
        validateTvSelections({
          selections: [{ releaseId: 'r', seasonNumber: 1 }],
          allowedSeasons: [1],
          seasonEpisodes,
          releases: releases([
            {
              releaseId: 'r',
              seasonNumber: 1,
              fullSeason: false,
              episodeNumbers: [9],
            },
          ]),
        }),
      'invalid_season'
    );
  });

  it('supports specials when passed in the season episode list', () => {
    const result: SeasonCoverageResult[] = validateTvSelections({
      selections: [{ releaseId: 'special', seasonNumber: 0 }],
      allowedSeasons: [0],
      seasonEpisodes,
      releases: releases([
        {
          releaseId: 'special',
          seasonNumber: 0,
          fullSeason: false,
          episodeNumbers: [1],
        },
      ]),
    });

    assert.equal(result[0].seasonNumber, 0);
    assert.deepStrictEqual(result[0].coveredEpisodeNumbers, [1]);
    assert.deepStrictEqual(result[0].missingEpisodeNumbers, [2]);
    assert.deepStrictEqual(computeMissingEpisodeNumbers([1, 2], [2]), [1]);
  });
});
