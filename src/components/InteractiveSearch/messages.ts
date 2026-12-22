import defineMessages from '@app/utils/defineMessages';

const messages = defineMessages('components.InteractiveSearch', {
  modalTitle: 'Interactive Search',
  interactiveSearchButton: 'Interactive Search',
  interactiveSearchButton4k: 'Interactive Search (4K)',
  close: 'Close',
  back: 'Back',
  cancel: 'Cancel',
  confirm: 'Confirm',
  retry: 'Retry',
  apply: 'Apply',
  applying: 'Applying…',
  useProfileSettings: 'Use Profile Settings',
  usingProfileSettings: 'Applying Profile Settings…',
  refreshReleases: 'Search Again',
  refreshingReleases: 'Searching…',
  retryRollback: 'Retry Rollback',
  retryingRollback: 'Retrying Rollback…',
  opening: 'Opening…',
  opening4k: 'Opening 4K…',
  fourK: '4K',
  newFlowNotice:
    'This title was added to {serverName} unmonitored and will not search automatically.',
  newFlowExistingTitleNotice:
    'This title already existed in {serverName}. Its existing monitoring, profile, and root folder settings were preserved, and this flow did not add or modify the title. The request and title will be kept when you close.',
  searchingReleases: 'Searching releases — indexers may take a minute',
  searchFailedTitle: 'Could Not Load Releases',
  genericError: 'Something went wrong. Please try again.',
  errorCode: 'Code: {code}',
  retrySearch: 'Retry Search',
  movieReleasesHeading: 'Available Releases',
  movieNoReleases: 'No releases found for this movie.',
  moviePickHint: 'Select one release to apply.',
  seasonLabel: 'Season {seasonNumber}',
  specialsLabel: 'Specials',
  seasonEpisodeCount:
    '{episodeCount, plural, one {# episode} other {# episodes}}',
  seasonNoReleases: 'No releases found for this season.',
  seasonSelectionSummary:
    '{selectedCount, plural, one {# release selected} other {# releases selected}}',
  requestedSeasonBadge: 'Requested',
  staleSelectionTitle: 'Selections Updated After Refresh',
  staleSelectionRemovedMovie:
    '{title} was unselected because it is no longer in the refreshed release list.',
  staleSelectionRemovedSeason:
    '{season}: {title} was unselected because it is no longer in the refreshed release list.',
  staleSelectionRemovedToast:
    'Removed stale selections that are no longer available: {details}',
  seasonMissingSummary:
    '{missingCount, plural, one {# episode missing} other {# episodes missing}}',
  noSeasons: 'No seasons are available for this search.',
  selectionSummaryTitle: 'Selection Summary',
  selectionSummaryEmpty: 'No releases selected yet.',
  coveredEpisodes: 'Covered Episodes',
  missingEpisodes: 'Missing Episodes',
  allEpisodesCovered: 'All known episodes covered.',
  noEpisodesSelected: 'Select a season pack or individual episodes.',
  episodeDetailsUnavailable: 'Episode details are unavailable for this season.',
  none: 'None',
  fillRemainingLabel: 'Fill remaining episodes with profile settings',
  fillRemainingOnDescription:
    'Unselected episodes will be monitored and searched using your profile settings.',
  fillRemainingOffDescription: 'Unselected episodes are left untouched.',
  fillRemainingDisabledTruncated:
    'Fill Remaining is unavailable because a loaded release list is truncated.',
  existingFileMovieTitle: 'Existing File in Radarr',
  existingFileMovieDescription:
    'This movie already has a file in Radarr. Radarr may accept the grab, but import may refuse a lower-quality or non-upgrade release.',
  existingFileSeasonTitle: 'Existing Files in Sonarr',
  existingFileSeasonDescription:
    'This season already has episode files in Sonarr. Sonarr may accept the grab, but import may refuse a lower-quality or non-upgrade release.',
  existingFileSeriesDescription:
    'One or more seasons already have episode files in Sonarr. Sonarr may accept a grab, but import may refuse a lower-quality or non-upgrade release.',
  existingFilesBadge: 'Existing Files',
  truncatedTitle: 'Release List Truncated',
  truncatedDescription:
    'Too many releases were returned, so coverage is incomplete. Results may be missing from this list.',
  truncatedSeasonWarning: 'Release list truncated — coverage is incomplete.',
  truncatedBadge: 'Truncated',
  truncatedConfirmLabel:
    'I understand coverage is incomplete and want to continue.',
  statusFilterLabel: 'Release Status',
  statusAll: 'All',
  statusAllowed: 'Allowed',
  statusRejected: 'Rejected',
  filterQuality: 'Quality',
  allQualities: 'All Qualities',
  filterLanguage: 'Language',
  allLanguages: 'All Languages',
  filterReleaseType: 'Release Type',
  allReleaseTypes: 'All Types',
  typeSeasonPacks: 'Season Packs',
  typeSingleEpisodes: 'Single Episodes',
  typeMultiEpisodes: 'Multi-Episode',
  filterSearch: 'Search Releases',
  filterSearchPlaceholder: 'Filter by title, indexer, or group…',
  filterSort: 'Sort By',
  columnSelect: 'Select',
  columnStatus: 'Status',
  columnType: 'Type',
  columnCfScore: 'CF Score',
  sortByColumn: 'Sort by {column}',
  sortAllowedFirst: 'Allowed First',
  sortRejectedFirst: 'Rejected First',
  sortSeeders: 'Seeders',
  sortSize: 'Size',
  sortAge: 'Newest First',
  sortQuality: 'Quality',
  sortCustomFormatScore: 'Custom Format Score',
  sortTitle: 'Title',
  resetFilters: 'Reset Filters',
  showingReleases: 'Showing {visibleCount} of {totalCount} releases',
  noFilteredReleases: 'No releases match your filters.',
  rejected: 'Rejected',
  allowed: 'Allowed',
  sizeLabel: 'Size',
  languagesLabel: 'Languages',
  unknownLanguages: 'Unknown',
  customFormatScoreLabel: 'Custom Format Score',
  indexerLabel: 'Indexer',
  seedersLabel: 'Seeders',
  leechersLabel: 'Leechers',
  ageLabel: 'Age',
  releaseGroupLabel: 'Release Group',
  unknownReleaseGroup: 'Unknown',
  protocolLabel: 'Protocol',
  protocolTorrent: 'Torrent',
  protocolUsenet: 'Usenet',
  rejectionReasons: 'Rejection Reasons',
  releaseTypePack: 'Season Pack',
  releaseTypePartialPack: 'Partial Season Pack',
  releaseTypeSingle: 'Single Episode',
  releaseTypeMulti: 'Multi-Episode',
  releaseTypeWithEpisodes: '{kind} ({episodes})',
  episodeNumberShort: 'E{n}',
  episodeRange: '{start}–{end}',
  unknownValue: '—',
  selectReleaseLabel: 'Select {title}',
  releaseExpiredHint:
    'The release cache expired. Search again, then apply your selections again.',
  retryableHint: 'You can retry this selection.',
  grabFailedTitle: 'Some Selections Failed',
  grabPartialTitle: 'Grab Completed with Issues',
  grabRequestFailedTitle: 'Could Not Grab Releases',
  grabFailedDescription:
    'Review the errors below. Failed selections remain selected so you can retry.',
  grabPartialDescription:
    'Review the issues below. Successful grabs were kept; failed selections remain selected so you can retry.',
  freezeErrorsTitle: 'Monitoring Update Errors',
  fillErrorsTitle: 'Gap Fill Errors',
  fillSeasonSummary:
    'Season {seasonNumber}: {missingCount, plural, one {# missing episode} other {# missing episodes}}',
  fillSearchTriggered: 'Search triggered',
  fillSearchNotTriggered: 'Search not triggered',
  resultReleaseGrabError: '{title}: {message}',
  useProfileConfirmTitle: 'Use Profile Settings?',
  useProfileConfirmMovieDescription:
    'Radarr will monitor this movie and start a normal automatic search. Manual selections will not be grabbed.',
  useProfileConfirmTvSeasonsDescription:
    'Sonarr will monitor {seasons} and start normal automatic searches for them. Manual selections will not be grabbed.',
  useProfileConfirmTvAllDescription:
    'Sonarr will monitor the title and start normal automatic searches. Manual selections will not be grabbed.',
  useProfileErrorsTitle: 'Profile Settings Errors',
  seasonSearchError: '{season}: {error}',
  movieSearchNotTriggered: 'Radarr did not start the movie search.',
  toastApplySuccess: 'Selected releases were sent to {serverName}.',
  toastUseProfileSuccess: 'Profile settings applied and searches triggered.',
  toastUseProfilePartialErrors:
    'Profile settings were applied, but some searches could not be started.',
  toastUseProfilePartialErrorsDetails:
    'Profile settings were applied, but some searches failed: {errors}',
  rollbackKeptTitle: 'Title Kept',
  rollbackPartialTitle: 'Rollback Incomplete',
  rollbackReasonHasFile:
    'The title already has a file, so Seerr kept the request and title.',
  rollbackReasonActiveDownload:
    'A download is already active, so Seerr kept the request and title.',
  rollbackReasonOtherRequests:
    'Another request exists for this title, so Seerr kept the request and title.',
  rollbackReasonNotCreatedByFlow:
    'This title was not created by this flow, so Seerr kept the request and title.',
  rollbackReasonSessionExpired:
    'The session expired, so Seerr could not roll back the title.',
  rollbackReasonExistingTitle:
    'This title already existed in {serverName}, so no rollback was performed.',
  rollbackReasonRollbackFailed:
    'Seerr could not roll back the title. Some changes may still exist.',
  rollbackReasonArrRemovalFailed:
    'Seerr could not remove the title from {serverName}. Retry to finish cleanup.',
  rollbackReasonRequestDeletionFailed:
    'The title was removed, but Seerr could not delete the request. Retry to finish cleanup.',
  rollbackReasonUnknown: 'Seerr could not roll back the title, so it was kept.',
  rollbackPartialDescription:
    'The rollback only partly succeeded. Retry to finish cleanup, or close and review the title manually.',
  rollbackRequestDeleted: 'Seerr request deleted',
  rollbackRequestKept: 'Seerr request kept',
  rollbackTitleRemoved: 'Title removed from {serverName}',
  rollbackTitleKept: 'Title kept in {serverName}',
  conflictDuplicateRelease: 'This release is already selected.',
  conflictPack:
    'Choose a season pack or individual episodes for this season, not both.',
  conflictOverlap: 'Overlaps selected episodes: {episodes}.',
  conflictUnknown: 'This selection conflicts with another selection.',
  errorMissingPermission:
    'You do not have permission to use Interactive Search.',
  errorNotAutoApproved:
    'You do not have permission to use Interactive Search without approval.',
  errorNotInArr: 'This title is not available in Radarr or Sonarr.',
  errorSessionExpired: 'This search session expired. Close and try again.',
  errorReleaseExpired:
    'The release list expired. Search again to refresh releases.',
  errorReleaseCacheExpired:
    'The release is no longer available in the download client cache. Search again and retry.',
  errorOverlappingSelections:
    'Selected episodes overlap. Remove one of the conflicting selections.',
  errorMultipleMovieSelections: 'Only one movie release can be selected.',
  errorArrTimeout: 'The search timed out. Try again in a moment.',
  errorArrUnreachable:
    'Radarr or Sonarr is unreachable. Try again in a moment.',
  errorArrAuthFailed:
    'Radarr or Sonarr rejected the authentication. Check the server settings.',
  errorRateLimited:
    'Too many searches are running. Wait a moment and try again.',
  errorGrabFailed: 'The release could not be grabbed.',
  errorRollbackFailed: 'Rollback failed. Retry to finish cleanup.',
  errorRequestFailed: 'The request could not be created.',
  errorQuotaExceeded: 'This request exceeds your quota.',
  errorBlocklisted: 'This title is blocklisted.',
  errorDuplicateRequest: 'A request already exists for this title.',
  errorTvdbIdMissing: 'TheTVDB ID is missing for this series.',
  errorArrConflict: 'Radarr or Sonarr reported a conflict.',
  errorInvalidSeason: 'The selected season is invalid.',
  errorSeasonNotInRequest: 'The selected season is not part of this request.',
  errorNoSeasonsAvailable: 'No seasons are available to request.',
  errorUnknown: 'Something went wrong. Please try again.',
});

export default messages;
