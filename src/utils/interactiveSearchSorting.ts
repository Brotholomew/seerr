import type { InteractiveSearchRelease } from '@server/interfaces/api/interactiveSearchInterfaces';
import { getReleaseKind } from './interactiveSearchCoverage';

export type ReleaseStatusFilter = 'all' | 'allowed' | 'rejected';
export type ReleaseTvTypeFilter = 'all' | 'pack' | 'single' | 'multi';
export type ReleaseSortDirection = 'asc' | 'desc';
export type ReleaseSortColumn =
  | 'title'
  | 'status'
  | 'quality'
  | 'tvType'
  | 'size'
  | 'age'
  | 'languages'
  | 'customFormatScore'
  | 'seeders'
  | 'leechers'
  | 'indexer'
  | 'releaseGroup';
export type ReleaseSortOption =
  | 'approved'
  | 'rejected'
  | 'seeders'
  | 'size'
  | 'age'
  | 'quality'
  | 'customFormatScore'
  | 'title'
  | 'languages'
  | 'leechers'
  | 'indexer'
  | 'releaseGroup'
  | 'tvType';

export interface ReleaseFilterState {
  status: ReleaseStatusFilter;
  quality: string;
  language: string;
  tvType: ReleaseTvTypeFilter;
  search: string;
  sort: ReleaseSortOption;
  sortDirection?: ReleaseSortDirection;
}

export const defaultReleaseFilterState: ReleaseFilterState = {
  status: 'all',
  quality: 'all',
  language: 'all',
  tvType: 'all',
  search: '',
  sort: 'approved',
};

export const getSortColumn = (sort: ReleaseSortOption): ReleaseSortColumn =>
  sort === 'approved' || sort === 'rejected' ? 'status' : sort;

export const getDefaultSortDirection = (
  column: ReleaseSortColumn
): ReleaseSortDirection =>
  column === 'title' ||
  column === 'age' ||
  column === 'languages' ||
  column === 'indexer' ||
  column === 'releaseGroup' ||
  column === 'tvType' ||
  column === 'status'
    ? 'asc'
    : 'desc';

export const getEffectiveSortDirection = (
  filters: Pick<ReleaseFilterState, 'sort' | 'sortDirection'>
): ReleaseSortDirection => {
  if (filters.sort === 'approved') {
    return 'asc';
  }

  if (filters.sort === 'rejected') {
    return 'desc';
  }

  return (
    filters.sortDirection ??
    getDefaultSortDirection(getSortColumn(filters.sort))
  );
};

const compareText = (left: string, right: string): number =>
  left.localeCompare(right);

const compareSeeders = (release: InteractiveSearchRelease): number =>
  release.seeders ?? -1;

const compareTvKind = (release: InteractiveSearchRelease): number => {
  const kind = getReleaseKind(release);

  if (kind === 'pack') {
    return 0;
  }

  if (kind === 'multi') {
    return 1;
  }

  return 2;
};

const languageText = (release: InteractiveSearchRelease): string =>
  release.languages
    .map((language) => language.name)
    .sort(compareText)
    .join(', ');

const compareNullableNumber = (
  left: number | null | undefined,
  right: number | null | undefined,
  direction: ReleaseSortDirection
): number => {
  if (left == null && right == null) {
    return 0;
  }

  if (left == null) {
    return 1;
  }

  if (right == null) {
    return -1;
  }

  return (left - right) * (direction === 'asc' ? 1 : -1);
};

const compareByColumn = (
  left: InteractiveSearchRelease,
  right: InteractiveSearchRelease,
  column: ReleaseSortColumn,
  direction: ReleaseSortDirection
): number => {
  const sign = direction === 'asc' ? 1 : -1;

  switch (column) {
    case 'title':
      return compareText(left.title, right.title) * sign;
    case 'quality':
      return (
        (left.quality.resolution - right.quality.resolution) * sign ||
        compareText(left.quality.name, right.quality.name) * sign
      );
    case 'tvType':
      return (compareTvKind(left) - compareTvKind(right)) * sign;
    case 'size':
      return (left.size - right.size) * sign;
    case 'age':
      return (left.ageHours - right.ageHours) * sign;
    case 'languages':
      return compareText(languageText(left), languageText(right)) * sign;
    case 'customFormatScore':
      return (left.customFormatScore - right.customFormatScore) * sign;
    case 'seeders':
      return compareNullableNumber(left.seeders, right.seeders, direction);
    case 'leechers':
      return compareNullableNumber(left.leechers, right.leechers, direction);
    case 'indexer':
      return compareText(left.indexer, right.indexer) * sign;
    case 'releaseGroup':
      return (
        compareText(left.releaseGroup ?? '', right.releaseGroup ?? '') * sign
      );
    case 'status':
      return 0;
  }
};

export const filterAndSortReleases = (
  releases: InteractiveSearchRelease[],
  filters: ReleaseFilterState,
  mediaType: 'movie' | 'tv'
): InteractiveSearchRelease[] => {
  const searchTerm = filters.search.trim().toLowerCase();

  const filtered = releases.filter((release) => {
    if (filters.status === 'allowed' && release.rejected) {
      return false;
    }

    if (filters.status === 'rejected' && !release.rejected) {
      return false;
    }

    if (filters.quality !== 'all' && release.quality.name !== filters.quality) {
      return false;
    }

    if (
      filters.language !== 'all' &&
      !release.languages.some((language) => language.name === filters.language)
    ) {
      return false;
    }

    if (mediaType === 'tv' && filters.tvType !== 'all') {
      if (getReleaseKind(release) !== filters.tvType) {
        return false;
      }
    }

    if (searchTerm.length > 0) {
      const haystack = [
        release.title,
        release.indexer,
        release.releaseGroup,
        release.quality.name,
      ]
        .join(' ')
        .toLowerCase();

      if (!haystack.includes(searchTerm)) {
        return false;
      }
    }

    return true;
  });

  const direction = getEffectiveSortDirection(filters);

  return [...filtered].sort((left, right) => {
    if (filters.sort === 'approved' || filters.sort === 'rejected') {
      if (left.rejected !== right.rejected) {
        if (filters.sort === 'approved') {
          return left.rejected ? 1 : -1;
        }

        return left.rejected ? -1 : 1;
      }

      return (
        compareSeeders(right) - compareSeeders(left) ||
        right.customFormatScore - left.customFormatScore ||
        right.quality.resolution - left.quality.resolution ||
        compareText(left.title, right.title)
      );
    }

    const column = getSortColumn(filters.sort);

    return (
      compareByColumn(left, right, column, direction) ||
      compareText(left.title, right.title) ||
      compareText(left.id, right.id)
    );
  });
};
