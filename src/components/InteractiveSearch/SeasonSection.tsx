import Alert from '@app/components/Common/Alert';
import Badge from '@app/components/Common/Badge';
import Button from '@app/components/Common/Button';
import { SmallLoadingSpinner } from '@app/components/Common/LoadingSpinner';
import ReleaseList from '@app/components/InteractiveSearch/ReleaseList';
import {
  formatEpisodeRanges,
  getErrorMessage,
  getSeasonDisplayName,
} from '@app/components/InteractiveSearch/helpers';
import messages from '@app/components/InteractiveSearch/messages';
import type {
  InteractiveSearchGrabErrorMap,
  SeasonRequestState,
} from '@app/components/InteractiveSearch/types';
import type { SeasonCoverageResult } from '@app/utils/interactiveSearchCoverage';
import {
  ArrowPathIcon,
  ChevronDownIcon,
  ChevronRightIcon,
} from '@heroicons/react/24/outline';
import type {
  InteractiveSearchRelease,
  InteractiveSearchSeasonTarget,
} from '@server/interfaces/api/interactiveSearchInterfaces';
import { useIntl } from 'react-intl';

interface SeasonSectionProps {
  season: InteractiveSearchSeasonTarget;
  searchState: SeasonRequestState;
  expanded: boolean;
  onToggleExpand: () => void;
  onRetrySearch: (refresh: boolean) => void;
  selectedReleases: InteractiveSearchRelease[];
  onToggleRelease: (release: InteractiveSearchRelease) => void;
  coverage: SeasonCoverageResult;
  errorsByReleaseId: InteractiveSearchGrabErrorMap;
  fillRemaining: boolean;
  isRequested?: boolean;
  idPrefix: string;
}

const SeasonSection = ({
  season,
  searchState,
  expanded,
  onToggleExpand,
  onRetrySearch,
  selectedReleases,
  onToggleRelease,
  coverage,
  errorsByReleaseId,
  fillRemaining,
  isRequested = false,
  idPrefix,
}: SeasonSectionProps) => {
  const intl = useIntl();
  const headerId = `${idPrefix}-header`;
  const panelId = `${idPrefix}-panel`;
  const seasonName = getSeasonDisplayName(intl, season.seasonNumber);
  const isLoading =
    searchState.status === 'idle' || searchState.status === 'loading';
  const isTruncated = Boolean(searchState.data?.truncated);
  const errorMessage =
    searchState.status === 'error' && searchState.error
      ? getErrorMessage(intl, searchState.error)
      : null;

  return (
    <div
      className={`overflow-hidden rounded-lg border ${
        isRequested
          ? 'border-indigo-500/70 bg-indigo-500/10'
          : 'border-gray-700 bg-gray-800/40'
      }`}
    >
      <button
        type="button"
        id={headerId}
        aria-expanded={expanded}
        aria-controls={panelId}
        onClick={onToggleExpand}
        className="flex w-full items-center justify-between gap-3 px-3 py-3 text-left transition hover:bg-gray-700/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-500 sm:px-4"
      >
        <span className="flex min-w-0 flex-wrap items-center gap-2">
          {expanded ? (
            <ChevronDownIcon className="h-5 w-5 flex-shrink-0 text-gray-400" />
          ) : (
            <ChevronRightIcon className="h-5 w-5 flex-shrink-0 text-gray-400" />
          )}
          <span className="font-semibold text-white">{seasonName}</span>
          <span className="text-xs text-gray-400">
            {intl.formatMessage(messages.seasonEpisodeCount, {
              episodeCount: season.episodeCount,
            })}
          </span>
          {isRequested && (
            <Badge badgeType="default">
              {intl.formatMessage(messages.requestedSeasonBadge)}
            </Badge>
          )}
          {season.hasFile && (
            <Badge badgeType="warning">
              {intl.formatMessage(messages.existingFilesBadge)}
            </Badge>
          )}
          {isTruncated && (
            <Badge badgeType="danger">
              {intl.formatMessage(messages.truncatedBadge)}
            </Badge>
          )}
        </span>
        <span className="flex flex-shrink-0 flex-wrap items-center justify-end gap-2 text-xs text-gray-300">
          {selectedReleases.length > 0 && (
            <span>
              {intl.formatMessage(messages.seasonSelectionSummary, {
                selectedCount: selectedReleases.length,
              })}
            </span>
          )}
          {selectedReleases.length > 0 &&
            coverage.missingEpisodeNumbers.length > 0 && (
              <span className="text-yellow-300">
                {intl.formatMessage(messages.seasonMissingSummary, {
                  missingCount: coverage.missingEpisodeNumbers.length,
                })}
              </span>
            )}
        </span>
      </button>

      {expanded && (
        <div
          id={panelId}
          role="region"
          aria-labelledby={headerId}
          className="border-t border-gray-700 px-3 pb-4 pt-3 sm:px-4"
        >
          {season.hasFile && (
            <Alert
              title={intl.formatMessage(messages.existingFileSeasonTitle)}
              type="warning"
            >
              {intl.formatMessage(messages.existingFileSeasonDescription)}
            </Alert>
          )}

          {isTruncated && (
            <Alert
              title={intl.formatMessage(messages.truncatedTitle)}
              type="warning"
            >
              {intl.formatMessage(messages.truncatedSeasonWarning)}
            </Alert>
          )}

          {isLoading && (
            <div
              role="status"
              aria-live="polite"
              className="flex flex-col items-center justify-center gap-2 py-8 text-center"
            >
              <div className="h-12 w-12">
                <SmallLoadingSpinner />
              </div>
              <p className="text-sm text-gray-300">
                {intl.formatMessage(messages.searchingReleases)}
              </p>
            </div>
          )}

          {searchState.status === 'error' && (
            <div role="alert">
              <Alert
                title={intl.formatMessage(messages.searchFailedTitle)}
                type="error"
              >
                <p>{errorMessage}</p>
                {searchState.error?.code && (
                  <p className="mt-1 font-mono text-xs text-red-200">
                    {intl.formatMessage(messages.errorCode, {
                      code: searchState.error.code,
                    })}
                  </p>
                )}
                <div className="mt-3">
                  <Button
                    type="button"
                    buttonType="default"
                    buttonSize="sm"
                    onClick={() => onRetrySearch(true)}
                  >
                    <ArrowPathIcon className="mr-1.5 h-4 w-4" />
                    {intl.formatMessage(messages.retrySearch)}
                  </Button>
                </div>
              </Alert>
            </div>
          )}

          {searchState.status === 'success' && searchState.data && (
            <>
              {searchState.data.releases.length === 0 ? (
                <div className="flex flex-col items-center gap-3 rounded-md border border-gray-700 bg-gray-900/40 p-6 text-center">
                  <p className="text-sm text-gray-300">
                    {intl.formatMessage(messages.seasonNoReleases)}
                  </p>
                  <Button
                    type="button"
                    buttonType="ghost"
                    buttonSize="sm"
                    onClick={() => onRetrySearch(true)}
                  >
                    <ArrowPathIcon className="mr-1.5 h-4 w-4" />
                    {intl.formatMessage(messages.refreshReleases)}
                  </Button>
                </div>
              ) : (
                <>
                  <div className="mb-3">
                    {selectedReleases.length === 0 ? (
                      <p className="text-xs text-gray-400">
                        {intl.formatMessage(messages.noEpisodesSelected)}
                      </p>
                    ) : coverage.episodeNumbers.length === 0 ? (
                      <p className="text-xs text-gray-400">
                        {intl.formatMessage(messages.episodeDetailsUnavailable)}
                      </p>
                    ) : (
                      <div className="rounded-md border border-gray-700 bg-gray-900/50 p-3 text-sm">
                        <div className="grid gap-1 sm:grid-cols-2">
                          <p>
                            <span className="font-medium text-gray-200">
                              {intl.formatMessage(messages.coveredEpisodes)}:
                            </span>{' '}
                            <span className="text-gray-300">
                              {formatEpisodeRanges(
                                intl,
                                coverage.coveredEpisodeNumbers
                              ) || intl.formatMessage(messages.none)}
                            </span>
                          </p>
                          <p>
                            <span className="font-medium text-gray-200">
                              {intl.formatMessage(messages.missingEpisodes)}:
                            </span>{' '}
                            <span
                              className={
                                coverage.missingEpisodeNumbers.length > 0
                                  ? 'text-yellow-300'
                                  : 'text-green-300'
                              }
                            >
                              {coverage.missingEpisodeNumbers.length > 0
                                ? formatEpisodeRanges(
                                    intl,
                                    coverage.missingEpisodeNumbers
                                  )
                                : intl.formatMessage(
                                    messages.allEpisodesCovered
                                  )}
                            </span>
                          </p>
                        </div>
                        {coverage.missingEpisodeNumbers.length > 0 && (
                          <p className="mt-2 text-xs text-gray-400">
                            {intl.formatMessage(
                              fillRemaining
                                ? messages.fillRemainingOnDescription
                                : messages.fillRemainingOffDescription
                            )}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="mb-3 flex items-center justify-end">
                    <Button
                      type="button"
                      buttonType="ghost"
                      buttonSize="sm"
                      onClick={() => onRetrySearch(true)}
                    >
                      <ArrowPathIcon className="mr-1.5 h-4 w-4" />
                      {intl.formatMessage(messages.refreshReleases)}
                    </Button>
                  </div>
                  <ReleaseList
                    mediaType="tv"
                    seasonNumber={season.seasonNumber}
                    releases={searchState.data.releases}
                    selectedReleases={selectedReleases}
                    onToggleRelease={onToggleRelease}
                    errorsByReleaseId={errorsByReleaseId}
                    idPrefix={`${idPrefix}-season-${season.seasonNumber}`}
                  />
                </>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
};

export default SeasonSection;
