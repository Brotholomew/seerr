import type { InteractiveSearchRelease } from '@server/interfaces/api/interactiveSearchInterfaces';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  defaultReleaseFilterState,
  filterAndSortReleases,
  getEffectiveSortDirection,
  getSortColumn,
} from './interactiveSearchSorting';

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
  ...overrides,
});

const baseFilters = { ...defaultReleaseFilterState };

describe('interactiveSearchSorting', () => {
  it('defaults to approved releases first', () => {
    const releases = [
      createRelease({ id: 'rejected', rejected: true, seeders: 999 }),
      createRelease({ id: 'allowed', seeders: 1 }),
    ];

    const sorted = filterAndSortReleases(releases, baseFilters, 'movie');

    assert.deepEqual(
      sorted.map((release) => release.id),
      ['allowed', 'rejected']
    );
    assert.equal(getSortColumn('approved'), 'status');
    assert.equal(getEffectiveSortDirection(baseFilters), 'asc');
  });

  it('sorts columns in ascending and descending order', () => {
    const releases = [
      createRelease({ id: 'small', size: 1_000, seeders: 5 }),
      createRelease({ id: 'large', size: 9_000, seeders: 50 }),
      createRelease({ id: 'medium', size: 5_000, seeders: 20 }),
    ];

    const bySizeDesc = filterAndSortReleases(
      releases,
      { ...baseFilters, sort: 'size', sortDirection: 'desc' },
      'movie'
    );
    const bySizeAsc = filterAndSortReleases(
      releases,
      { ...baseFilters, sort: 'size', sortDirection: 'asc' },
      'movie'
    );
    const bySeedersAsc = filterAndSortReleases(
      releases,
      { ...baseFilters, sort: 'seeders', sortDirection: 'asc' },
      'movie'
    );

    assert.deepEqual(
      bySizeDesc.map((release) => release.id),
      ['large', 'medium', 'small']
    );
    assert.deepEqual(
      bySizeAsc.map((release) => release.id),
      ['small', 'medium', 'large']
    );
    assert.deepEqual(
      bySeedersAsc.map((release) => release.id),
      ['small', 'medium', 'large']
    );
  });

  it('keeps missing seeders/leechers last in both directions', () => {
    const releases = [
      createRelease({ id: 'missing', seeders: null, leechers: null }),
      createRelease({ id: 'ten', seeders: 10, leechers: 2 }),
      createRelease({ id: 'fifty', seeders: 50, leechers: 5 }),
    ];

    for (const direction of ['asc', 'desc'] as const) {
      const sorted = filterAndSortReleases(
        releases,
        { ...baseFilters, sort: 'seeders', sortDirection: direction },
        'movie'
      );
      assert.equal(sorted[sorted.length - 1].id, 'missing');
    }
  });

  it('maps status header directions to allowed-first and rejected-first modes', () => {
    const releases = [
      createRelease({ id: 'allowed', seeders: 1 }),
      createRelease({ id: 'rejected', rejected: true, seeders: 99 }),
    ];

    const allowedFirst = filterAndSortReleases(
      releases,
      { ...baseFilters, sort: 'approved' },
      'movie'
    );
    const rejectedFirst = filterAndSortReleases(
      releases,
      { ...baseFilters, sort: 'rejected' },
      'movie'
    );

    assert.deepEqual(
      allowedFirst.map((release) => release.id),
      ['allowed', 'rejected']
    );
    assert.deepEqual(
      rejectedFirst.map((release) => release.id),
      ['rejected', 'allowed']
    );
  });
});
