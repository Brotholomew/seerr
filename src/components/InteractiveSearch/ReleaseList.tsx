import type { ReleaseFilterState } from '@app/components/InteractiveSearch/ReleaseFilters';
import ReleaseFilters, {
  defaultReleaseFilterState,
  filterAndSortReleases,
} from '@app/components/InteractiveSearch/ReleaseFilters';
import ReleaseRow from '@app/components/InteractiveSearch/ReleaseRow';
import { getConflictMessage } from '@app/components/InteractiveSearch/helpers';
import messages from '@app/components/InteractiveSearch/messages';
import type { InteractiveSearchGrabErrorMap } from '@app/components/InteractiveSearch/types';
import { getSeasonReleaseConflict } from '@app/utils/interactiveSearchCoverage';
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
        <div className="space-y-3">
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
        </div>
      )}
    </div>
  );
};

export default ReleaseList;
