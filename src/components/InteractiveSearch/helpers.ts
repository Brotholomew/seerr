import messages from '@app/components/InteractiveSearch/messages';
import type { InteractiveSearchApiErrorInfo } from '@app/hooks/useInteractiveSearch';
import {
  getReleaseKind,
  type SelectionConflict,
} from '@app/utils/interactiveSearchCoverage';
import type { InteractiveSearchRelease } from '@server/interfaces/api/interactiveSearchInterfaces';
import type { IntlShape } from 'react-intl';

export { getReleaseKind };

const sentenceEnd = /[.!?]$/;

export const ensureSentence = (value: string): string => {
  const trimmed = value.trim();

  if (!trimmed) {
    return trimmed;
  }

  return sentenceEnd.test(trimmed) ? trimmed : `${trimmed}.`;
};

export const getErrorCodeMessage = (intl: IntlShape, code: string): string => {
  switch (code) {
    case 'missing_permission':
      return intl.formatMessage(messages.errorMissingPermission);
    case 'not_auto_approved':
      return intl.formatMessage(messages.errorNotAutoApproved);
    case 'not_in_arr':
      return intl.formatMessage(messages.errorNotInArr);
    case 'session_expired':
      return intl.formatMessage(messages.errorSessionExpired);
    case 'release_expired':
      return intl.formatMessage(messages.errorReleaseExpired);
    case 'release_cache_expired':
      return intl.formatMessage(messages.errorReleaseCacheExpired);
    case 'overlapping_selections':
      return intl.formatMessage(messages.errorOverlappingSelections);
    case 'multiple_movie_selections':
      return intl.formatMessage(messages.errorMultipleMovieSelections);
    case 'arr_timeout':
      return intl.formatMessage(messages.errorArrTimeout);
    case 'arr_unreachable':
      return intl.formatMessage(messages.errorArrUnreachable);
    case 'arr_auth_failed':
      return intl.formatMessage(messages.errorArrAuthFailed);
    case 'rate_limited':
      return intl.formatMessage(messages.errorRateLimited);
    case 'grab_failed':
      return intl.formatMessage(messages.errorGrabFailed);
    case 'rollback_failed':
      return intl.formatMessage(messages.errorRollbackFailed);
    case 'request_failed':
      return intl.formatMessage(messages.errorRequestFailed);
    case 'quota_exceeded':
      return intl.formatMessage(messages.errorQuotaExceeded);
    case 'blocklisted':
      return intl.formatMessage(messages.errorBlocklisted);
    case 'duplicate_request':
      return intl.formatMessage(messages.errorDuplicateRequest);
    case 'tvdb_id_missing':
      return intl.formatMessage(messages.errorTvdbIdMissing);
    case 'arr_conflict':
      return intl.formatMessage(messages.errorArrConflict);
    case 'invalid_season':
      return intl.formatMessage(messages.errorInvalidSeason);
    case 'season_not_in_request':
      return intl.formatMessage(messages.errorSeasonNotInRequest);
    case 'no_seasons_available':
      return intl.formatMessage(messages.errorNoSeasonsAvailable);
    default:
      return intl.formatMessage(messages.errorUnknown);
  }
};

export const getErrorMessage = (
  intl: IntlShape,
  error?: Pick<InteractiveSearchApiErrorInfo, 'message' | 'code'> | null
): string => {
  if (error?.message && error.message.trim().length > 0) {
    return ensureSentence(error.message);
  }

  return getErrorCodeMessage(intl, error?.code ?? 'unknown_error');
};

export const formatEpisodeNumber = (
  intl: IntlShape,
  episodeNumber: number
): string =>
  intl.formatMessage(messages.episodeNumberShort, {
    n: String(episodeNumber).padStart(2, '0'),
  });

export const formatEpisodeRanges = (
  intl: IntlShape,
  episodes: number[]
): string => {
  const sorted = [...new Set(episodes)].sort((a, b) => a - b);

  if (sorted.length === 0) {
    return '';
  }

  const parts: string[] = [];
  let rangeStart = sorted[0];
  let rangeEnd = sorted[0];

  const pushRange = () => {
    if (rangeStart === rangeEnd) {
      parts.push(formatEpisodeNumber(intl, rangeStart));
    } else {
      parts.push(
        intl.formatMessage(messages.episodeRange, {
          start: formatEpisodeNumber(intl, rangeStart),
          end: formatEpisodeNumber(intl, rangeEnd),
        })
      );
    }
  };

  for (let index = 1; index < sorted.length; index += 1) {
    const current = sorted[index];

    if (current === rangeEnd + 1) {
      rangeEnd = current;
    } else {
      pushRange();
      rangeStart = current;
      rangeEnd = current;
    }
  }

  pushRange();

  return intl.formatList(parts, { type: 'unit' });
};

export const getSeasonDisplayName = (
  intl: IntlShape,
  seasonNumber: number
): string =>
  seasonNumber === 0
    ? intl.formatMessage(messages.specialsLabel)
    : intl.formatMessage(messages.seasonLabel, { seasonNumber });

export const getConflictMessage = (
  intl: IntlShape,
  conflict: SelectionConflict
): string => {
  switch (conflict.code) {
    case 'duplicate_release':
      return intl.formatMessage(messages.conflictDuplicateRelease);
    case 'pack_conflict':
      return intl.formatMessage(messages.conflictPack);
    case 'overlapping_episodes':
      return intl.formatMessage(messages.conflictOverlap, {
        episodes: formatEpisodeRanges(intl, conflict.episodeNumbers ?? []),
      });
    default:
      return intl.formatMessage(messages.conflictUnknown);
  }
};

export const getReleaseTypeLabel = (
  intl: IntlShape,
  release: InteractiveSearchRelease
): string => {
  if (release.fullSeason) {
    // Backend sets isPartialSeason on multi-episode releases, not full-season
    // packs. Treat fullSeason as the pack signal and keep 2+ episode releases
    // labeled as Multi-Episode.
    return intl.formatMessage(messages.releaseTypePack);
  }

  const kind = getReleaseKind(release);
  const kindLabel = intl.formatMessage(
    kind === 'multi' ? messages.releaseTypeMulti : messages.releaseTypeSingle
  );
  const episodes = formatEpisodeRanges(intl, release.episodeNumbers ?? []);

  return episodes
    ? intl.formatMessage(messages.releaseTypeWithEpisodes, {
        kind: kindLabel,
        episodes,
      })
    : kindLabel;
};

export const getProtocolLabel = (intl: IntlShape, protocol: string): string => {
  if (protocol === 'torrent') {
    return intl.formatMessage(messages.protocolTorrent);
  }

  if (protocol === 'usenet') {
    return intl.formatMessage(messages.protocolUsenet);
  }

  return protocol || intl.formatMessage(messages.unknownValue);
};

export const isReleaseExpiredCode = (code?: string): boolean =>
  code === 'release_expired' || code === 'release_cache_expired';

export const getGrabErrorHint = (
  intl: IntlShape,
  error: { code: string; retryable?: boolean }
): string | null => {
  if (isReleaseExpiredCode(error.code)) {
    return intl.formatMessage(messages.releaseExpiredHint);
  }

  if (error.retryable) {
    return intl.formatMessage(messages.retryableHint);
  }

  return null;
};

export const getRollbackReasonMessage = (
  intl: IntlShape,
  reason: string | null,
  serverName: string
): string => {
  switch (reason) {
    case 'has_file':
      return intl.formatMessage(messages.rollbackReasonHasFile);
    case 'active_download':
      return intl.formatMessage(messages.rollbackReasonActiveDownload);
    case 'other_requests':
      return intl.formatMessage(messages.rollbackReasonOtherRequests);
    case 'not_created_by_flow':
      return intl.formatMessage(messages.rollbackReasonNotCreatedByFlow);
    case 'session_expired':
      return intl.formatMessage(messages.rollbackReasonSessionExpired);
    case 'existing_title':
      return intl.formatMessage(messages.rollbackReasonExistingTitle, {
        serverName,
      });
    case 'rollback_failed':
    case 'partial_rollback':
      return intl.formatMessage(messages.rollbackReasonRollbackFailed);
    case 'arr_removal_failed':
      return intl.formatMessage(messages.rollbackReasonArrRemovalFailed, {
        serverName,
      });
    case 'request_deletion_failed':
      return intl.formatMessage(messages.rollbackReasonRequestDeletionFailed);
    default:
      return intl.formatMessage(messages.rollbackReasonUnknown);
  }
};
