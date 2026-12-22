import { MediaType } from '@server/constants/media';
import type {
  InteractiveSearchRelease,
  InteractiveSearchRollbackResponse,
  InteractiveSearchTarget,
} from '@server/interfaces/api/interactiveSearchInterfaces';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildGrabSelections,
  getActiveRequestedSeasonNumbers,
  getReleaseEpisodeNumbers,
  getReleaseKind,
  getSeasonCoverage,
  getSeasonEpisodeNumbers,
  getSeasonReleaseConflict,
  getSeasonScope,
  getUseProfileSeasonNumbers,
  hasTruncatedReleaseData,
  isPartialRollbackResponse,
  reconcileReleaseSelections,
  validateMovieSelection,
  validateTvSelections,
} from './interactiveSearchCoverage';

const createRelease = (
  overrides: Partial<InteractiveSearchRelease> &
    Pick<InteractiveSearchRelease, 'id'>
): InteractiveSearchRelease => ({
  title: overrides.title ?? overrides.id,
  quality: { name: 'WEBDL-1080p', resolution: 1080, source: 'WEB-DL' },
  languages: [{ id: 1, name: 'English' }],
  size: 1_000_000_000,
  ageHours: 12,
  releaseGroup: 'GROUP',
  protocol: 'torrent',
  seeders: 10,
  leechers: 1,
  customFormatScore: 100,
  indexer: 'Indexer',
  rejected: false,
  rejections: [],
  seasonNumber: 1,
  fullSeason: false,
  episodeNumbers: [1],
  absoluteEpisodeNumbers: [1],
  episodeCount: 1,
  isPartialSeason: false,
  ...overrides,
});

const createTarget = (
  overrides: Partial<InteractiveSearchTarget> = {}
): InteractiveSearchTarget => ({
  mediaType: MediaType.TV,
  tmdbId: 1,
  tvdbId: 2,
  title: 'Test Show',
  is4k: false,
  serverId: 0,
  serverName: 'Sonarr',
  arrType: 'sonarr',
  arrItemId: 3,
  createdByFlow: true,
  canRollback: true,
  rollbackBlockReason: null,
  requestedSeasons: [1],
  seasons: [
    { seasonNumber: 0, episodeCount: 2, monitored: false },
    { seasonNumber: 1, episodeCount: 10, monitored: false },
    { seasonNumber: 2, episodeCount: 8, monitored: false },
    { seasonNumber: 3, episodeCount: 0, monitored: false },
  ],
  ...overrides,
});

describe('validateMovieSelection', () => {
  it('accepts exactly one movie release', () => {
    const validation = validateMovieSelection(['release-1']);

    assert.equal(validation.valid, true);
    assert.equal(validation.releaseId, 'release-1');
    assert.equal(validation.conflict, null);
  });

  it('rejects an empty movie selection', () => {
    const validation = validateMovieSelection([]);

    assert.equal(validation.valid, false);
    assert.equal(validation.releaseId, null);
    assert.equal(validation.conflict?.code, 'no_selection');
  });

  it('rejects multiple movie selections', () => {
    const validation = validateMovieSelection(['release-1', 'release-2']);

    assert.equal(validation.valid, false);
    assert.equal(validation.releaseId, null);
    assert.equal(validation.conflict?.code, 'multiple_movie_selections');
    assert.deepEqual(validation.conflict?.conflictingReleaseIds, ['release-1']);
  });
});

describe('episode helpers', () => {
  it('normalizes API episodes and falls back to episodeCount', () => {
    assert.deepEqual(
      getSeasonEpisodeNumbers({
        episodes: [{ episodeNumber: 2, monitored: false, hasFile: false }, 1],
      }),
      [1, 2]
    );
    assert.deepEqual(getSeasonEpisodeNumbers({ episodeCount: 3 }), [1, 2, 3]);
    assert.deepEqual(getSeasonEpisodeNumbers({}), []);
  });

  it('expands full season packs to the known season episodes', () => {
    const pack = createRelease({
      id: 'pack',
      fullSeason: true,
      episodeNumbers: undefined,
      absoluteEpisodeNumbers: undefined,
      episodeCount: 3,
    });

    assert.deepEqual(getReleaseEpisodeNumbers(pack, [1, 2, 5]), [1, 2, 5]);
    assert.deepEqual(getReleaseEpisodeNumbers(pack, []), []);
  });

  it('uses listed episodes for partial season packs and falls back to absolute numbers', () => {
    const partialPack = createRelease({
      id: 'partial-pack',
      fullSeason: true,
      isPartialSeason: true,
      episodeNumbers: [1, 2],
    });
    assert.deepEqual(
      getReleaseEpisodeNumbers(partialPack, [1, 2, 3, 4]),
      [1, 2]
    );

    const animeRelease = createRelease({
      id: 'anime-ep',
      episodeNumbers: [],
      absoluteEpisodeNumbers: [12],
    });
    assert.deepEqual(getReleaseEpisodeNumbers(animeRelease), [12]);

    const partialCoverage = getSeasonCoverage({
      seasonNumber: 1,
      selectedReleases: [partialPack],
      episodeCount: 4,
    });
    assert.deepEqual(partialCoverage.coveredEpisodeNumbers, [1, 2]);
    assert.deepEqual(partialCoverage.missingEpisodeNumbers, [3, 4]);
  });
});

describe('release type classification', () => {
  it('classifies full seasons as packs regardless of isPartialSeason', () => {
    const release = createRelease({
      id: 'pack',
      fullSeason: true,
      isPartialSeason: true,
      episodeNumbers: [1, 2],
      episodeCount: 2,
    });

    assert.equal(getReleaseKind(release), 'pack');
  });

  it('labels multi-episode releases as multi instead of partial packs', () => {
    const release = createRelease({
      id: 'multi',
      fullSeason: false,
      isPartialSeason: true,
      episodeNumbers: [1, 2],
      episodeCount: 2,
    });

    assert.equal(getReleaseKind(release), 'multi');
    assert.equal(getReleaseKind(createRelease({ id: 'single' })), 'single');
  });
});

describe('isPartialRollbackResponse', () => {
  const createResponse = (
    overrides: Partial<InteractiveSearchRollbackResponse> = {}
  ): InteractiveSearchRollbackResponse => ({
    rolledBack: false,
    reason: null,
    keptTitle: true,
    deletedRequest: false,
    removedFromArr: false,
    ...overrides,
  });

  it('treats arr_removal_failed and request_deletion_failed as partial', () => {
    assert.equal(
      isPartialRollbackResponse(
        createResponse({ reason: 'arr_removal_failed' })
      ),
      true
    );
    assert.equal(
      isPartialRollbackResponse(
        createResponse({
          reason: 'request_deletion_failed',
          removedFromArr: true,
        })
      ),
      true
    );
  });

  it('treats mismatched flags and legacy failures as partial', () => {
    assert.equal(
      isPartialRollbackResponse(
        createResponse({ deletedRequest: true, removedFromArr: false })
      ),
      true
    );
    assert.equal(
      isPartialRollbackResponse(createResponse({ reason: 'rollback_failed' })),
      true
    );
    assert.equal(
      isPartialRollbackResponse(createResponse({ reason: 'partial_rollback' })),
      true
    );
  });

  it('does not mark successful or blocked kept-title responses as partial', () => {
    assert.equal(
      isPartialRollbackResponse(
        createResponse({
          rolledBack: true,
          deletedRequest: true,
          removedFromArr: true,
        })
      ),
      false
    );
    assert.equal(
      isPartialRollbackResponse(createResponse({ reason: 'has_file' })),
      false
    );
    assert.equal(
      isPartialRollbackResponse(
        createResponse({ reason: 'not_created_by_flow' })
      ),
      false
    );
  });
});

describe('getSeasonReleaseConflict', () => {
  it('rejects a pack when episode releases are selected', () => {
    const pack = createRelease({ id: 'pack', fullSeason: true });
    const episode = createRelease({ id: 'ep-1', episodeNumbers: [1] });

    assert.equal(
      getSeasonReleaseConflict({
        seasonNumber: 1,
        release: pack,
        selectedReleases: [episode],
      })?.code,
      'pack_conflict'
    );
  });

  it('rejects an episode release when a pack is selected', () => {
    const pack = createRelease({ id: 'pack', fullSeason: true });
    const episode = createRelease({ id: 'ep-1', episodeNumbers: [1] });

    assert.equal(
      getSeasonReleaseConflict({
        seasonNumber: 1,
        release: episode,
        selectedReleases: [pack],
      })?.code,
      'pack_conflict'
    );
  });

  it('rejects overlapping episode releases', () => {
    const multi = createRelease({
      id: 'ep-1-2',
      episodeNumbers: [1, 2],
      episodeCount: 2,
    });
    const episode = createRelease({ id: 'ep-2', episodeNumbers: [2] });

    const conflict = getSeasonReleaseConflict({
      seasonNumber: 1,
      release: episode,
      selectedReleases: [multi],
    });

    assert.equal(conflict?.code, 'overlapping_episodes');
    assert.deepEqual(conflict?.episodeNumbers, [2]);
    assert.deepEqual(conflict?.conflictingReleaseIds, ['ep-1-2']);
  });

  it('allows non-overlapping multi-episode releases', () => {
    const first = createRelease({
      id: 'ep-1-2',
      episodeNumbers: [1, 2],
      episodeCount: 2,
    });
    const second = createRelease({
      id: 'ep-3-4',
      episodeNumbers: [3, 4],
      episodeCount: 2,
    });

    assert.equal(
      getSeasonReleaseConflict({
        seasonNumber: 1,
        release: second,
        selectedReleases: [first],
      }),
      null
    );
  });

  it('allows toggling off an already selected release', () => {
    const release = createRelease({ id: 'ep-1', episodeNumbers: [1] });

    assert.equal(
      getSeasonReleaseConflict({
        seasonNumber: 1,
        release,
        selectedReleases: [release],
      }),
      null
    );
  });
});

describe('getSeasonCoverage', () => {
  it('covers all episodes with a season pack and reports gaps otherwise', () => {
    const pack = createRelease({ id: 'pack', fullSeason: true });
    const packCoverage = getSeasonCoverage({
      seasonNumber: 1,
      selectedReleases: [pack],
      episodeCount: 4,
    });

    assert.equal(packCoverage.valid, true);
    assert.equal(packCoverage.packSelected, true);
    assert.deepEqual(packCoverage.coveredEpisodeNumbers, [1, 2, 3, 4]);
    assert.deepEqual(packCoverage.missingEpisodeNumbers, []);

    const episode = createRelease({
      id: 'ep-1-2',
      episodeNumbers: [1, 2],
      episodeCount: 2,
    });
    const partialCoverage = getSeasonCoverage({
      seasonNumber: 1,
      selectedReleases: [episode],
      episodeCount: 4,
    });

    assert.equal(partialCoverage.valid, true);
    assert.deepEqual(partialCoverage.coveredEpisodeNumbers, [1, 2]);
    assert.deepEqual(partialCoverage.missingEpisodeNumbers, [3, 4]);
  });

  it('uses season episodes from the API when provided', () => {
    const pack = createRelease({ id: 'pack', fullSeason: true });
    const coverage = getSeasonCoverage({
      seasonNumber: 1,
      selectedReleases: [pack],
      episodes: [
        { episodeNumber: 1, monitored: false, hasFile: false },
        { episodeNumber: 2, monitored: false, hasFile: false },
        { episodeNumber: 5, monitored: false, hasFile: false },
      ],
    });

    assert.deepEqual(coverage.episodeNumbers, [1, 2, 5]);
    assert.deepEqual(coverage.coveredEpisodeNumbers, [1, 2, 5]);
    assert.deepEqual(coverage.missingEpisodeNumbers, []);
  });

  it('rejects pack plus episode selections in the same season', () => {
    const pack = createRelease({ id: 'pack', fullSeason: true });
    const episode = createRelease({ id: 'ep-1', episodeNumbers: [1] });
    const coverage = getSeasonCoverage({
      seasonNumber: 1,
      selectedReleases: [pack, episode],
      episodeCount: 3,
    });

    assert.equal(coverage.valid, false);
    assert.equal(
      coverage.conflicts.some((conflict) => conflict.code === 'pack_conflict'),
      true
    );
  });

  it('rejects overlapping episode selections', () => {
    const first = createRelease({ id: 'ep-1-2', episodeNumbers: [1, 2] });
    const second = createRelease({ id: 'ep-2-3', episodeNumbers: [2, 3] });
    const coverage = getSeasonCoverage({
      seasonNumber: 1,
      selectedReleases: [first, second],
      episodeCount: 4,
    });

    assert.equal(coverage.valid, false);
    const conflict = coverage.conflicts.find(
      (item) => item.code === 'overlapping_episodes'
    );
    assert.deepEqual(conflict?.episodeNumbers, [2]);
    assert.deepEqual(conflict?.conflictingReleaseIds, ['ep-1-2']);
    assert.deepEqual(coverage.coveredEpisodeNumbers, [1, 2, 3]);
    assert.deepEqual(coverage.missingEpisodeNumbers, [4]);
  });

  it('allows non-overlapping multi-episode selections', () => {
    const first = createRelease({ id: 'ep-1-2', episodeNumbers: [1, 2] });
    const second = createRelease({ id: 'ep-3-4', episodeNumbers: [3, 4] });
    const coverage = getSeasonCoverage({
      seasonNumber: 1,
      selectedReleases: [first, second],
      episodeCount: 4,
    });

    assert.equal(coverage.valid, true);
    assert.deepEqual(coverage.conflicts, []);
    assert.deepEqual(coverage.coveredEpisodeNumbers, [1, 2, 3, 4]);
    assert.deepEqual(coverage.missingEpisodeNumbers, []);
  });

  it('rejects duplicate release selections and multiple packs', () => {
    const episode = createRelease({ id: 'ep-1', episodeNumbers: [1] });
    const duplicateCoverage = getSeasonCoverage({
      seasonNumber: 1,
      selectedReleases: [episode, episode],
      episodeCount: 3,
    });

    assert.equal(duplicateCoverage.valid, false);
    assert.equal(
      duplicateCoverage.conflicts.some(
        (conflict) => conflict.code === 'duplicate_release'
      ),
      true
    );

    const packOne = createRelease({ id: 'pack-1', fullSeason: true });
    const packTwo = createRelease({ id: 'pack-2', fullSeason: true });
    const packCoverage = getSeasonCoverage({
      seasonNumber: 1,
      selectedReleases: [packOne, packTwo],
      episodeCount: 3,
    });

    assert.equal(packCoverage.valid, false);
    assert.equal(
      packCoverage.conflicts.some(
        (conflict) => conflict.code === 'pack_conflict'
      ),
      true
    );
  });

  it('disables fill remaining when the release list is truncated', () => {
    const episode = createRelease({ id: 'ep-1', episodeNumbers: [1] });
    const coverage = getSeasonCoverage({
      seasonNumber: 1,
      selectedReleases: [episode],
      episodeCount: 4,
      truncated: true,
    });

    assert.equal(coverage.truncated, true);
    assert.equal(coverage.canFillRemaining, false);
    assert.equal(coverage.valid, true);
  });
});

describe('validateTvSelections', () => {
  it('allows gaps without fill remaining and requires at least one selection', () => {
    const episode = createRelease({ id: 'ep-1', episodeNumbers: [1] });
    const validation = validateTvSelections([
      {
        seasonNumber: 1,
        selectedReleases: [episode],
        episodeCount: 4,
      },
      {
        seasonNumber: 2,
        selectedReleases: [],
        episodeCount: 3,
      },
    ]);

    assert.equal(validation.valid, true);
    assert.equal(validation.hasSelection, true);
    assert.equal(validation.totalSelectedReleases, 1);
    assert.deepEqual(validation.seasons[0].missingEpisodeNumbers, [2, 3, 4]);
    assert.equal(validation.canFillRemaining, true);

    const emptyValidation = validateTvSelections([
      { seasonNumber: 1, selectedReleases: [], episodeCount: 4 },
    ]);

    assert.equal(emptyValidation.valid, false);
    assert.equal(emptyValidation.hasSelection, false);
  });

  it('flags truncation across any season and disables fill remaining', () => {
    const episode = createRelease({ id: 'ep-1', episodeNumbers: [1] });
    const validation = validateTvSelections([
      {
        seasonNumber: 1,
        selectedReleases: [episode],
        episodeCount: 2,
        truncated: false,
      },
      {
        seasonNumber: 2,
        selectedReleases: [],
        episodeCount: 2,
        truncated: true,
      },
    ]);

    assert.equal(validation.valid, true);
    assert.equal(validation.truncated, true);
    assert.equal(validation.canFillRemaining, false);
  });

  it('invalidates the selection when any season has conflicts', () => {
    const pack = createRelease({ id: 'pack', fullSeason: true });
    const episode = createRelease({ id: 'ep-1', episodeNumbers: [1] });
    const validation = validateTvSelections([
      {
        seasonNumber: 1,
        selectedReleases: [pack, episode],
        episodeCount: 2,
      },
    ]);

    assert.equal(validation.valid, false);
    assert.equal(validation.hasSelection, true);
    assert.equal(validation.conflicts[0].seasonNumber, 1);
  });
});

describe('season scope and use profile seasons', () => {
  it('limits new-flow seasons to requested seasons', () => {
    const target = createTarget({ requestedSeasons: [2, 1, 4] });
    const scope = getSeasonScope(target, 'new');

    assert.deepEqual(
      scope.map((season) => season.seasonNumber),
      [1, 2, 4]
    );
    assert.equal(scope[0].episodeCount, 10);
    assert.equal(scope[2].episodeCount, 0);
  });

  it('reports active requested seasons for TV targets', () => {
    assert.deepEqual(
      getActiveRequestedSeasonNumbers(
        createTarget({ requestedSeasons: [3, 1, 3, 2] })
      ),
      [1, 2, 3]
    );
    assert.deepEqual(
      getActiveRequestedSeasonNumbers(createTarget({ requestedSeasons: null })),
      []
    );
    assert.deepEqual(
      getActiveRequestedSeasonNumbers(
        createTarget({
          mediaType: MediaType.MOVIE,
          requestedSeasons: [1],
          seasons: null,
        })
      ),
      []
    );
  });

  it('shows all target seasons including specials for existing flow', () => {
    const target = createTarget({ requestedSeasons: [1] });
    const scope = getSeasonScope(target, 'existing');

    assert.deepEqual(
      scope.map((season) => season.seasonNumber),
      [0, 1, 2, 3]
    );

    const movieScope = getSeasonScope(
      createTarget({
        mediaType: MediaType.MOVIE,
        requestedSeasons: null,
        seasons: null,
      }),
      'existing'
    );
    assert.deepEqual(movieScope, []);
  });

  it('returns use-profile season numbers per mode and media type', () => {
    assert.equal(
      getUseProfileSeasonNumbers(
        createTarget({
          mediaType: MediaType.MOVIE,
          requestedSeasons: null,
          seasons: null,
        }),
        'new'
      ),
      null
    );

    const target = createTarget({ requestedSeasons: [2, 1] });
    assert.deepEqual(getUseProfileSeasonNumbers(target, 'new'), [1, 2]);

    const fallbackTarget = createTarget({ requestedSeasons: null });
    assert.deepEqual(
      getUseProfileSeasonNumbers(fallbackTarget, 'new'),
      [0, 1, 2, 3]
    );

    assert.deepEqual(getUseProfileSeasonNumbers(target, 'existing'), [1, 2]);
  });
});

describe('reconcileReleaseSelections', () => {
  it('keeps selected releases present in the refreshed list', () => {
    const kept = createRelease({ id: 'kept' });
    const removed = createRelease({ id: 'removed', title: 'Removed Release' });
    const result = reconcileReleaseSelections(
      [kept, removed],
      [createRelease({ id: 'kept' }), createRelease({ id: 'new' })]
    );

    assert.deepEqual(
      result.selectedReleases.map((release) => release.id),
      ['kept']
    );
    assert.deepEqual(
      result.removedReleases.map((release) => release.id),
      ['removed']
    );
    assert.deepEqual(result.removedReleaseIds, ['removed']);
  });

  it('removes all selections when the refreshed list has no matching ids', () => {
    const first = createRelease({ id: 'first' });
    const second = createRelease({ id: 'second' });
    const result = reconcileReleaseSelections([first, second], []);

    assert.deepEqual(result.selectedReleases, []);
    assert.deepEqual(
      result.removedReleases.map((release) => release.id),
      ['first', 'second']
    );
    assert.deepEqual(result.removedReleaseIds, ['first', 'second']);
  });

  it('returns no changes when there are no selections', () => {
    const result = reconcileReleaseSelections([], [createRelease({ id: 'a' })]);

    assert.deepEqual(result, {
      selectedReleases: [],
      removedReleases: [],
      removedReleaseIds: [],
    });
  });
});

describe('truncation and grab selection helpers', () => {
  it('detects truncated release data for movies and TV', () => {
    assert.equal(
      hasTruncatedReleaseData({ mediaType: 'movie', movieTruncated: true }),
      true
    );
    assert.equal(
      hasTruncatedReleaseData({ mediaType: 'movie', movieTruncated: false }),
      false
    );
    assert.equal(
      hasTruncatedReleaseData({
        mediaType: 'tv',
        seasonTruncated: { 1: false, 2: true },
      }),
      true
    );
    assert.equal(
      hasTruncatedReleaseData({
        mediaType: 'tv',
        seasonTruncated: { 1: false, 2: false },
      }),
      false
    );
  });

  it('builds grab selections for movies and sorted TV seasons', () => {
    assert.deepEqual(
      buildGrabSelections({
        mediaType: 'movie',
        movieReleaseIds: ['movie-release'],
      }),
      [{ releaseId: 'movie-release' }]
    );

    assert.deepEqual(
      buildGrabSelections({
        mediaType: 'tv',
        selectionsBySeason: {
          2: ['s2-pack'],
          1: ['s1-ep2', 's1-ep1'],
        },
      }),
      [
        { releaseId: 's1-ep2', seasonNumber: 1 },
        { releaseId: 's1-ep1', seasonNumber: 1 },
        { releaseId: 's2-pack', seasonNumber: 2 },
      ]
    );
  });
});
