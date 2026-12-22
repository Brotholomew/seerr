import {
  ArrApiError,
  RELEASE_SEARCH_TIMEOUT_MS,
  mapArrApiError,
  type QueueItem,
} from '@server/api/servarr/base';
import type {
  RadarrMovie,
  RadarrMovieOptions,
  RadarrRelease,
} from '@server/api/servarr/radarr';
import RadarrAPI from '@server/api/servarr/radarr';
import type {
  AddSeriesOptions,
  EpisodeResult,
  SonarrRelease,
  SonarrSeries,
} from '@server/api/servarr/sonarr';
import SonarrAPI, {
  SonarrMissingSeasonsError,
} from '@server/api/servarr/sonarr';
import TheMovieDb from '@server/api/themoviedb';
import type {
  TmdbMovieDetails,
  TmdbTvDetails,
} from '@server/api/themoviedb/interfaces';
import { MediaRequestStatus, MediaType } from '@server/constants/media';
import { getRepository } from '@server/datasource';
import Media from '@server/entity/Media';
import {
  BlocklistedMediaError,
  DuplicateMediaRequestError,
  MediaRequest,
  NoSeasonsAvailableError,
  QuotaRestrictedError,
  RequestPermissionError,
} from '@server/entity/MediaRequest';
import type { User } from '@server/entity/User';
import type {
  InteractiveSearchCreateRequest,
  InteractiveSearchCreateResponse,
  InteractiveSearchEpisodeInfo,
  InteractiveSearchErrorCode,
  InteractiveSearchFillResult,
  InteractiveSearchGrabError,
  InteractiveSearchGrabFreeze,
  InteractiveSearchGrabResponse,
  InteractiveSearchGrabResult,
  InteractiveSearchRelease,
  InteractiveSearchReleasesResponse,
  InteractiveSearchRollbackResponse,
  InteractiveSearchSeasonTarget,
  InteractiveSearchTarget,
  InteractiveSearchTargetResponse,
  InteractiveSearchUseProfileResponse,
} from '@server/interfaces/api/interactiveSearchInterfaces';
import type { MediaRequestBody } from '@server/interfaces/api/requestInterfaces';
import {
  isAnimeMedia,
  resolveService,
  resolveServiceDefaults,
  servicesFor,
} from '@server/lib/serviceDefaults';
import {
  getSettings,
  type RadarrSettings,
  type SonarrSettings,
} from '@server/lib/settings';
import logger from '@server/logger';
import AsyncLock from '@server/utils/asyncLock';
import { createHash } from 'crypto';
import { isEqual } from 'lodash';
import {
  canAccessSession,
  canAutoApproveInteractive,
  canRequestMediaType,
  hasInteractiveSearchAccess,
} from './access';
import {
  InteractiveSearchCoverageError,
  getCoveredEpisodeNumbersForRelease,
  normalizeEpisodeNumbers,
  validateMovieSelections,
  validateTvSelections,
  type CoverageReleaseInfo,
  type SeasonCoverageResult,
} from './coverage';
import { clearInteractiveRequest, markInteractiveRequest } from './registry';
import {
  MAX_RELEASES_PER_RESPONSE,
  getScopeKey,
  interactiveSearchSessionStore,
  type InteractiveSearchSession,
  type StoredRawRelease,
  type StoredSearchResult,
} from './sessionStore';

export class InteractiveSearchServiceError extends Error {
  public readonly status: number;
  public readonly code: InteractiveSearchErrorCode | string;
  public readonly retryAfter?: number;

  constructor(
    status: number,
    code: InteractiveSearchErrorCode | string,
    message: string,
    retryAfter?: number
  ) {
    super(message);
    this.name = 'InteractiveSearchServiceError';
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

const interactiveSearchLock = new AsyncLock();
const sessionLockKey = (sessionId: string) =>
  `interactive-session:${sessionId}`;

const MAX_CONCURRENT_SEARCHES = 2;
const activeSearches = new Map<string, number>();

const tryAcquireSearchSlot = (
  userId: number,
  mediaType: MediaType,
  serverId: number
): (() => void) | null => {
  const key = `${userId}:${mediaType}:${serverId}`;
  const active = activeSearches.get(key) ?? 0;

  if (active >= MAX_CONCURRENT_SEARCHES) {
    return null;
  }

  activeSearches.set(key, active + 1);
  let released = false;

  return () => {
    if (released) {
      return;
    }
    released = true;
    const remaining = (activeSearches.get(key) ?? 1) - 1;
    if (remaining <= 0) {
      activeSearches.delete(key);
    } else {
      activeSearches.set(key, remaining);
    }
  };
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const toStringValue = (value: unknown): string =>
  typeof value === 'string' ? value : '';

const toFiniteNumber = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

const toNullableNumber = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

const normalizeNumberArray = (value: unknown): number[] =>
  normalizeEpisodeNumbers(value);

const sanitizeDisplayName = (displayName: string): string =>
  displayName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9-]/gi, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');

const parseYear = (releaseDate: unknown): number => {
  if (typeof releaseDate !== 'string') {
    return 0;
  }
  const year = Number(releaseDate.slice(0, 4));
  return Number.isFinite(year) ? year : 0;
};

const sortUniqueSeasons = (seasons: number[]): number[] =>
  normalizeEpisodeNumbers(seasons);

const getErrorStatus = (
  error: unknown,
  seen = new Set<unknown>()
): number | undefined => {
  if (!error || typeof error !== 'object' || seen.has(error)) {
    return undefined;
  }
  seen.add(error);
  const candidate = error as {
    status?: unknown;
    response?: { status?: unknown };
    cause?: unknown;
  };

  if (typeof candidate.status === 'number') {
    return candidate.status;
  }
  if (typeof candidate.response?.status === 'number') {
    return candidate.response.status;
  }
  if (candidate.cause && candidate.cause !== error) {
    return getErrorStatus(candidate.cause, seen);
  }
  return undefined;
};

const isNotFoundError = (error: unknown): boolean =>
  getErrorStatus(error) === 404;

const isSeriesNotFoundError = (error: unknown): boolean => {
  if (isNotFoundError(error)) {
    return true;
  }

  if (error instanceof Error && /series not found/i.test(error.message)) {
    return true;
  }

  return false;
};

const arrErrorDetail = (error: unknown): string | null => {
  const arrError =
    error instanceof ArrApiError
      ? error
      : mapArrApiError(error, 'Radarr/Sonarr', 'Request failed');

  switch (arrError.code) {
    case 'arr_timeout':
      return 'Radarr/Sonarr request timed out.';
    case 'arr_auth_failed':
      return 'Radarr/Sonarr authentication failed.';
    case 'arr_unreachable':
      return 'Radarr/Sonarr is unreachable.';
    case 'release_cache_expired':
      return "Couldn't find requested release in cache; search again.";
    case 'arr_error':
    default:
      return null;
  }
};

const describeOperationError = (operation: string, error: unknown): string => {
  const detail = arrErrorDetail(error);
  return detail ? `${operation}: ${detail}` : `${operation}.`;
};

const mapRequestCreationError = (
  error: unknown
): InteractiveSearchServiceError => {
  if (error instanceof InteractiveSearchServiceError) {
    return error;
  }

  if (error instanceof RequestPermissionError) {
    return new InteractiveSearchServiceError(
      403,
      'missing_permission',
      'You do not have permission to make this request.'
    );
  }
  if (error instanceof QuotaRestrictedError) {
    return new InteractiveSearchServiceError(
      403,
      'quota_exceeded',
      'This request exceeds your quota.'
    );
  }
  if (error instanceof DuplicateMediaRequestError) {
    return new InteractiveSearchServiceError(
      409,
      'duplicate_request',
      'A request already exists for this title.'
    );
  }
  if (error instanceof NoSeasonsAvailableError) {
    return new InteractiveSearchServiceError(
      202,
      'no_seasons_available',
      'No seasons are available to request.'
    );
  }
  if (error instanceof BlocklistedMediaError) {
    return new InteractiveSearchServiceError(
      403,
      'blocklisted',
      'This title is blocklisted.'
    );
  }

  return new InteractiveSearchServiceError(
    403,
    'request_failed',
    'The request could not be created.'
  );
};

const mapCreateArrFailure = (
  error: unknown,
  mediaType: MediaType
): InteractiveSearchServiceError => {
  if (error instanceof InteractiveSearchServiceError) {
    return error;
  }

  if (error instanceof SonarrMissingSeasonsError) {
    return new InteractiveSearchServiceError(
      409,
      'arr_conflict',
      'Sonarr does not have all requested seasons.'
    );
  }

  const apiName = mediaType === MediaType.MOVIE ? 'Radarr' : 'Sonarr';
  const arrError =
    error instanceof ArrApiError
      ? error
      : mapArrApiError(error, apiName, 'Failed to add title');

  switch (arrError.code) {
    case 'arr_timeout':
      return new InteractiveSearchServiceError(
        504,
        'arr_timeout',
        'Radarr/Sonarr request timed out.'
      );
    case 'arr_auth_failed':
      return new InteractiveSearchServiceError(
        502,
        'arr_auth_failed',
        'Radarr/Sonarr authentication failed.'
      );
    case 'arr_unreachable':
      return new InteractiveSearchServiceError(
        502,
        'arr_unreachable',
        'Radarr/Sonarr is unreachable.'
      );
    case 'arr_error':
    case 'release_cache_expired':
    default:
      return new InteractiveSearchServiceError(
        409,
        'arr_conflict',
        'Radarr/Sonarr could not add this title.'
      );
  }
};

const mapArrLookupFailure = (
  error: unknown,
  apiName: 'Radarr' | 'Sonarr'
): InteractiveSearchServiceError => {
  if (error instanceof InteractiveSearchServiceError) {
    return error;
  }

  const arrError =
    error instanceof ArrApiError
      ? error
      : mapArrApiError(error, apiName, 'Failed to retrieve title');

  switch (arrError.code) {
    case 'arr_timeout':
      return new InteractiveSearchServiceError(
        504,
        'arr_timeout',
        'Radarr/Sonarr request timed out.'
      );
    case 'arr_auth_failed':
      return new InteractiveSearchServiceError(
        502,
        'arr_auth_failed',
        'Radarr/Sonarr authentication failed.'
      );
    case 'arr_unreachable':
      return new InteractiveSearchServiceError(
        502,
        'arr_unreachable',
        'Radarr/Sonarr is unreachable.'
      );
    default:
      return new InteractiveSearchServiceError(
        502,
        'unknown_error',
        'Radarr/Sonarr could not retrieve the title.'
      );
  }
};

const mapSearchArrFailure = (
  error: unknown,
  sessionId: string
): InteractiveSearchServiceError => {
  if (error instanceof InteractiveSearchServiceError) {
    return error;
  }

  if (!interactiveSearchSessionStore.getSession(sessionId)) {
    return new InteractiveSearchServiceError(
      404,
      'session_expired',
      'Interactive search session expired.'
    );
  }

  const arrError =
    error instanceof ArrApiError
      ? error
      : mapArrApiError(error, 'Radarr/Sonarr', 'Failed to retrieve releases');

  switch (arrError.code) {
    case 'arr_timeout':
      return new InteractiveSearchServiceError(
        504,
        'arr_timeout',
        'Release search timed out.'
      );
    case 'arr_auth_failed':
      return new InteractiveSearchServiceError(
        502,
        'arr_auth_failed',
        'Radarr/Sonarr authentication failed.'
      );
    case 'arr_unreachable':
      return new InteractiveSearchServiceError(
        502,
        'arr_unreachable',
        'Radarr/Sonarr is unreachable.'
      );
    default:
      return new InteractiveSearchServiceError(
        502,
        'unknown_error',
        'Radarr/Sonarr search failed.'
      );
  }
};

const mapRollbackCheckFailure = (
  error: unknown,
  apiName: 'Radarr' | 'Sonarr'
): InteractiveSearchServiceError => {
  if (error instanceof InteractiveSearchServiceError) {
    return error;
  }

  const arrError =
    error instanceof ArrApiError
      ? error
      : mapArrApiError(error, apiName, 'Rollback check failed');

  switch (arrError.code) {
    case 'arr_timeout':
      return new InteractiveSearchServiceError(
        504,
        'arr_timeout',
        'Radarr/Sonarr request timed out.'
      );
    case 'arr_auth_failed':
      return new InteractiveSearchServiceError(
        502,
        'arr_auth_failed',
        'Radarr/Sonarr authentication failed.'
      );
    case 'arr_unreachable':
      return new InteractiveSearchServiceError(
        502,
        'arr_unreachable',
        'Radarr/Sonarr is unreachable.'
      );
    default:
      return new InteractiveSearchServiceError(
        502,
        'rollback_failed',
        'Rollback could not be verified.'
      );
  }
};

const toGrabError = (
  error: unknown,
  apiName: 'Radarr' | 'Sonarr'
): InteractiveSearchGrabError => {
  const arrError =
    error instanceof ArrApiError
      ? error
      : mapArrApiError(error, apiName, 'Failed to grab release');

  switch (arrError.code) {
    case 'release_cache_expired':
      return {
        code: 'release_cache_expired',
        message: "Couldn't find requested release in cache; search again.",
        retryable: true,
      };
    case 'arr_timeout':
      return {
        code: 'arr_timeout',
        message: 'The grab request timed out.',
        retryable: true,
      };
    case 'arr_auth_failed':
      return {
        code: 'arr_auth_failed',
        message: 'Radarr/Sonarr authentication failed.',
        retryable: false,
      };
    case 'arr_unreachable':
      return {
        code: 'arr_unreachable',
        message: 'Radarr/Sonarr is unreachable.',
        retryable: true,
      };
    default:
      return {
        code: 'grab_failed',
        message: 'The release could not be grabbed.',
        retryable: true,
      };
  }
};

const createRadarrClient = (service: RadarrSettings): RadarrAPI =>
  new RadarrAPI({
    apiKey: service.apiKey,
    url: RadarrAPI.buildUrl(service, '/api/v3'),
  });

const createSonarrClient = (service: SonarrSettings): SonarrAPI =>
  new SonarrAPI({
    apiKey: service.apiKey,
    url: SonarrAPI.buildUrl(service, '/api/v3'),
  });

const createReleaseId = (
  scope: string,
  raw: Record<string, unknown>
): string => {
  const indexerId = raw.indexerId ?? '';
  const guid = raw.guid ?? raw.infoHash ?? raw.releaseHash ?? raw.title ?? '';
  const digest = createHash('sha256')
    .update(`${scope}:${String(indexerId)}:${String(guid)}`)
    .digest('hex');

  return `rel_${digest.slice(0, 40)}`;
};

const normalizeRelease = (
  raw: Record<string, unknown>,
  options: {
    id: string;
    mediaType: MediaType;
    seasonNumber: number | null;
    seasonEpisodeNumbers: number[];
  }
): InteractiveSearchRelease => {
  const qualityContainer = isRecord(raw.quality) ? raw.quality : {};
  const nestedQuality = isRecord(qualityContainer.quality)
    ? qualityContainer.quality
    : qualityContainer;
  const quality = {
    name: toStringValue(nestedQuality.name) || 'Unknown',
    resolution: toFiniteNumber(nestedQuality.resolution) ?? 0,
    source: toStringValue(nestedQuality.source) || '',
  };

  const languages = Array.isArray(raw.languages)
    ? raw.languages.map((language) => {
        const entry = isRecord(language) ? language : {};
        return {
          id: toFiniteNumber(entry.id) ?? 0,
          name: toStringValue(entry.name),
        };
      })
    : [];

  const rejections = Array.isArray(raw.rejections)
    ? raw.rejections.filter(
        (reason): reason is string => typeof reason === 'string'
      )
    : [];

  const rejected =
    Boolean(raw.rejected) ||
    raw.approved !== true ||
    Boolean(raw.temporarilyRejected) ||
    Boolean(raw.downloadRejected);

  const base: InteractiveSearchRelease = {
    id: options.id,
    title: toStringValue(raw.title),
    quality,
    languages,
    size: toFiniteNumber(raw.size) ?? 0,
    ageHours: toFiniteNumber(raw.ageHours) ?? 0,
    releaseGroup: toStringValue(raw.releaseGroup),
    protocol: toStringValue(raw.protocol),
    seeders: toNullableNumber(raw.seeders),
    leechers: toNullableNumber(raw.leechers),
    customFormatScore: toFiniteNumber(raw.customFormatScore) ?? 0,
    indexer: toStringValue(raw.indexer),
    rejected,
    rejections,
  };

  if (options.mediaType === MediaType.MOVIE) {
    return {
      ...base,
      seasonNumber: null,
    };
  }

  const fullSeason = raw.fullSeason === true;
  const rawEpisodeNumbers = normalizeNumberArray(raw.episodeNumbers);
  const mappedEpisodeNumbers = normalizeNumberArray(raw.mappedEpisodeNumbers);
  let episodeNumbers =
    rawEpisodeNumbers.length > 0 ? rawEpisodeNumbers : mappedEpisodeNumbers;

  if (
    fullSeason &&
    episodeNumbers.length === 0 &&
    options.seasonEpisodeNumbers.length > 0
  ) {
    episodeNumbers = [...options.seasonEpisodeNumbers];
  }

  const absoluteEpisodeNumbers = normalizeNumberArray(
    raw.absoluteEpisodeNumbers
  );
  const mappedAbsoluteEpisodeNumbers = normalizeNumberArray(
    raw.mappedAbsoluteEpisodeNumbers
  );
  const seasonNumber =
    toFiniteNumber(raw.seasonNumber) ??
    toFiniteNumber(raw.mappedSeasonNumber) ??
    options.seasonNumber ??
    0;
  const episodeCount = fullSeason
    ? options.seasonEpisodeNumbers.length > 0
      ? options.seasonEpisodeNumbers.length
      : episodeNumbers.length
    : episodeNumbers.length;
  const isPartialSeason = !fullSeason && episodeCount > 1;

  return {
    ...base,
    seasonNumber,
    fullSeason,
    episodeNumbers,
    absoluteEpisodeNumbers:
      absoluteEpisodeNumbers.length > 0
        ? absoluteEpisodeNumbers
        : mappedAbsoluteEpisodeNumbers,
    episodeCount,
    isPartialSeason,
  };
};

const validateCreateBody = (
  rawBody: unknown
): InteractiveSearchCreateRequest & { is4k: boolean } => {
  if (!isRecord(rawBody)) {
    throw new InteractiveSearchServiceError(
      400,
      'invalid_body',
      'Request body must be an object.'
    );
  }

  const mediaType =
    rawBody.mediaType === MediaType.MOVIE
      ? MediaType.MOVIE
      : rawBody.mediaType === MediaType.TV
        ? MediaType.TV
        : null;

  if (!mediaType) {
    throw new InteractiveSearchServiceError(
      400,
      'invalid_body',
      'mediaType must be "movie" or "tv".'
    );
  }

  if (
    typeof rawBody.mediaId !== 'number' ||
    !Number.isInteger(rawBody.mediaId) ||
    rawBody.mediaId <= 0
  ) {
    throw new InteractiveSearchServiceError(
      400,
      'invalid_body',
      'mediaId must be a positive integer.'
    );
  }

  if (rawBody.is4k !== undefined && typeof rawBody.is4k !== 'boolean') {
    throw new InteractiveSearchServiceError(
      400,
      'invalid_body',
      'is4k must be a boolean.'
    );
  }

  let seasons: number[] | undefined;
  if (mediaType === MediaType.TV) {
    if (
      !Array.isArray(rawBody.seasons) ||
      rawBody.seasons.length === 0 ||
      !rawBody.seasons.every(
        (season): season is number =>
          typeof season === 'number' && Number.isInteger(season) && season >= 0
      )
    ) {
      throw new InteractiveSearchServiceError(
        400,
        'invalid_body',
        'TV requests require a non-empty array of valid season numbers.'
      );
    }
    seasons = [...rawBody.seasons];
  }

  if (
    rawBody.tvdbId !== undefined &&
    (typeof rawBody.tvdbId !== 'number' ||
      !Number.isInteger(rawBody.tvdbId) ||
      rawBody.tvdbId <= 0)
  ) {
    throw new InteractiveSearchServiceError(
      400,
      'invalid_body',
      'tvdbId must be a positive integer.'
    );
  }

  if (
    rawBody.serverId !== undefined &&
    (typeof rawBody.serverId !== 'number' ||
      !Number.isInteger(rawBody.serverId))
  ) {
    throw new InteractiveSearchServiceError(
      400,
      'invalid_body',
      'serverId must be an integer.'
    );
  }

  if (
    rawBody.profileId !== undefined &&
    (typeof rawBody.profileId !== 'number' ||
      !Number.isInteger(rawBody.profileId))
  ) {
    throw new InteractiveSearchServiceError(
      400,
      'invalid_body',
      'profileId must be an integer.'
    );
  }

  if (
    rawBody.languageProfileId !== undefined &&
    (typeof rawBody.languageProfileId !== 'number' ||
      !Number.isInteger(rawBody.languageProfileId))
  ) {
    throw new InteractiveSearchServiceError(
      400,
      'invalid_body',
      'languageProfileId must be an integer.'
    );
  }

  if (
    rawBody.rootFolder !== undefined &&
    typeof rawBody.rootFolder !== 'string'
  ) {
    throw new InteractiveSearchServiceError(
      400,
      'invalid_body',
      'rootFolder must be a string.'
    );
  }

  if (
    rawBody.profileName !== undefined &&
    typeof rawBody.profileName !== 'string'
  ) {
    throw new InteractiveSearchServiceError(
      400,
      'invalid_body',
      'profileName must be a string.'
    );
  }

  if (
    rawBody.tags !== undefined &&
    (!Array.isArray(rawBody.tags) ||
      !rawBody.tags.every(
        (tag): tag is number => typeof tag === 'number' && Number.isInteger(tag)
      ))
  ) {
    throw new InteractiveSearchServiceError(
      400,
      'invalid_body',
      'tags must be an array of integers.'
    );
  }

  if (
    rawBody.userId !== undefined &&
    (typeof rawBody.userId !== 'number' ||
      !Number.isInteger(rawBody.userId) ||
      rawBody.userId <= 0)
  ) {
    throw new InteractiveSearchServiceError(
      400,
      'invalid_body',
      'userId must be a positive integer.'
    );
  }

  if (
    rawBody.ignoreQuota !== undefined &&
    typeof rawBody.ignoreQuota !== 'boolean'
  ) {
    throw new InteractiveSearchServiceError(
      400,
      'invalid_body',
      'ignoreQuota must be a boolean.'
    );
  }

  return {
    mediaType,
    mediaId: rawBody.mediaId,
    tvdbId: rawBody.tvdbId as number | undefined,
    seasons,
    is4k: rawBody.is4k === true,
    serverId: rawBody.serverId as number | undefined,
    profileId: rawBody.profileId as number | undefined,
    profileName: rawBody.profileName as string | undefined,
    rootFolder: rawBody.rootFolder as string | undefined,
    languageProfileId: rawBody.languageProfileId as number | undefined,
    userId: rawBody.userId as number | undefined,
    tags: rawBody.tags as number[] | undefined,
    ignoreQuota: rawBody.ignoreQuota as boolean | undefined,
  };
};

const loadTmdbMovie = async (tmdbId: number): Promise<TmdbMovieDetails> => {
  try {
    return await new TheMovieDb().getMovie({ movieId: tmdbId });
  } catch {
    throw new InteractiveSearchServiceError(
      502,
      'unknown_error',
      'Unable to resolve movie metadata.'
    );
  }
};

const loadTmdbShow = async (tmdbId: number): Promise<TmdbTvDetails> => {
  try {
    return await new TheMovieDb().getTvShow({ tvId: tmdbId });
  } catch {
    throw new InteractiveSearchServiceError(
      502,
      'unknown_error',
      'Unable to resolve series metadata.'
    );
  }
};

const applyTagRequests = async (
  client: {
    getTags: () => Promise<{ id: number; label: string }[]>;
    createTag: (options: {
      label: string;
    }) => Promise<{ id: number; label: string }>;
  },
  requestedById: number,
  displayName: string,
  tags: number[]
): Promise<number[]> => {
  const existingTags = await client.getTags();
  let userTag = existingTags.find((tag) =>
    tag.label.startsWith(`${requestedById} - `)
  );
  if (!userTag) {
    userTag = existingTags.find((tag) =>
      tag.label.startsWith(`${requestedById}-`)
    );
  }
  if (!userTag) {
    userTag = await client.createTag({
      label: `${requestedById}-${sanitizeDisplayName(displayName)}`,
    });
  }

  if (userTag?.id && !tags.includes(userTag.id)) {
    return [...tags, userTag.id];
  }
  return tags;
};

const linkMediaToService = async ({
  mediaId,
  is4k,
  serviceId,
  arrItemId,
  slug,
}: {
  mediaId: number;
  is4k: boolean;
  serviceId: number;
  arrItemId: number;
  slug?: string;
}): Promise<void> => {
  const mediaRepository = getRepository(Media);
  const media = await mediaRepository.findOne({ where: { id: mediaId } });

  if (!media) {
    return;
  }

  if (is4k) {
    media.serviceId4k = serviceId;
    media.externalServiceId4k = arrItemId;
    if (typeof slug === 'string' && slug.length > 0) {
      media.externalServiceSlug4k = slug;
    }
  } else {
    media.serviceId = serviceId;
    media.externalServiceId = arrItemId;
    if (typeof slug === 'string' && slug.length > 0) {
      media.externalServiceSlug = slug;
    }
  }

  await mediaRepository.save(media);
};

const removeCreatedRequest = async (request: MediaRequest): Promise<void> => {
  try {
    await getRepository(MediaRequest).remove(request);
  } catch (error) {
    logger.error('Failed to roll back interactive request', {
      label: 'Interactive Search',
      requestId: request.id,
      errorName: error instanceof Error ? error.name : 'UnknownError',
    });
  }
  clearInteractiveRequest(request.id);
};

const findSonarrLibrarySeries = async (
  sonarr: SonarrAPI,
  tvdbId: number
): Promise<(SonarrSeries & { id: number }) | null> => {
  try {
    const series = await sonarr.getSeriesByTvdbId(tvdbId);
    if (series && typeof series.id === 'number' && series.id > 0) {
      return series as SonarrSeries & { id: number };
    }

    if (series) {
      try {
        const allSeries = await sonarr.getSeries();
        const match = allSeries.find(
          (candidate) =>
            typeof candidate.id === 'number' &&
            candidate.id > 0 &&
            candidate.tvdbId === tvdbId
        );
        if (match) {
          return match as SonarrSeries & { id: number };
        }
      } catch (error) {
        if (!isSeriesNotFoundError(error)) {
          throw error;
        }
      }
    }
  } catch (error) {
    if (isSeriesNotFoundError(error)) {
      return null;
    }
    throw error;
  }

  return null;
};

const buildSeriesSeasonTarget = ({
  seasonNumber,
  episodes,
  series,
  forceUnmonitored,
  preferEpisodes,
}: {
  seasonNumber: number;
  episodes: EpisodeResult[];
  series?: SonarrSeries | null;
  forceUnmonitored?: boolean;
  preferEpisodes?: boolean;
}): InteractiveSearchSeasonTarget => {
  const seasonEpisodes = episodes.filter(
    (episode) => episode.seasonNumber === seasonNumber
  );
  const seriesSeason = series?.seasons?.find(
    (season) => season.seasonNumber === seasonNumber
  );
  const episodeCount =
    seasonEpisodes.length > 0 || preferEpisodes
      ? seasonEpisodes.length
      : (seriesSeason?.statistics?.episodeCount ?? 0);
  const monitored = forceUnmonitored
    ? false
    : preferEpisodes
      ? seasonEpisodes.some((episode) => Boolean(episode.monitored))
      : seriesSeason && typeof seriesSeason.monitored === 'boolean'
        ? seriesSeason.monitored
        : seasonEpisodes.some((episode) => Boolean(episode.monitored));
  const hasFile =
    seasonEpisodes.length > 0 || preferEpisodes
      ? seasonEpisodes.some((episode) => Boolean(episode.hasFile))
      : forceUnmonitored
        ? false
        : (seriesSeason?.statistics?.episodeFileCount ?? 0) > 0;

  return {
    seasonNumber,
    episodeCount,
    monitored: forceUnmonitored ? false : monitored,
    hasFile: forceUnmonitored && seasonEpisodes.length === 0 ? false : hasFile,
  };
};

const buildExistingTitleSeasons = (
  series: SonarrSeries,
  episodes: EpisodeResult[],
  enableSpecialEpisodes: boolean
): InteractiveSearchSeasonTarget[] => {
  const seasonNumbers = new Set<number>();

  for (const season of series.seasons ?? []) {
    if (season.seasonNumber >= 0) {
      seasonNumbers.add(season.seasonNumber);
    }
  }
  for (const episode of episodes) {
    if (episode.seasonNumber >= 0) {
      seasonNumbers.add(episode.seasonNumber);
    }
  }

  return [...seasonNumbers]
    .sort((a, b) => a - b)
    .filter((seasonNumber) =>
      seasonNumber === 0 ? enableSpecialEpisodes : seasonNumber > 0
    )
    .map((seasonNumber) =>
      buildSeriesSeasonTarget({
        seasonNumber,
        episodes,
        series,
      })
    )
    .filter((season) => season.episodeCount > 0);
};

const getAllowedSeasons = (session: InteractiveSearchSession): number[] => {
  if (session.target.mediaType !== MediaType.TV) {
    return [];
  }

  if (session.mode === 'new') {
    const requestedSeasons =
      session.requestedSeasons && session.requestedSeasons.length > 0
        ? session.requestedSeasons
        : session.target.requestedSeasons &&
            session.target.requestedSeasons.length > 0
          ? session.target.requestedSeasons
          : [];
    return sortUniqueSeasons(requestedSeasons);
  }

  return sortUniqueSeasons(
    (session.target.seasons ?? []).map((season) => season.seasonNumber)
  );
};

const getServiceForTarget = (
  session: InteractiveSearchSession
): RadarrSettings | SonarrSettings => {
  const services = servicesFor(session.target.mediaType);
  const { service, fellBack } = resolveService(
    services,
    session.target.is4k,
    session.target.serverId
  );

  if (!service || fellBack || service.id !== session.target.serverId) {
    throw new InteractiveSearchServiceError(
      404,
      'session_expired',
      'The Radarr or Sonarr server for this session is no longer available.'
    );
  }

  return service;
};

const getExistingTargetService = (
  session: InteractiveSearchSession
): RadarrSettings | SonarrSettings => {
  const services = servicesFor(session.target.mediaType);
  const { service, fellBack } = resolveService(
    services,
    session.target.is4k,
    session.target.serverId
  );

  if (!service || fellBack || service.id !== session.target.serverId) {
    throw new InteractiveSearchServiceError(
      409,
      'arr_conflict',
      'The Radarr or Sonarr server for this session is no longer configured.'
    );
  }

  return service;
};

const loadAuthorizedSession = (
  sessionId: string,
  user: User | undefined
): InteractiveSearchSession => {
  const session = interactiveSearchSessionStore.getSession(sessionId);

  if (!session) {
    throw new InteractiveSearchServiceError(
      404,
      'session_expired',
      'Interactive search session expired.'
    );
  }

  if (!user) {
    throw new InteractiveSearchServiceError(
      403,
      'missing_permission',
      'You do not have permission to access this session.'
    );
  }

  if (!canAccessSession(user, session)) {
    throw new InteractiveSearchServiceError(
      403,
      'missing_permission',
      'You do not have permission to access this session.'
    );
  }

  if (
    !hasInteractiveSearchAccess(user) ||
    !canRequestMediaType(user, session.target.mediaType, session.target.is4k)
  ) {
    throw new InteractiveSearchServiceError(
      403,
      'missing_permission',
      'You do not have permission to use Interactive Search for this media type.'
    );
  }

  return session;
};

const getCachedRawRelease = (
  session: InteractiveSearchSession,
  releaseId: string,
  scope: string,
  seasonNumber: number | null
): StoredRawRelease => {
  const entry = interactiveSearchSessionStore.getRawRelease(session, releaseId);

  if (!entry || entry.scope !== scope || entry.seasonNumber !== seasonNumber) {
    throw new InteractiveSearchServiceError(
      409,
      'release_expired',
      'Release list expired; search again.'
    );
  }

  return entry;
};

const buildReleaseResponse = (
  session: InteractiveSearchSession,
  seasonNumber: number | null,
  result: StoredSearchResult
): InteractiveSearchReleasesResponse => ({
  sessionId: session.id,
  mediaType: session.target.mediaType,
  seasonNumber,
  fetchedAt: result.fetchedAt,
  totalResults: result.totalResults,
  truncated: result.truncated,
  episodes: result.episodes.map((episode) => ({ ...episode })),
  releases: result.releases.map((release) => ({
    ...release,
    quality: { ...release.quality },
    languages: release.languages.map((language) => ({ ...language })),
    rejections: [...release.rejections],
    ...(release.episodeNumbers
      ? { episodeNumbers: [...release.episodeNumbers] }
      : {}),
    ...(release.absoluteEpisodeNumbers
      ? { absoluteEpisodeNumbers: [...release.absoluteEpisodeNumbers] }
      : {}),
  })),
});

const fetchMovieReleases = async (
  session: InteractiveSearchSession,
  signal: AbortSignal
): Promise<StoredSearchResult> => {
  const service = getServiceForTarget(session) as RadarrSettings;
  const radarr = createRadarrClient(service);
  const rawReleases = await radarr.getReleases(session.target.arrItemId, {
    signal,
    timeout: RELEASE_SEARCH_TIMEOUT_MS,
  });

  const fetchedAt = new Date(interactiveSearchSessionStore.nowMs).toISOString();
  const totalResults = rawReleases.length;
  const truncated = totalResults > MAX_RELEASES_PER_RESPONSE;
  const capped = rawReleases.slice(0, MAX_RELEASES_PER_RESPONSE);
  const releases: InteractiveSearchRelease[] = [];
  const rawEntries: {
    releaseId: string;
    release: Record<string, unknown>;
    seasonNumber: null;
  }[] = [];

  for (const rawRelease of capped) {
    const raw = rawRelease as unknown as Record<string, unknown>;
    const id = createReleaseId('movie', raw);
    releases.push(
      normalizeRelease(raw, {
        id,
        mediaType: MediaType.MOVIE,
        seasonNumber: null,
        seasonEpisodeNumbers: [],
      })
    );
    rawEntries.push({ releaseId: id, release: raw, seasonNumber: null });
  }

  const result: StoredSearchResult = {
    fetchedAt,
    totalResults,
    truncated,
    episodes: [],
    releases,
  };

  interactiveSearchSessionStore.storeSearchResult(session, 'movie', {
    result,
    rawReleases: rawEntries,
  });

  return result;
};

const fetchTvReleases = async (
  session: InteractiveSearchSession,
  seasonNumber: number,
  signal: AbortSignal
): Promise<StoredSearchResult> => {
  const scope = getScopeKey(seasonNumber);
  const service = getServiceForTarget(session) as SonarrSettings;
  const sonarr = createSonarrClient(service);
  const [rawReleases, allEpisodes] = await Promise.all([
    sonarr.getReleases(session.target.arrItemId, seasonNumber, {
      signal,
      timeout: RELEASE_SEARCH_TIMEOUT_MS,
    }),
    sonarr.getEpisodes(session.target.arrItemId),
  ]);

  const seasonEpisodes = allEpisodes
    .filter((episode) => episode.seasonNumber === seasonNumber)
    .sort((a, b) => a.episodeNumber - b.episodeNumber);
  const episodes: InteractiveSearchEpisodeInfo[] = seasonEpisodes.map(
    (episode) => ({
      episodeNumber: episode.episodeNumber,
      monitored: Boolean(episode.monitored),
      hasFile: Boolean(episode.hasFile),
    })
  );
  const seasonEpisodeNumbers = normalizeEpisodeNumbers(
    seasonEpisodes.map((episode) => episode.episodeNumber)
  );
  const fetchedAt = new Date(interactiveSearchSessionStore.nowMs).toISOString();
  const totalResults = rawReleases.length;
  const truncated = totalResults > MAX_RELEASES_PER_RESPONSE;
  const capped = rawReleases.slice(0, MAX_RELEASES_PER_RESPONSE);
  const releases: InteractiveSearchRelease[] = [];
  const rawEntries: {
    releaseId: string;
    release: Record<string, unknown>;
    seasonNumber: number;
  }[] = [];

  for (const rawRelease of capped) {
    const raw = rawRelease as unknown as Record<string, unknown>;
    const id = createReleaseId(scope, raw);
    releases.push(
      normalizeRelease(raw, {
        id,
        mediaType: MediaType.TV,
        seasonNumber,
        seasonEpisodeNumbers,
      })
    );
    rawEntries.push({
      releaseId: id,
      release: raw,
      seasonNumber,
    });
  }

  const result: StoredSearchResult = {
    fetchedAt,
    totalResults,
    truncated,
    episodes,
    releases,
  };

  interactiveSearchSessionStore.storeSearchResult(session, scope, {
    result,
    rawReleases: rawEntries,
  });

  return result;
};

export const createInteractiveRequest = async (
  user: User,
  rawBody: unknown
): Promise<InteractiveSearchCreateResponse> => {
  const body = validateCreateBody(rawBody);

  if (!hasInteractiveSearchAccess(user)) {
    throw new InteractiveSearchServiceError(
      403,
      'missing_permission',
      'You do not have permission to use Interactive Search.'
    );
  }

  if (!canAutoApproveInteractive(user, body.mediaType, body.is4k)) {
    throw new InteractiveSearchServiceError(
      403,
      'not_auto_approved',
      'This request is not eligible for auto-approval.'
    );
  }

  return interactiveSearchLock.dispatch(
    `interactive-create:${body.mediaType}:${body.mediaId}:${
      body.is4k ? '4k' : 'sd'
    }`,
    async () => {
      const tmdb = new TheMovieDb();
      let tmdbMedia: TmdbMovieDetails | TmdbTvDetails;
      try {
        tmdbMedia =
          body.mediaType === MediaType.MOVIE
            ? await tmdb.getMovie({ movieId: body.mediaId })
            : await tmdb.getTvShow({ tvId: body.mediaId });
      } catch {
        throw new InteractiveSearchServiceError(
          409,
          'request_failed',
          'Unable to resolve title metadata.'
        );
      }

      let tvdbId: number | undefined;
      if (body.mediaType === MediaType.TV) {
        const resolvedTvdbId =
          body.tvdbId ?? (tmdbMedia as TmdbTvDetails).external_ids?.tvdb_id;
        if (
          typeof resolvedTvdbId !== 'number' ||
          !Number.isInteger(resolvedTvdbId) ||
          resolvedTvdbId <= 0
        ) {
          throw new InteractiveSearchServiceError(
            409,
            'tvdb_id_missing',
            'TheTVDB ID is missing for this series.'
          );
        }
        tvdbId = resolvedTvdbId;
      }

      const requestBody: MediaRequestBody = {
        mediaType: body.mediaType,
        mediaId: body.mediaId,
        is4k: body.is4k,
        ...(tvdbId !== undefined ? { tvdbId } : {}),
        ...(body.mediaType === MediaType.TV && body.seasons
          ? { seasons: body.seasons }
          : {}),
        ...(body.serverId !== undefined ? { serverId: body.serverId } : {}),
        ...(body.profileId !== undefined ? { profileId: body.profileId } : {}),
        ...(body.profileId !== undefined
          ? { profileName: body.profileName }
          : {}),
        ...(body.rootFolder !== undefined
          ? { rootFolder: body.rootFolder }
          : {}),
        ...(body.languageProfileId !== undefined
          ? { languageProfileId: body.languageProfileId }
          : {}),
        ...(body.tags !== undefined ? { tags: body.tags } : {}),
        ...(body.userId !== undefined ? { userId: body.userId } : {}),
        ...(body.ignoreQuota !== undefined
          ? { ignoreQuota: body.ignoreQuota }
          : {}),
      };

      let request: MediaRequest;
      try {
        request = await MediaRequest.request(requestBody, user, {
          skipArrSync: true,
        });
      } catch (error) {
        throw mapRequestCreationError(error);
      }

      markInteractiveRequest(request.id);

      let createdArrItemCleanup: (() => Promise<void>) | null = null;

      try {
        const services = servicesFor(body.mediaType);
        const { service, fellBack } = resolveService(
          services,
          body.is4k,
          request.serverId ?? undefined
        );

        if (!service) {
          throw new InteractiveSearchServiceError(
            409,
            'arr_conflict',
            body.mediaType === MediaType.MOVIE
              ? 'No Radarr server is configured for this request.'
              : 'No Sonarr server is configured for this request.'
          );
        }

        const useRequestOverrides = !fellBack;
        const tmdbIsAnime = isAnimeMedia(tmdbMedia);
        const defaults = resolveServiceDefaults(
          body.mediaType,
          service,
          tmdbIsAnime
        );
        let rootFolder = defaults.rootFolder;
        let qualityProfile = defaults.profileId;
        let languageProfileId = defaults.languageProfileId;
        let tags = [...defaults.tags];
        const requestedById = request.requestedBy?.id ?? user.id;
        const requestedByDisplayName =
          request.requestedBy?.displayName ?? user.displayName ?? '';

        let target: InteractiveSearchTarget;
        let createdArrItem = false;
        let arrItemId: number | null = null;
        let arrSlug: string | undefined;

        if (body.mediaType === MediaType.MOVIE) {
          const radarrService = service as RadarrSettings;

          if (
            useRequestOverrides &&
            request.rootFolder &&
            request.rootFolder !== '' &&
            request.rootFolder !== radarrService.activeDirectory
          ) {
            rootFolder = request.rootFolder;
          }
          if (
            useRequestOverrides &&
            request.profileId &&
            request.profileId !== radarrService.activeProfileId
          ) {
            qualityProfile = request.profileId;
          }
          if (
            useRequestOverrides &&
            request.tags &&
            !isEqual(request.tags, radarrService.tags ?? [])
          ) {
            tags = [...request.tags];
          }

          const radarr = createRadarrClient(radarrService);
          const existingMovies = await radarr.getLibraryMoviesByTmdbId(
            tmdbMedia.id
          );
          const existingMovie = existingMovies.find(
            (movie) => movie && typeof movie.id === 'number' && movie.id > 0
          );

          if (existingMovie) {
            arrItemId = existingMovie.id;
            arrSlug = existingMovie.titleSlug;
            target = {
              mediaType: MediaType.MOVIE,
              tmdbId: tmdbMedia.id,
              tvdbId: null,
              title:
                existingMovie.title ||
                (tmdbMedia as TmdbMovieDetails).title ||
                '',
              is4k: body.is4k,
              serverId: radarrService.id,
              serverName: radarrService.name,
              arrType: 'radarr',
              arrItemId: existingMovie.id,
              createdByFlow: false,
              canRollback: false,
              rollbackBlockReason: 'not_created_by_flow',
              requestedSeasons: null,
              seasons: null,
              hasFile: Boolean(existingMovie.hasFile),
            };
          } else {
            if (radarrService.tagRequests) {
              tags = await applyTagRequests(
                radarr,
                requestedById,
                requestedByDisplayName,
                tags
              );
            }

            const movieOptions: RadarrMovieOptions = {
              title: (tmdbMedia as TmdbMovieDetails).title || '',
              qualityProfileId: qualityProfile,
              profileId: qualityProfile,
              rootFolderPath: rootFolder,
              minimumAvailability: radarrService.minimumAvailability,
              tags,
              tmdbId: tmdbMedia.id,
              year: parseYear((tmdbMedia as TmdbMovieDetails).release_date),
              monitored: false,
              searchNow: false,
            };
            const addedMovie = await radarr.addMovieUnmonitored(movieOptions);
            if (!addedMovie?.id) {
              throw new InteractiveSearchServiceError(
                409,
                'arr_conflict',
                'Radarr did not accept the movie.'
              );
            }

            createdArrItem = true;
            arrItemId = addedMovie.id;
            arrSlug = addedMovie.titleSlug;
            createdArrItemCleanup = async () => {
              await radarr.removeMovieById(addedMovie.id, {
                deleteFiles: false,
                addImportExclusion: false,
              });
            };
            target = {
              mediaType: MediaType.MOVIE,
              tmdbId: tmdbMedia.id,
              tvdbId: null,
              title:
                addedMovie.title || (tmdbMedia as TmdbMovieDetails).title || '',
              is4k: body.is4k,
              serverId: radarrService.id,
              serverName: radarrService.name,
              arrType: 'radarr',
              arrItemId: addedMovie.id,
              createdByFlow: true,
              canRollback: true,
              rollbackBlockReason: null,
              requestedSeasons: null,
              seasons: null,
              hasFile: Boolean(addedMovie.hasFile),
            };
          }
        } else {
          const sonarrService = service as SonarrSettings;
          const tmdbShow = tmdbMedia as TmdbTvDetails;

          if (
            useRequestOverrides &&
            request.rootFolder &&
            request.rootFolder !== '' &&
            request.rootFolder !== defaults.rootFolder
          ) {
            rootFolder = request.rootFolder;
          }
          if (
            useRequestOverrides &&
            request.profileId &&
            request.profileId !== defaults.profileId
          ) {
            qualityProfile = request.profileId;
          }
          if (
            useRequestOverrides &&
            request.languageProfileId &&
            request.languageProfileId !== defaults.languageProfileId
          ) {
            languageProfileId = request.languageProfileId;
          }
          if (
            useRequestOverrides &&
            request.tags &&
            !isEqual(request.tags, defaults.tags)
          ) {
            tags = [...request.tags];
          }

          const sonarr = createSonarrClient(sonarrService);
          const requestedSeasons = sortUniqueSeasons(
            (request.seasons ?? []).map((season) => season.seasonNumber)
          );
          const existingSeries = await findSonarrLibrarySeries(
            sonarr,
            tvdbId as number
          );

          if (existingSeries) {
            const episodes = await sonarr.getEpisodes(existingSeries.id);
            arrItemId = existingSeries.id;
            arrSlug = existingSeries.titleSlug;
            target = {
              mediaType: MediaType.TV,
              tmdbId: tmdbMedia.id,
              tvdbId: tvdbId as number,
              title: existingSeries.title || tmdbShow.name || '',
              is4k: body.is4k,
              serverId: sonarrService.id,
              serverName: sonarrService.name,
              arrType: 'sonarr',
              arrItemId: existingSeries.id,
              createdByFlow: false,
              canRollback: false,
              rollbackBlockReason: 'not_created_by_flow',
              requestedSeasons,
              seasons: requestedSeasons.map((seasonNumber) =>
                buildSeriesSeasonTarget({
                  seasonNumber,
                  episodes,
                  series: existingSeries,
                  preferEpisodes: true,
                })
              ),
            };
          } else {
            if (sonarrService.tagRequests) {
              tags = await applyTagRequests(
                sonarr,
                requestedById,
                requestedByDisplayName,
                tags
              );
            }

            let seriesType: SonarrSeries['seriesType'] =
              sonarrService.seriesType ?? 'standard';
            if (tmdbIsAnime) {
              seriesType = sonarrService.animeSeriesType ?? 'anime';
            }

            const seriesOptions: AddSeriesOptions = {
              tvdbid: tvdbId as number,
              title: tmdbShow.name || '',
              profileId: qualityProfile,
              languageProfileId,
              seasons: requestedSeasons,
              seasonFolder: sonarrService.enableSeasonFolders,
              rootFolderPath: rootFolder,
              tags,
              seriesType,
              monitorNewItems: sonarrService.monitorNewItems,
              monitored: false,
              searchNow: false,
            };
            let addedSeries: SonarrSeries;
            try {
              addedSeries = await sonarr.addSeriesUnmonitored(seriesOptions);
            } catch (error) {
              // addSeriesUnmonitored returns pre-existing series without
              // throwing, so a missing-seasons error carrying an ID means the
              // series was created by this call and must be rolled back.
              if (error instanceof SonarrMissingSeasonsError) {
                const createdSeries = error.series;
                if (
                  createdSeries &&
                  typeof createdSeries.id === 'number' &&
                  createdSeries.id > 0
                ) {
                  const createdSeriesId = createdSeries.id;
                  createdArrItemCleanup = async () => {
                    await sonarr.removeSeriesById(createdSeriesId, {
                      deleteFiles: false,
                      addImportExclusion: false,
                    });
                  };
                }
              }
              throw error;
            }
            if (!addedSeries?.id) {
              throw new InteractiveSearchServiceError(
                409,
                'arr_conflict',
                'Sonarr did not accept the series.'
              );
            }

            const createdSeriesId = addedSeries.id;
            createdArrItem = true;
            arrItemId = createdSeriesId;
            arrSlug = addedSeries.titleSlug;
            createdArrItemCleanup = async () => {
              await sonarr.removeSeriesById(createdSeriesId, {
                deleteFiles: false,
                addImportExclusion: false,
              });
            };

            let episodes: EpisodeResult[] = [];
            try {
              episodes = await sonarr.getEpisodes(addedSeries.id);
            } catch {
              episodes = [];
            }

            target = {
              mediaType: MediaType.TV,
              tmdbId: tmdbMedia.id,
              tvdbId: tvdbId as number,
              title: addedSeries.title || tmdbShow.name || '',
              is4k: body.is4k,
              serverId: sonarrService.id,
              serverName: sonarrService.name,
              arrType: 'sonarr',
              arrItemId: addedSeries.id,
              createdByFlow: true,
              canRollback: true,
              rollbackBlockReason: null,
              requestedSeasons,
              seasons: requestedSeasons.map((seasonNumber) =>
                buildSeriesSeasonTarget({
                  seasonNumber,
                  episodes,
                  forceUnmonitored: true,
                })
              ),
            };
          }
        }

        if (arrItemId === null) {
          throw new InteractiveSearchServiceError(
            409,
            'arr_conflict',
            'Radarr/Sonarr did not return a title ID.'
          );
        }

        await linkMediaToService({
          mediaId: request.media.id,
          is4k: body.is4k,
          serviceId: service.id,
          arrItemId,
          slug: arrSlug,
        });

        if (!createdArrItem) {
          // Existing titles are intentionally not mutated.
          logger.debug('Interactive Search linked existing arr title', {
            label: 'Interactive Search',
            mediaType: body.mediaType,
            tmdbId: tmdbMedia.id,
            arrItemId,
          });
        }

        const session = interactiveSearchSessionStore.createSession({
          userId: user.id,
          mode: 'new',
          target,
          requestId: request.id,
          requestedSeasons: target.requestedSeasons,
        });

        // The transient flag has already been consumed by the subscriber; the
        // registry keeps the request protected for the lifetime of the session.
        request.skipArrSync = undefined;

        return {
          sessionId: session.id,
          request,
          target,
        };
      } catch (error) {
        if (createdArrItemCleanup) {
          try {
            await createdArrItemCleanup();
          } catch (cleanupError) {
            logger.error('Failed to roll back created interactive arr title', {
              label: 'Interactive Search',
              mediaType: body.mediaType,
              tmdbId: body.mediaId,
              errorName:
                cleanupError instanceof Error
                  ? cleanupError.name
                  : 'UnknownError',
            });
          }
        }
        await removeCreatedRequest(request);
        if (error instanceof InteractiveSearchServiceError) {
          throw error;
        }
        throw mapCreateArrFailure(error, body.mediaType);
      }
    }
  );
};

export const resolveExistingTarget = async (
  user: User,
  input: { mediaType: MediaType; mediaId: number; is4k?: boolean }
): Promise<InteractiveSearchTargetResponse> => {
  if (!user) {
    throw new InteractiveSearchServiceError(
      403,
      'missing_permission',
      'You do not have permission to use Interactive Search.'
    );
  }

  const mediaType = input.mediaType;
  const is4k = input.is4k === true;

  if (!hasInteractiveSearchAccess(user)) {
    throw new InteractiveSearchServiceError(
      403,
      'missing_permission',
      'You do not have permission to use Interactive Search.'
    );
  }

  if (!canRequestMediaType(user, mediaType, is4k)) {
    throw new InteractiveSearchServiceError(
      403,
      'missing_permission',
      'You do not have permission to use Interactive Search for this media type.'
    );
  }

  const mediaRepository = getRepository(Media);
  const media = await mediaRepository.findOne({
    where: { tmdbId: input.mediaId, mediaType },
  });
  const linkedServiceId = media
    ? is4k
      ? media.serviceId4k
      : media.serviceId
    : undefined;
  const services = servicesFor(mediaType);
  const { service, fellBack } = resolveService(
    services,
    is4k,
    linkedServiceId ?? undefined
  );

  if (!service) {
    throw new InteractiveSearchServiceError(
      409,
      'arr_conflict',
      mediaType === MediaType.MOVIE
        ? 'No Radarr server is configured.'
        : 'No Sonarr server is configured.'
    );
  }

  if (mediaType === MediaType.MOVIE) {
    const radarrService = service as RadarrSettings;
    const radarr = createRadarrClient(radarrService);
    const linkedExternalId =
      media && !fellBack
        ? is4k
          ? media.externalServiceId4k
          : media.externalServiceId
        : null;
    let movie: RadarrMovie | undefined;

    if (typeof linkedExternalId === 'number' && linkedExternalId > 0) {
      try {
        const fetched = await radarr.getMovie({ id: linkedExternalId });
        if (
          fetched &&
          typeof fetched.id === 'number' &&
          fetched.id > 0 &&
          (fetched.tmdbId === undefined || fetched.tmdbId === input.mediaId)
        ) {
          movie = fetched;
        }
      } catch {
        // Fall back to the TMDB lookup below.
      }
    }

    if (!movie) {
      let movies: RadarrMovie[];
      try {
        movies = await radarr.getLibraryMoviesByTmdbId(input.mediaId);
      } catch (error) {
        throw mapArrLookupFailure(error, 'Radarr');
      }
      movie = movies.find(
        (candidate) =>
          candidate &&
          typeof candidate.id === 'number' &&
          candidate.id > 0 &&
          (candidate.tmdbId === undefined || candidate.tmdbId === input.mediaId)
      );
    }

    if (!movie) {
      throw new InteractiveSearchServiceError(
        404,
        'not_in_arr',
        'This movie is not available in Radarr.'
      );
    }

    let title = movie.title || '';
    if (!title) {
      const tmdbMovie = await loadTmdbMovie(input.mediaId);
      title = tmdbMovie.title || '';
    }

    const target: InteractiveSearchTarget = {
      mediaType: MediaType.MOVIE,
      tmdbId: input.mediaId,
      tvdbId: null,
      title,
      is4k,
      serverId: radarrService.id,
      serverName: radarrService.name,
      arrType: 'radarr',
      arrItemId: movie.id,
      createdByFlow: false,
      canRollback: false,
      rollbackBlockReason: 'existing_title',
      requestedSeasons: null,
      seasons: null,
      hasFile: Boolean(movie.hasFile),
    };

    const session = interactiveSearchSessionStore.createSession({
      userId: user.id,
      mode: 'existing',
      target,
      requestedSeasons: null,
    });

    return { sessionId: session.id, target };
  }

  const sonarrService = service as SonarrSettings;
  const sonarr = createSonarrClient(sonarrService);
  let tvdbId: number | null =
    typeof media?.tvdbId === 'number' && media.tvdbId > 0 ? media.tvdbId : null;
  let tmdbShow: TmdbTvDetails | undefined;
  const getShow = async (): Promise<TmdbTvDetails> => {
    if (!tmdbShow) {
      tmdbShow = await loadTmdbShow(input.mediaId);
    }
    return tmdbShow;
  };

  if (!tvdbId) {
    const show = await getShow();
    const resolved = show.external_ids?.tvdb_id;
    if (
      typeof resolved === 'number' &&
      Number.isInteger(resolved) &&
      resolved > 0
    ) {
      tvdbId = resolved;
    }
  }

  if (!tvdbId) {
    throw new InteractiveSearchServiceError(
      409,
      'tvdb_id_missing',
      'TheTVDB ID is missing for this series.'
    );
  }

  let series: (SonarrSeries & { id: number }) | null;
  try {
    series = await findSonarrLibrarySeries(sonarr, tvdbId);
  } catch (error) {
    throw mapArrLookupFailure(error, 'Sonarr');
  }

  if (!series) {
    throw new InteractiveSearchServiceError(
      404,
      'not_in_arr',
      'This series is not available in Sonarr.'
    );
  }

  let episodes: EpisodeResult[];
  try {
    episodes = await sonarr.getEpisodes(series.id);
  } catch (error) {
    throw mapArrLookupFailure(error, 'Sonarr');
  }

  const settings = getSettings();
  const seasons = buildExistingTitleSeasons(
    series,
    episodes,
    settings.main.enableSpecialEpisodes
  );
  const requestRepository = getRepository(MediaRequest);
  const activeRequests = await requestRepository
    .createQueryBuilder('request')
    .leftJoin('request.media', 'media')
    .leftJoinAndSelect('request.seasons', 'seasons')
    .where('media.tmdbId = :tmdbId', { tmdbId: input.mediaId })
    .andWhere('media.mediaType = :mediaType', { mediaType: MediaType.TV })
    .andWhere('request.is4k = :is4k', { is4k })
    .andWhere('request.status NOT IN (:...statuses)', {
      statuses: [MediaRequestStatus.DECLINED, MediaRequestStatus.COMPLETED],
    })
    .getMany();
  const requestedSeasons = sortUniqueSeasons(
    activeRequests.flatMap((request) =>
      (request.seasons ?? []).map((season) => season.seasonNumber)
    )
  );

  let title = series.title || '';
  if (!title) {
    const show = await getShow();
    title = show.name || '';
  }

  const target: InteractiveSearchTarget = {
    mediaType: MediaType.TV,
    tmdbId: input.mediaId,
    tvdbId,
    title,
    is4k,
    serverId: sonarrService.id,
    serverName: sonarrService.name,
    arrType: 'sonarr',
    arrItemId: series.id,
    createdByFlow: false,
    canRollback: false,
    rollbackBlockReason: 'existing_title',
    requestedSeasons,
    seasons,
  };

  const session = interactiveSearchSessionStore.createSession({
    userId: user.id,
    mode: 'existing',
    target,
    requestedSeasons,
  });

  return { sessionId: session.id, target };
};

export const searchReleases = async (
  sessionId: string,
  user: User,
  options: { seasonNumber?: number; refresh?: boolean } = {}
): Promise<InteractiveSearchReleasesResponse> => {
  const session = loadAuthorizedSession(sessionId, user);
  const mediaType = session.target.mediaType;
  let seasonNumber: number | null = null;

  if (mediaType === MediaType.TV) {
    if (
      typeof options.seasonNumber !== 'number' ||
      !Number.isInteger(options.seasonNumber) ||
      options.seasonNumber < 0
    ) {
      throw new InteractiveSearchServiceError(
        400,
        'invalid_season',
        'A valid season number is required.'
      );
    }
    seasonNumber = options.seasonNumber;
    if (!getAllowedSeasons(session).includes(seasonNumber)) {
      throw new InteractiveSearchServiceError(
        409,
        'season_not_in_request',
        `Season ${seasonNumber} is not available in this session.`
      );
    }
  }

  const scope = getScopeKey(seasonNumber);

  if (options.refresh !== true) {
    const cached = interactiveSearchSessionStore.getCachedResult(
      session,
      scope
    );
    if (cached) {
      return buildReleaseResponse(session, seasonNumber, cached);
    }
  }

  const existingInFlight = interactiveSearchSessionStore.getInFlight(
    session,
    scope
  );
  if (existingInFlight) {
    try {
      const result = (await existingInFlight.promise) as StoredSearchResult;
      return buildReleaseResponse(session, seasonNumber, result);
    } catch (error) {
      throw mapSearchArrFailure(error, session.id);
    }
  }

  const releaseSlot = tryAcquireSearchSlot(
    user.id,
    session.target.mediaType,
    session.target.serverId
  );
  if (!releaseSlot) {
    throw new InteractiveSearchServiceError(
      429,
      'rate_limited',
      'Too many searches are running. Please try again shortly.',
      5
    );
  }

  try {
    const result = await interactiveSearchSessionStore.runSingleFlight(
      session.id,
      scope,
      async (signal) => {
        if (mediaType === MediaType.MOVIE) {
          return fetchMovieReleases(session, signal);
        }
        return fetchTvReleases(session, seasonNumber as number, signal);
      }
    );

    return buildReleaseResponse(session, seasonNumber, result);
  } catch (error) {
    throw mapSearchArrFailure(error, session.id);
  } finally {
    releaseSlot();
  }
};

interface ValidatedGrabBody {
  selections: { releaseId: string; seasonNumber?: number }[];
  fillRemaining: boolean;
}

const validateGrabBody = (
  rawBody: unknown,
  mediaType: MediaType
): ValidatedGrabBody => {
  if (!isRecord(rawBody)) {
    throw new InteractiveSearchServiceError(
      400,
      'invalid_body',
      'Request body must be an object.'
    );
  }

  if (!Array.isArray(rawBody.selections)) {
    throw new InteractiveSearchServiceError(
      400,
      'invalid_body',
      'selections must be an array.'
    );
  }

  if (
    rawBody.fillRemaining !== undefined &&
    typeof rawBody.fillRemaining !== 'boolean'
  ) {
    throw new InteractiveSearchServiceError(
      400,
      'invalid_body',
      'fillRemaining must be a boolean.'
    );
  }

  const selections = rawBody.selections.map((rawSelection) => {
    if (!isRecord(rawSelection)) {
      throw new InteractiveSearchServiceError(
        400,
        'invalid_body',
        'Each selection must be an object.'
      );
    }

    if (
      typeof rawSelection.releaseId !== 'string' ||
      rawSelection.releaseId.length === 0
    ) {
      throw new InteractiveSearchServiceError(
        400,
        'invalid_body',
        'Each selection requires a release ID.'
      );
    }

    if (mediaType === MediaType.MOVIE) {
      return { releaseId: rawSelection.releaseId };
    }

    if (
      typeof rawSelection.seasonNumber !== 'number' ||
      !Number.isInteger(rawSelection.seasonNumber) ||
      rawSelection.seasonNumber < 0
    ) {
      throw new InteractiveSearchServiceError(
        400,
        'invalid_season',
        'A valid season number is required for TV selections.'
      );
    }

    return {
      releaseId: rawSelection.releaseId,
      seasonNumber: rawSelection.seasonNumber,
    };
  });

  return {
    selections,
    fillRemaining: rawBody.fillRemaining === true,
  };
};

const toCoverageReleaseInfo = (
  entry: StoredRawRelease,
  releaseId: string
): CoverageReleaseInfo => {
  const raw = entry.release;
  const rawSeasonNumber =
    typeof raw.seasonNumber === 'number'
      ? raw.seasonNumber
      : typeof raw.mappedSeasonNumber === 'number'
        ? raw.mappedSeasonNumber
        : entry.seasonNumber;

  return {
    releaseId,
    seasonNumber: rawSeasonNumber,
    fullSeason: raw.fullSeason === true,
    episodeNumbers: normalizeNumberArray(raw.episodeNumbers),
    mappedEpisodeNumbers: normalizeNumberArray(raw.mappedEpisodeNumbers),
  };
};

export const grabSelections = async (
  sessionId: string,
  user: User,
  rawBody: unknown
): Promise<InteractiveSearchGrabResponse> => {
  return interactiveSearchLock.dispatch(sessionLockKey(sessionId), async () => {
    const session = loadAuthorizedSession(sessionId, user);
    const target = session.target;
    const body = validateGrabBody(rawBody, target.mediaType);
    const isMovie = target.mediaType === MediaType.MOVIE;

    if (isMovie) {
      try {
        validateMovieSelections(body.selections);
      } catch (error) {
        if (error instanceof InteractiveSearchCoverageError) {
          throw new InteractiveSearchServiceError(
            400,
            error.code,
            error.message
          );
        }
        throw error;
      }
    } else if (body.selections.length === 0) {
      throw new InteractiveSearchServiceError(
        400,
        'invalid_body',
        'At least one release selection is required.'
      );
    }

    const allowedSeasons = isMovie ? [] : getAllowedSeasons(session);
    const seenReleaseIds = new Set<string>();

    for (const selection of body.selections) {
      if (seenReleaseIds.has(selection.releaseId)) {
        throw new InteractiveSearchServiceError(
          400,
          'invalid_body',
          'Duplicate release selection.'
        );
      }
      seenReleaseIds.add(selection.releaseId);

      if (!isMovie) {
        if (
          typeof selection.seasonNumber !== 'number' ||
          !Number.isInteger(selection.seasonNumber) ||
          selection.seasonNumber < 0
        ) {
          throw new InteractiveSearchServiceError(
            400,
            'invalid_season',
            'A valid season number is required for TV selections.'
          );
        }
        if (!allowedSeasons.includes(selection.seasonNumber)) {
          throw new InteractiveSearchServiceError(
            400,
            'season_not_in_request',
            `Season ${selection.seasonNumber} is not available in this session.`
          );
        }
      }
    }

    const rawEntries = new Map<string, StoredRawRelease>();
    for (const selection of body.selections) {
      const scope = getScopeKey(
        isMovie ? null : (selection.seasonNumber as number)
      );
      rawEntries.set(
        selection.releaseId,
        getCachedRawRelease(
          session,
          selection.releaseId,
          scope,
          isMovie ? null : (selection.seasonNumber as number)
        )
      );
    }

    let radarr: RadarrAPI | null = null;
    let sonarr: SonarrAPI | null = null;
    let allEpisodes: EpisodeResult[] = [];
    const episodesBySeason = new Map<number, EpisodeResult[]>();
    let coverageBySeason = new Map<number, SeasonCoverageResult>();

    if (isMovie) {
      const service = getServiceForTarget(session) as RadarrSettings;
      radarr = createRadarrClient(service);
    } else {
      const service = getServiceForTarget(session) as SonarrSettings;
      sonarr = createSonarrClient(service);
      try {
        allEpisodes = await sonarr.getEpisodes(target.arrItemId);
      } catch (error) {
        throw mapSearchArrFailure(error, session.id);
      }

      for (const episode of allEpisodes) {
        const seasonEpisodes = episodesBySeason.get(episode.seasonNumber) ?? [];
        seasonEpisodes.push(episode);
        episodesBySeason.set(episode.seasonNumber, seasonEpisodes);
      }
      for (const seasonEpisodes of episodesBySeason.values()) {
        seasonEpisodes.sort((a, b) => a.episodeNumber - b.episodeNumber);
      }

      const releaseInfos = new Map<string, CoverageReleaseInfo>();
      for (const selection of body.selections) {
        const entry = rawEntries.get(selection.releaseId) as StoredRawRelease;
        releaseInfos.set(
          selection.releaseId,
          toCoverageReleaseInfo(entry, selection.releaseId)
        );
      }

      const seasonEpisodeNumbers = new Map<number, number[]>();
      for (const seasonNumber of new Set(
        body.selections.map((selection) => selection.seasonNumber as number)
      )) {
        seasonEpisodeNumbers.set(
          seasonNumber,
          normalizeEpisodeNumbers(
            (episodesBySeason.get(seasonNumber) ?? []).map(
              (episode) => episode.episodeNumber
            )
          )
        );
      }

      try {
        const coverage = validateTvSelections({
          selections: body.selections,
          allowedSeasons,
          seasonEpisodes: seasonEpisodeNumbers,
          releases: releaseInfos,
        });
        coverageBySeason = new Map(
          coverage.map((season) => [season.seasonNumber, season])
        );
      } catch (error) {
        if (error instanceof InteractiveSearchCoverageError) {
          throw new InteractiveSearchServiceError(
            400,
            error.code,
            error.message
          );
        }
        throw error;
      }
    }

    const results: InteractiveSearchGrabResult[] = [];
    const selectionMeta: {
      releaseId: string;
      seasonNumber: number | null;
      success: boolean;
      coveredEpisodeNumbers: number[];
    }[] = [];

    for (const selection of body.selections) {
      const entry = rawEntries.get(selection.releaseId) as StoredRawRelease;
      const seasonNumber = isMovie ? null : (selection.seasonNumber as number);

      if (isMovie) {
        try {
          await radarr!.grabRelease(entry.release as unknown as RadarrRelease, {
            movieId: target.arrItemId,
            shouldOverride: true,
          });
          results.push({
            releaseId: selection.releaseId,
            seasonNumber: null,
            success: true,
          });
          selectionMeta.push({
            releaseId: selection.releaseId,
            seasonNumber: null,
            success: true,
            coveredEpisodeNumbers: [],
          });
        } catch (error) {
          results.push({
            releaseId: selection.releaseId,
            seasonNumber: null,
            success: false,
            error: toGrabError(error, 'Radarr'),
          });
          selectionMeta.push({
            releaseId: selection.releaseId,
            seasonNumber: null,
            success: false,
            coveredEpisodeNumbers: [],
          });
        }
        continue;
      }

      const seasonCoverage = coverageBySeason.get(
        seasonNumber as number
      ) as SeasonCoverageResult;
      const coveredEpisodeNumbers = getCoveredEpisodeNumbersForRelease(
        seasonCoverage,
        selection.releaseId
      );
      const coveredSet = new Set(coveredEpisodeNumbers);
      const seasonEpisodes = episodesBySeason.get(seasonNumber as number) ?? [];
      let episodeIds = seasonEpisodes
        .filter((episode) => coveredSet.has(episode.episodeNumber))
        .map((episode) => episode.id);

      if (episodeIds.length === 0) {
        const raw = entry.release;
        const mappedInfo = Array.isArray(raw.mappedEpisodeInfo)
          ? raw.mappedEpisodeInfo
          : [];
        const fallbackIds = mappedInfo
          .filter((info): info is Record<string, unknown> => isRecord(info))
          .filter((info) => {
            const infoSeason = toFiniteNumber(info.seasonNumber);
            if (infoSeason !== undefined && infoSeason !== seasonNumber) {
              return false;
            }
            const infoEpisode = toFiniteNumber(info.episodeNumber);
            if (
              infoEpisode !== undefined &&
              coveredSet.size > 0 &&
              !coveredSet.has(infoEpisode)
            ) {
              return false;
            }
            return true;
          })
          .map((info) => toFiniteNumber(info.id))
          .filter((id): id is number => id !== undefined);
        episodeIds = [...new Set(fallbackIds)];
      }

      if (episodeIds.length === 0) {
        results.push({
          releaseId: selection.releaseId,
          seasonNumber: seasonNumber as number,
          success: false,
          error: {
            code: 'grab_failed',
            message: 'No episodes were found for the selected release.',
            retryable: true,
          },
        });
        selectionMeta.push({
          releaseId: selection.releaseId,
          seasonNumber: seasonNumber as number,
          success: false,
          coveredEpisodeNumbers,
        });
        continue;
      }

      try {
        await sonarr!.grabRelease(entry.release as unknown as SonarrRelease, {
          seriesId: target.arrItemId,
          episodeIds,
          shouldOverride: true,
        });
        results.push({
          releaseId: selection.releaseId,
          seasonNumber: seasonNumber as number,
          success: true,
        });
        selectionMeta.push({
          releaseId: selection.releaseId,
          seasonNumber: seasonNumber as number,
          success: true,
          coveredEpisodeNumbers,
        });
      } catch (error) {
        results.push({
          releaseId: selection.releaseId,
          seasonNumber: seasonNumber as number,
          success: false,
          error: toGrabError(error, 'Sonarr'),
        });
        selectionMeta.push({
          releaseId: selection.releaseId,
          seasonNumber: seasonNumber as number,
          success: false,
          coveredEpisodeNumbers,
        });
      }
    }

    const freeze: InteractiveSearchGrabFreeze = {
      movieMonitored: null,
      episodes: [],
      errors: [],
    };

    if (isMovie) {
      if (results[0]?.success) {
        try {
          await radarr!.setMovieMonitored(target.arrItemId, false);
          freeze.movieMonitored = false;
        } catch (error) {
          freeze.errors.push(
            describeOperationError('Failed to update movie monitoring', error)
          );
        }
      }
    } else {
      const successfulBySeason = new Map<
        number,
        { coveredEpisodeNumbers: number[] }[]
      >();
      for (const meta of selectionMeta) {
        if (
          !meta.success ||
          meta.seasonNumber === null ||
          meta.seasonNumber === undefined
        ) {
          continue;
        }
        const entries = successfulBySeason.get(meta.seasonNumber) ?? [];
        entries.push({
          coveredEpisodeNumbers: meta.coveredEpisodeNumbers,
        });
        successfulBySeason.set(meta.seasonNumber, entries);
      }

      for (const [seasonNumber, metas] of [
        ...successfulBySeason.entries(),
      ].sort((a, b) => a[0] - b[0])) {
        const covered = new Set<number>();
        for (const meta of metas) {
          for (const episodeNumber of meta.coveredEpisodeNumbers) {
            covered.add(episodeNumber);
          }
        }
        const seasonEpisodes = episodesBySeason.get(seasonNumber) ?? [];
        const matchedEpisodes = seasonEpisodes.filter((episode) =>
          covered.has(episode.episodeNumber)
        );
        const episodeIds = matchedEpisodes.map((episode) => episode.id);

        if (episodeIds.length === 0) {
          freeze.errors.push(
            `No episodes were found to update monitoring for season ${seasonNumber}.`
          );
          continue;
        }

        try {
          await sonarr!.setEpisodesMonitored(episodeIds, false);
          const episodeNumbers = normalizeEpisodeNumbers(
            matchedEpisodes.map((episode) => episode.episodeNumber)
          );
          freeze.episodes.push({
            seasonNumber,
            episodeNumbers,
            monitored: false,
          });
          interactiveSearchSessionStore.recordFrozenEpisodes(
            session,
            seasonNumber,
            episodeNumbers
          );
        } catch (error) {
          freeze.errors.push(
            describeOperationError(
              `Failed to update episode monitoring for season ${seasonNumber}`,
              error
            )
          );
        }
      }
    }

    const fillRemaining: InteractiveSearchFillResult = {
      requested: false,
      seasons: [],
    };

    if (!isMovie && body.fillRemaining) {
      fillRemaining.requested = true;
      const selectedSeasonNumbers = sortUniqueSeasons(
        body.selections.map((selection) => selection.seasonNumber as number)
      );

      for (const seasonNumber of selectedSeasonNumbers) {
        const seasonCoverage = coverageBySeason.get(seasonNumber);
        const missingEpisodeNumbers = [
          ...(seasonCoverage?.missingEpisodeNumbers ?? []),
        ].sort((a, b) => a - b);
        const seasonResults = results.filter(
          (result) => result.seasonNumber === seasonNumber
        );
        const hasFailure = seasonResults.some((result) => !result.success);

        if (hasFailure) {
          fillRemaining.seasons.push({
            seasonNumber,
            missingEpisodeNumbers,
            searchTriggered: false,
            error:
              'Not all selections in this season were grabbed; fill remaining skipped.',
          });
          continue;
        }

        if (
          interactiveSearchSessionStore.isScopeTruncated(
            session,
            getScopeKey(seasonNumber)
          )
        ) {
          fillRemaining.seasons.push({
            seasonNumber,
            missingEpisodeNumbers,
            searchTriggered: false,
            error:
              'Release list was truncated; fill remaining was skipped to avoid incomplete coverage.',
          });
          continue;
        }

        if (missingEpisodeNumbers.length === 0) {
          fillRemaining.seasons.push({
            seasonNumber,
            missingEpisodeNumbers: [],
            searchTriggered: false,
            error: null,
          });
          continue;
        }

        const seasonEpisodes = episodesBySeason.get(seasonNumber) ?? [];
        const missingSet = new Set(missingEpisodeNumbers);
        const missingEpisodeIds = seasonEpisodes
          .filter((episode) => missingSet.has(episode.episodeNumber))
          .map((episode) => episode.id);

        if (missingEpisodeIds.length === 0) {
          fillRemaining.seasons.push({
            seasonNumber,
            missingEpisodeNumbers,
            searchTriggered: false,
            error: `No episodes were found to fill for season ${seasonNumber}.`,
          });
          continue;
        }

        try {
          await sonarr!.setEpisodesMonitored(missingEpisodeIds, true);
          await sonarr!.searchEpisodes(missingEpisodeIds);
          fillRemaining.seasons.push({
            seasonNumber,
            missingEpisodeNumbers,
            searchTriggered: true,
            error: null,
          });
        } catch (error) {
          fillRemaining.seasons.push({
            seasonNumber,
            missingEpisodeNumbers,
            searchTriggered: false,
            error: describeOperationError(
              `Failed to fill remaining episodes for season ${seasonNumber}`,
              error
            ),
          });
        }
      }
    }

    const successCount = results.filter((result) => result.success).length;
    const allGrabsSucceeded = successCount === results.length;
    const hasFollowUpErrors =
      freeze.errors.length > 0 ||
      fillRemaining.seasons.some((season) => Boolean(season.error));
    const status =
      successCount === 0
        ? 'failed'
        : !allGrabsSucceeded || hasFollowUpErrors
          ? 'partial'
          : 'success';
    const message =
      status === 'success'
        ? 'Selections grabbed.'
        : status === 'failed'
          ? 'No selections could be grabbed. Your selections are kept for retry.'
          : allGrabsSucceeded
            ? 'Selections grabbed, but some follow-up actions failed. Your selections are kept for retry.'
            : 'Some selections could not be grabbed. Your selections are kept for retry.';

    const response: InteractiveSearchGrabResponse = {
      status,
      results,
      freeze,
      fillRemaining,
      message,
    };

    if (status === 'success') {
      interactiveSearchSessionStore.deleteSession(session.id);
      if (session.requestId != null) {
        clearInteractiveRequest(session.requestId);
      }
    }

    return response;
  });
};

export const useProfileSettings = async (
  sessionId: string,
  user: User,
  rawBody: unknown
): Promise<InteractiveSearchUseProfileResponse> => {
  return interactiveSearchLock.dispatch(sessionLockKey(sessionId), async () => {
    const session = loadAuthorizedSession(sessionId, user);
    const target = session.target;

    if (rawBody !== undefined && rawBody !== null && !isRecord(rawBody)) {
      throw new InteractiveSearchServiceError(
        400,
        'invalid_body',
        'Request body must be an object.'
      );
    }
    const body = (rawBody ?? {}) as Record<string, unknown>;

    const errors: string[] = [];
    const monitored: InteractiveSearchUseProfileResponse['monitored'] = {
      movie: false,
      seasons: [],
      episodes: [],
    };
    const searches: InteractiveSearchUseProfileResponse['searches'] = {
      movie: null,
      seasons: [],
    };

    let selectedSeasons: number[] = [];

    if (target.mediaType === MediaType.TV) {
      const allowed = getAllowedSeasons(session);
      const allowedSet = new Set(allowed);
      const defaultSeasons =
        session.mode === 'new'
          ? sortUniqueSeasons(
              session.requestedSeasons && session.requestedSeasons.length > 0
                ? session.requestedSeasons
                : target.requestedSeasons && target.requestedSeasons.length > 0
                  ? target.requestedSeasons
                  : []
            )
          : sortUniqueSeasons(
              (target.seasons ?? [])
                .filter(
                  (season) =>
                    season.seasonNumber !== 0 && season.episodeCount > 0
                )
                .map((season) => season.seasonNumber)
            );

      if (body.seasons !== undefined) {
        if (!Array.isArray(body.seasons) || body.seasons.length === 0) {
          throw new InteractiveSearchServiceError(
            400,
            'invalid_season',
            'seasons must be a non-empty array of valid season numbers.'
          );
        }

        for (const season of body.seasons) {
          if (
            typeof season !== 'number' ||
            !Number.isInteger(season) ||
            season < 0
          ) {
            throw new InteractiveSearchServiceError(
              400,
              'invalid_season',
              'seasons must contain valid season numbers.'
            );
          }
        }

        selectedSeasons = sortUniqueSeasons(body.seasons as number[]);
        const invalidSeason = selectedSeasons.find(
          (seasonNumber) => !allowedSet.has(seasonNumber)
        );
        if (invalidSeason !== undefined) {
          throw new InteractiveSearchServiceError(
            409,
            'season_not_in_request',
            `Season ${invalidSeason} is not available in this session.`
          );
        }
      } else {
        selectedSeasons = defaultSeasons.filter((seasonNumber) =>
          allowedSet.has(seasonNumber)
        );
      }
    }

    if (target.mediaType === MediaType.MOVIE) {
      const service = getServiceForTarget(session) as RadarrSettings;
      const radarr = createRadarrClient(service);

      try {
        await radarr.setMovieMonitored(target.arrItemId, true);
        monitored.movie = true;
      } catch (error) {
        errors.push(
          describeOperationError('Failed to update movie monitoring', error)
        );
      }

      try {
        await radarr.searchMovie(target.arrItemId, true);
        searches.movie = true;
      } catch (error) {
        searches.movie = false;
        errors.push(
          describeOperationError('Failed to start movie search', error)
        );
      }

      const success =
        errors.length === 0 &&
        monitored.movie === true &&
        searches.movie === true;
      const response: InteractiveSearchUseProfileResponse = {
        success,
        monitored,
        searches,
        errors,
      };

      if (success) {
        interactiveSearchSessionStore.deleteSession(session.id);
        if (session.requestId != null) {
          clearInteractiveRequest(session.requestId);
        }
      }

      return response;
    }

    const service = getServiceForTarget(session) as SonarrSettings;
    const sonarr = createSonarrClient(service);
    let episodes: EpisodeResult[];
    try {
      episodes = await sonarr.getEpisodes(target.arrItemId);
    } catch (error) {
      throw mapSearchArrFailure(error, session.id);
    }

    try {
      await sonarr.setSeriesMonitored(target.arrItemId, true);
    } catch (error) {
      errors.push(
        describeOperationError('Failed to update series monitoring', error)
      );
    }

    try {
      await sonarr.setSeasonsMonitored(target.arrItemId, selectedSeasons, true);
      monitored.seasons = [...selectedSeasons];
    } catch (error) {
      errors.push(
        describeOperationError('Failed to update season monitoring', error)
      );
    }

    const frozenEpisodeNumbersBySeason = new Map<number, Set<number>>();
    for (const seasonNumber of selectedSeasons) {
      const frozenEpisodes = interactiveSearchSessionStore.getFrozenEpisodes(
        session,
        seasonNumber
      );
      if (frozenEpisodes.length > 0) {
        frozenEpisodeNumbersBySeason.set(seasonNumber, new Set(frozenEpisodes));
      }
    }
    const episodesToRestore = episodes.filter((episode) => {
      const frozenEpisodes = frozenEpisodeNumbersBySeason.get(
        episode.seasonNumber
      );
      return Boolean(frozenEpisodes?.has(episode.episodeNumber));
    });

    if (episodesToRestore.length > 0) {
      try {
        await sonarr.setEpisodesMonitored(
          episodesToRestore.map((episode) => episode.id),
          true
        );
        monitored.episodes = normalizeEpisodeNumbers(
          episodesToRestore.map((episode) => episode.episodeNumber)
        );
      } catch (error) {
        errors.push(
          describeOperationError('Failed to restore episode monitoring', error)
        );
      }
    }

    for (const seasonNumber of selectedSeasons) {
      try {
        await sonarr.searchSeason(target.arrItemId, seasonNumber);
        searches.seasons.push({
          seasonNumber,
          triggered: true,
          error: null,
        });
      } catch (error) {
        const errorMessage = describeOperationError(
          `Failed to start search for season ${seasonNumber}`,
          error
        );
        errors.push(errorMessage);
        searches.seasons.push({
          seasonNumber,
          triggered: false,
          error: errorMessage,
        });
      }
    }

    const success =
      errors.length === 0 &&
      searches.seasons.every((season) => season.triggered);
    const response: InteractiveSearchUseProfileResponse = {
      success,
      monitored,
      searches,
      errors,
    };

    if (success) {
      interactiveSearchSessionStore.deleteSession(session.id);
      if (session.requestId != null) {
        clearInteractiveRequest(session.requestId);
      }
    }

    return response;
  });
};

const cleanupRollbackSession = (session: InteractiveSearchSession): void => {
  interactiveSearchSessionStore.deleteSession(session.id);
  if (session.requestId != null) {
    clearInteractiveRequest(session.requestId);
  }
};

const blockedRollback = (
  session: InteractiveSearchSession,
  reason: string,
  message: string
): InteractiveSearchRollbackResponse => {
  cleanupRollbackSession(session);
  return {
    rolledBack: false,
    reason,
    keptTitle: true,
    deletedRequest: false,
    removedFromArr: false,
    message,
  };
};

export const rollbackSession = async (
  sessionId: string,
  user: User
): Promise<InteractiveSearchRollbackResponse> => {
  return interactiveSearchLock.dispatch(sessionLockKey(sessionId), async () => {
    const session = loadAuthorizedSession(sessionId, user);
    const target = session.target;
    const isMovie = target.mediaType === MediaType.MOVIE;

    if (session.mode === 'existing' || !target.createdByFlow) {
      const reason =
        session.mode === 'existing' ? 'existing_title' : 'not_created_by_flow';
      const message =
        session.mode === 'existing'
          ? 'This title already existed in Radarr or Sonarr, so no rollback was performed.'
          : 'This title was not created by this flow, so the title and request were kept.';
      return blockedRollback(session, reason, message);
    }

    const service = getExistingTargetService(session);
    const radarr = isMovie
      ? createRadarrClient(service as RadarrSettings)
      : null;
    const sonarr = isMovie
      ? null
      : createSonarrClient(service as SonarrSettings);
    const apiName = isMovie ? 'Radarr' : 'Sonarr';
    let arrAlreadyRemoved = false;

    if (isMovie) {
      try {
        const movie = await radarr!.getMovie({
          id: target.arrItemId,
        });
        if (movie?.hasFile) {
          return blockedRollback(
            session,
            'has_file',
            'The title already has a file, so the request and title were kept.'
          );
        }
      } catch (error) {
        if (isNotFoundError(error)) {
          arrAlreadyRemoved = true;
        } else {
          throw mapRollbackCheckFailure(error, 'Radarr');
        }
      }
    } else {
      let episodes: EpisodeResult[] = [];
      try {
        episodes = await sonarr!.getEpisodes(target.arrItemId);
      } catch (error) {
        if (isNotFoundError(error)) {
          arrAlreadyRemoved = true;
        } else {
          throw mapRollbackCheckFailure(error, 'Sonarr');
        }
      }
      if (episodes.some((episode) => episode.hasFile)) {
        return blockedRollback(
          session,
          'has_file',
          'The title already has an episode file, so the request and title were kept.'
        );
      }
    }

    let queue: QueueItem[] = [];
    try {
      queue = isMovie ? await radarr!.getQueue() : await sonarr!.getQueue();
    } catch (error) {
      throw mapRollbackCheckFailure(error, apiName);
    }

    const hasActiveDownload = Array.isArray(queue)
      ? queue.some((item) =>
          isMovie
            ? item.movieId === target.arrItemId
            : item.seriesId === target.arrItemId
        )
      : false;

    if (hasActiveDownload) {
      return blockedRollback(
        session,
        'active_download',
        'A download is already active for this title, so the request and title were kept.'
      );
    }

    const requestRepository = getRepository(MediaRequest);
    const requestId = session.requestId;
    const request =
      requestId == null
        ? null
        : await requestRepository.findOne({
            where: { id: requestId },
            relations: { media: true, seasons: true },
          });

    if (!request) {
      return blockedRollback(
        session,
        'request_missing',
        'The Seerr request no longer exists, so rollback was not performed.'
      );
    }

    if (
      request.status !== MediaRequestStatus.PENDING &&
      request.status !== MediaRequestStatus.APPROVED
    ) {
      return blockedRollback(
        session,
        'request_not_active',
        'The request is no longer active, so the request and title were kept.'
      );
    }

    const otherRequestCount = await requestRepository
      .createQueryBuilder('request')
      .leftJoin('request.media', 'media')
      .where('request.id != :requestId', { requestId: request.id })
      .andWhere('request.is4k = :is4k', { is4k: target.is4k })
      .andWhere('request.status != :declined', {
        declined: MediaRequestStatus.DECLINED,
      })
      .andWhere('media.tmdbId = :tmdbId', {
        tmdbId: target.tmdbId,
      })
      .andWhere('media.mediaType = :mediaType', {
        mediaType: target.mediaType,
      })
      .getCount();

    if (otherRequestCount > 0) {
      return blockedRollback(
        session,
        'other_requests',
        'Another request exists for this title, so the request and title were kept.'
      );
    }

    if (!arrAlreadyRemoved) {
      try {
        if (isMovie) {
          await radarr!.removeMovieById(target.arrItemId, {
            deleteFiles: false,
            addImportExclusion: false,
          });
        } else {
          await sonarr!.removeSeriesById(target.arrItemId, {
            deleteFiles: false,
            addImportExclusion: false,
          });
        }
      } catch (error) {
        interactiveSearchSessionStore.abortSessionSearches(session.id);
        return {
          rolledBack: false,
          reason: 'arr_removal_failed',
          keptTitle: true,
          deletedRequest: false,
          removedFromArr: false,
          message: describeOperationError(
            `The title could not be removed from ${apiName}`,
            error
          ),
        };
      }
    }

    try {
      await requestRepository.remove(request);
    } catch {
      interactiveSearchSessionStore.abortSessionSearches(session.id);
      return {
        rolledBack: false,
        reason: 'request_deletion_failed',
        keptTitle: false,
        deletedRequest: false,
        removedFromArr: true,
        message:
          'The title was removed from Radarr or Sonarr, but the Seerr request could not be deleted. Retry to finish cleanup.',
      };
    }

    cleanupRollbackSession(session);
    return {
      rolledBack: true,
      reason: null,
      keptTitle: false,
      deletedRequest: true,
      removedFromArr: true,
    };
  });
};
