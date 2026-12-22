import Button from '@app/components/Common/Button';
import { getReleaseKind } from '@app/components/InteractiveSearch/helpers';
import messages from '@app/components/InteractiveSearch/messages';
import type { InteractiveSearchRelease } from '@server/interfaces/api/interactiveSearchInterfaces';
import { useId, useMemo } from 'react';
import { useIntl } from 'react-intl';

export type ReleaseStatusFilter = 'all' | 'allowed' | 'rejected';
export type ReleaseTvTypeFilter = 'all' | 'pack' | 'single' | 'multi';
export type ReleaseSortOption =
  | 'approved'
  | 'rejected'
  | 'seeders'
  | 'size'
  | 'age'
  | 'quality'
  | 'customFormatScore'
  | 'title';

export interface ReleaseFilterState {
  status: ReleaseStatusFilter;
  quality: string;
  language: string;
  tvType: ReleaseTvTypeFilter;
  search: string;
  sort: ReleaseSortOption;
}

export const defaultReleaseFilterState: ReleaseFilterState = {
  status: 'all',
  quality: 'all',
  language: 'all',
  tvType: 'all',
  search: '',
  sort: 'approved',
};

const compareText = (left: string, right: string): number =>
  left.localeCompare(right);

const compareSeeders = (release: InteractiveSearchRelease): number =>
  release.seeders ?? -1;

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

  return [...filtered].sort((left, right) => {
    switch (filters.sort) {
      case 'seeders':
        return (
          compareSeeders(right) - compareSeeders(left) ||
          compareText(left.title, right.title)
        );
      case 'size':
        return right.size - left.size || compareText(left.title, right.title);
      case 'age':
        return (
          left.ageHours - right.ageHours || compareText(left.title, right.title)
        );
      case 'quality':
        return (
          right.quality.resolution - left.quality.resolution ||
          compareText(left.quality.name, right.quality.name) ||
          compareText(left.title, right.title)
        );
      case 'customFormatScore':
        return (
          right.customFormatScore - left.customFormatScore ||
          compareText(left.title, right.title)
        );
      case 'title':
        return compareText(left.title, right.title);
      case 'rejected':
        if (left.rejected !== right.rejected) {
          return left.rejected ? -1 : 1;
        }

        return (
          compareSeeders(right) - compareSeeders(left) ||
          right.customFormatScore - left.customFormatScore ||
          right.quality.resolution - left.quality.resolution ||
          compareText(left.title, right.title)
        );
      case 'approved':
      default:
        if (left.rejected !== right.rejected) {
          return left.rejected ? 1 : -1;
        }

        return (
          compareSeeders(right) - compareSeeders(left) ||
          right.customFormatScore - left.customFormatScore ||
          right.quality.resolution - left.quality.resolution ||
          compareText(left.title, right.title)
        );
    }
  });
};

interface ReleaseFiltersProps {
  mediaType: 'movie' | 'tv';
  releases: InteractiveSearchRelease[];
  filters: ReleaseFilterState;
  visibleCount: number;
  onChange: (filters: ReleaseFilterState) => void;
}

const controlClass =
  'mt-1 block w-full rounded-md border border-gray-700 bg-gray-900/70 px-3 py-2 text-sm text-white shadow-sm transition focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:cursor-not-allowed disabled:opacity-50';

const ReleaseFilters = ({
  mediaType,
  releases,
  filters,
  visibleCount,
  onChange,
}: ReleaseFiltersProps) => {
  const intl = useIntl();
  const baseId = useId();
  const allowedCount = useMemo(
    () => releases.filter((release) => !release.rejected).length,
    [releases]
  );
  const rejectedCount = releases.length - allowedCount;

  const qualityOptions = useMemo(
    () =>
      Array.from(new Set(releases.map((release) => release.quality.name))).sort(
        compareText
      ),
    [releases]
  );
  const languageOptions = useMemo(
    () =>
      Array.from(
        new Set(
          releases.flatMap((release) =>
            release.languages.map((language) => language.name)
          )
        )
      ).sort(compareText),
    [releases]
  );

  const statusButtonClass = (active: boolean): string =>
    `inline-flex items-center gap-1 rounded-md border px-3 py-2 text-xs font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
      active
        ? 'border-indigo-500 bg-indigo-600/80 text-white'
        : 'border-gray-700 bg-gray-900/50 text-gray-300 hover:border-gray-600 hover:text-white'
    }`;

  return (
    <div className="mb-4 space-y-3 rounded-lg border border-gray-700 bg-gray-800/60 p-3">
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <div>
          <label
            htmlFor={`${baseId}-search`}
            className="block text-xs font-medium text-gray-300"
          >
            {intl.formatMessage(messages.filterSearch)}
          </label>
          <input
            id={`${baseId}-search`}
            type="search"
            value={filters.search}
            onChange={(event) =>
              onChange({ ...filters, search: event.target.value })
            }
            placeholder={intl.formatMessage(messages.filterSearchPlaceholder)}
            className={controlClass}
          />
        </div>
        <div>
          <span className="block text-xs font-medium text-gray-300">
            {intl.formatMessage(messages.statusFilterLabel)}
          </span>
          <div
            className="mt-1 flex flex-wrap gap-2"
            role="group"
            aria-label={intl.formatMessage(messages.statusFilterLabel)}
          >
            <button
              type="button"
              aria-pressed={filters.status === 'all'}
              onClick={() => onChange({ ...filters, status: 'all' })}
              className={statusButtonClass(filters.status === 'all')}
            >
              {intl.formatMessage(messages.statusAll)}
              <span className="text-[11px] opacity-80">{releases.length}</span>
            </button>
            <button
              type="button"
              aria-pressed={filters.status === 'allowed'}
              onClick={() => onChange({ ...filters, status: 'allowed' })}
              className={statusButtonClass(filters.status === 'allowed')}
            >
              {intl.formatMessage(messages.statusAllowed)}
              <span className="text-[11px] opacity-80">{allowedCount}</span>
            </button>
            <button
              type="button"
              aria-pressed={filters.status === 'rejected'}
              onClick={() => onChange({ ...filters, status: 'rejected' })}
              className={statusButtonClass(filters.status === 'rejected')}
            >
              {intl.formatMessage(messages.statusRejected)}
              <span className="text-[11px] opacity-80">{rejectedCount}</span>
            </button>
          </div>
        </div>
      </div>

      <div
        className={`grid grid-cols-1 gap-3 sm:grid-cols-2 ${
          mediaType === 'tv' ? 'lg:grid-cols-4' : 'lg:grid-cols-3'
        }`}
      >
        <div>
          <label
            htmlFor={`${baseId}-quality`}
            className="block text-xs font-medium text-gray-300"
          >
            {intl.formatMessage(messages.filterQuality)}
          </label>
          <select
            id={`${baseId}-quality`}
            value={filters.quality}
            onChange={(event) =>
              onChange({ ...filters, quality: event.target.value })
            }
            className={controlClass}
          >
            <option value="all">
              {intl.formatMessage(messages.allQualities)}
            </option>
            {qualityOptions.map((quality) => (
              <option key={quality} value={quality}>
                {quality}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label
            htmlFor={`${baseId}-language`}
            className="block text-xs font-medium text-gray-300"
          >
            {intl.formatMessage(messages.filterLanguage)}
          </label>
          <select
            id={`${baseId}-language`}
            value={filters.language}
            onChange={(event) =>
              onChange({ ...filters, language: event.target.value })
            }
            className={controlClass}
          >
            <option value="all">
              {intl.formatMessage(messages.allLanguages)}
            </option>
            {languageOptions.map((language) => (
              <option key={language} value={language}>
                {language}
              </option>
            ))}
          </select>
        </div>
        {mediaType === 'tv' && (
          <div>
            <label
              htmlFor={`${baseId}-type`}
              className="block text-xs font-medium text-gray-300"
            >
              {intl.formatMessage(messages.filterReleaseType)}
            </label>
            <select
              id={`${baseId}-type`}
              value={filters.tvType}
              onChange={(event) =>
                onChange({
                  ...filters,
                  tvType: event.target.value as ReleaseTvTypeFilter,
                })
              }
              className={controlClass}
            >
              <option value="all">
                {intl.formatMessage(messages.allReleaseTypes)}
              </option>
              <option value="pack">
                {intl.formatMessage(messages.typeSeasonPacks)}
              </option>
              <option value="single">
                {intl.formatMessage(messages.typeSingleEpisodes)}
              </option>
              <option value="multi">
                {intl.formatMessage(messages.typeMultiEpisodes)}
              </option>
            </select>
          </div>
        )}
        <div>
          <label
            htmlFor={`${baseId}-sort`}
            className="block text-xs font-medium text-gray-300"
          >
            {intl.formatMessage(messages.filterSort)}
          </label>
          <select
            id={`${baseId}-sort`}
            value={filters.sort}
            onChange={(event) =>
              onChange({
                ...filters,
                sort: event.target.value as ReleaseSortOption,
              })
            }
            className={controlClass}
          >
            <option value="approved">
              {intl.formatMessage(messages.sortAllowedFirst)}
            </option>
            <option value="rejected">
              {intl.formatMessage(messages.sortRejectedFirst)}
            </option>
            <option value="seeders">
              {intl.formatMessage(messages.sortSeeders)}
            </option>
            <option value="size">
              {intl.formatMessage(messages.sortSize)}
            </option>
            <option value="age">{intl.formatMessage(messages.sortAge)}</option>
            <option value="quality">
              {intl.formatMessage(messages.sortQuality)}
            </option>
            <option value="customFormatScore">
              {intl.formatMessage(messages.sortCustomFormatScore)}
            </option>
            <option value="title">
              {intl.formatMessage(messages.sortTitle)}
            </option>
          </select>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p role="status" aria-live="polite" className="text-xs text-gray-400">
          {intl.formatMessage(messages.showingReleases, {
            visibleCount,
            totalCount: releases.length,
          })}
        </p>
        <Button
          type="button"
          buttonType="ghost"
          buttonSize="sm"
          onClick={() => onChange({ ...defaultReleaseFilterState })}
        >
          {intl.formatMessage(messages.resetFilters)}
        </Button>
      </div>
    </div>
  );
};

export default ReleaseFilters;
