import ReleaseFilters from '@app/components/InteractiveSearch/ReleaseFilters';
import ReleaseRow from '@app/components/InteractiveSearch/ReleaseRow';
import { getConflictMessage } from '@app/components/InteractiveSearch/helpers';
import messages from '@app/components/InteractiveSearch/messages';
import type { InteractiveSearchGrabErrorMap } from '@app/components/InteractiveSearch/types';
import { getSeasonReleaseConflict } from '@app/utils/interactiveSearchCoverage';
import {
  defaultReleaseFilterState,
  filterAndSortReleases,
  getDefaultSortDirection,
  getEffectiveSortDirection,
  getSortColumn,
  type ReleaseFilterState,
  type ReleaseSortColumn,
  type ReleaseSortDirection,
  type ReleaseSortOption,
} from '@app/utils/interactiveSearchSorting';
import {
  ArrowsUpDownIcon,
  ChevronDownIcon,
  ChevronUpIcon,
} from '@heroicons/react/24/outline';
import type { InteractiveSearchRelease } from '@server/interfaces/api/interactiveSearchInterfaces';
import { useMemo, useState } from 'react';
import { useIntl } from 'react-intl';

interface ReleaseListProps {
  mediaType: 'movie' | 'tv';
  seasonNumber?: number;
  releases: InteractiveSearchRelease[];
  selectedReleases: InteractiveSearchRelease[];
  onToggleRelease: (release: InteractiveSearchRelease) => void;
  errorsByReleaseId?: InteractiveSearchGrabErrorMap;
  idPrefix: string;
}

interface SortableHeaderProps {
  column: ReleaseSortColumn;
  label: string;
  active: boolean;
  direction: ReleaseSortDirection;
  onSort: (column: ReleaseSortColumn) => void;
  className?: string;
}

const SortableHeader = ({
  column,
  label,
  active,
  direction,
  onSort,
  className = '',
}: SortableHeaderProps) => {
  const intl = useIntl();
  const ariaSort = active
    ? direction === 'asc'
      ? 'ascending'
      : 'descending'
    : 'none';

  return (
    <th
      scope="col"
      aria-sort={ariaSort}
      className={`whitespace-nowrap px-2 py-2 align-bottom font-semibold uppercase tracking-wide text-gray-400 ${className}`}
    >
      <button
        type="button"
        onClick={() => onSort(column)}
        title={intl.formatMessage(messages.sortByColumn, { column: label })}
        className="inline-flex items-center gap-1 rounded-sm text-left uppercase tracking-wide text-gray-400 transition hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 focus-visible:ring-offset-gray-900"
      >
        <span>{label}</span>
        {active ? (
          direction === 'asc' ? (
            <ChevronUpIcon className="h-3.5 w-3.5 flex-shrink-0 text-indigo-300" />
          ) : (
            <ChevronDownIcon className="h-3.5 w-3.5 flex-shrink-0 text-indigo-300" />
          )
        ) : (
          <ArrowsUpDownIcon className="h-3.5 w-3.5 flex-shrink-0 text-gray-500" />
        )}
      </button>
    </th>
  );
};

const ReleaseList = ({
  mediaType,
  seasonNumber,
  releases,
  selectedReleases,
  onToggleRelease,
  errorsByReleaseId,
  idPrefix,
}: ReleaseListProps) => {
  const intl = useIntl();
  const [filters, setFilters] = useState<ReleaseFilterState>({
    ...defaultReleaseFilterState,
  });
  const filteredReleases = useMemo(
    () => filterAndSortReleases(releases, filters, mediaType),
    [releases, filters, mediaType]
  );
  const activeSortColumn = getSortColumn(filters.sort);
  const sortDirection = getEffectiveSortDirection(filters);

  const handleSort = (column: ReleaseSortColumn) => {
    const nextDirection: ReleaseSortDirection =
      activeSortColumn === column
        ? sortDirection === 'asc'
          ? 'desc'
          : 'asc'
        : getDefaultSortDirection(column);

    if (column === 'status') {
      setFilters({
        ...filters,
        sort: nextDirection === 'asc' ? 'approved' : 'rejected',
        sortDirection: nextDirection,
      });
      return;
    }

    setFilters({
      ...filters,
      sort: column as ReleaseSortOption,
      sortDirection: nextDirection,
    });
  };

  return (
    <div>
      <ReleaseFilters
        mediaType={mediaType}
        releases={releases}
        filters={filters}
        visibleCount={filteredReleases.length}
        onChange={setFilters}
      />

      {filteredReleases.length === 0 ? (
        <p className="rounded-md border border-gray-700 bg-gray-800/40 p-4 text-center text-sm text-gray-400">
          {intl.formatMessage(messages.noFilteredReleases)}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-gray-700 bg-gray-900/30">
          <table
            className={`w-full border-collapse text-left text-xs ${
              mediaType === 'tv' ? 'min-w-[1080px]' : 'min-w-[980px]'
            }`}
          >
            <thead className="bg-gray-900/80 text-[11px]">
              <tr>
                <th scope="col" className="w-10 px-2 py-2">
                  <span className="sr-only">
                    {intl.formatMessage(messages.columnSelect)}
                  </span>
                </th>
                <SortableHeader
                  column="title"
                  label={intl.formatMessage(messages.sortTitle)}
                  active={activeSortColumn === 'title'}
                  direction={sortDirection}
                  onSort={handleSort}
                />
                <SortableHeader
                  column="status"
                  label={intl.formatMessage(messages.columnStatus)}
                  active={activeSortColumn === 'status'}
                  direction={sortDirection}
                  onSort={handleSort}
                />
                <SortableHeader
                  column="quality"
                  label={intl.formatMessage(messages.filterQuality)}
                  active={activeSortColumn === 'quality'}
                  direction={sortDirection}
                  onSort={handleSort}
                />
                {mediaType === 'tv' && (
                  <SortableHeader
                    column="tvType"
                    label={intl.formatMessage(messages.columnType)}
                    active={activeSortColumn === 'tvType'}
                    direction={sortDirection}
                    onSort={handleSort}
                  />
                )}
                <SortableHeader
                  column="size"
                  label={intl.formatMessage(messages.sizeLabel)}
                  active={activeSortColumn === 'size'}
                  direction={sortDirection}
                  onSort={handleSort}
                />
                <SortableHeader
                  column="age"
                  label={intl.formatMessage(messages.ageLabel)}
                  active={activeSortColumn === 'age'}
                  direction={sortDirection}
                  onSort={handleSort}
                />
                <SortableHeader
                  column="languages"
                  label={intl.formatMessage(messages.languagesLabel)}
                  active={activeSortColumn === 'languages'}
                  direction={sortDirection}
                  onSort={handleSort}
                />
                <SortableHeader
                  column="customFormatScore"
                  label={intl.formatMessage(messages.columnCfScore)}
                  active={activeSortColumn === 'customFormatScore'}
                  direction={sortDirection}
                  onSort={handleSort}
                />
                <SortableHeader
                  column="seeders"
                  label={intl.formatMessage(messages.seedersLabel)}
                  active={activeSortColumn === 'seeders'}
                  direction={sortDirection}
                  onSort={handleSort}
                />
                <SortableHeader
                  column="leechers"
                  label={intl.formatMessage(messages.leechersLabel)}
                  active={activeSortColumn === 'leechers'}
                  direction={sortDirection}
                  onSort={handleSort}
                />
                <SortableHeader
                  column="indexer"
                  label={intl.formatMessage(messages.indexerLabel)}
                  active={activeSortColumn === 'indexer'}
                  direction={sortDirection}
                  onSort={handleSort}
                />
                <SortableHeader
                  column="releaseGroup"
                  label={intl.formatMessage(messages.releaseGroupLabel)}
                  active={activeSortColumn === 'releaseGroup'}
                  direction={sortDirection}
                  onSort={handleSort}
                />
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-700/60">
              {filteredReleases.map((release, index) => {
                const selected = selectedReleases.some(
                  (selectedRelease) => selectedRelease.id === release.id
                );
                const conflict =
                  mediaType === 'tv' && !selected && seasonNumber !== undefined
                    ? getSeasonReleaseConflict({
                        seasonNumber,
                        release,
                        selectedReleases,
                      })
                    : null;
                const disabled = !selected && Boolean(conflict);
                const inputId = `${idPrefix}-release-${index}`;

                return (
                  <ReleaseRow
                    key={release.id}
                    release={release}
                    mediaType={mediaType}
                    selected={selected}
                    onSelect={() => onToggleRelease(release)}
                    disabled={disabled}
                    disabledReason={
                      conflict ? getConflictMessage(intl, conflict) : undefined
                    }
                    error={errorsByReleaseId?.[release.id]}
                    inputId={inputId}
                    inputName={
                      mediaType === 'movie'
                        ? `${idPrefix}-movie-selection`
                        : undefined
                    }
                    selectionLabel={intl.formatMessage(
                      messages.selectReleaseLabel,
                      {
                        title: release.title,
                      }
                    )}
                  />
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

export default ReleaseList;
