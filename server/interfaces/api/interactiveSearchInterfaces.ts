import type { MediaType } from '@server/constants/media';
import type { MediaRequest } from '@server/entity/MediaRequest';
import type { NonFunctionProperties } from './common';

export interface InteractiveSearchCreateRequest {
  mediaType: MediaType;
  mediaId: number;
  tvdbId?: number;
  seasons?: number[];
  is4k?: boolean;
  serverId?: number;
  profileId?: number;
  profileName?: string;
  rootFolder?: string;
  languageProfileId?: number;
  userId?: number;
  tags?: number[];
  ignoreQuota?: boolean;
}

export type InteractiveSearchArrType = 'radarr' | 'sonarr';

export type InteractiveSearchMode = 'new' | 'existing';

export interface InteractiveSearchSeasonTarget {
  seasonNumber: number;
  episodeCount: number;
  monitored: boolean;
  hasFile?: boolean;
}

export interface InteractiveSearchTarget {
  mediaType: MediaType;
  tmdbId: number;
  tvdbId: number | null;
  title: string;
  is4k: boolean;
  serverId: number;
  serverName: string;
  arrType: InteractiveSearchArrType;
  arrItemId: number;
  createdByFlow: boolean;
  canRollback: boolean;
  rollbackBlockReason: string | null;
  requestedSeasons: number[] | null;
  seasons: InteractiveSearchSeasonTarget[] | null;
  hasFile?: boolean;
}

export interface InteractiveSearchCreateResponse {
  sessionId: string;
  request: NonFunctionProperties<MediaRequest>;
  target: InteractiveSearchTarget;
}

export interface InteractiveSearchTargetResponse {
  sessionId: string;
  target: InteractiveSearchTarget;
}

export interface InteractiveSearchQuality {
  name: string;
  resolution: number;
  source: string;
}

export interface InteractiveSearchLanguage {
  id: number;
  name: string;
}

export interface InteractiveSearchRelease {
  id: string;
  title: string;
  quality: InteractiveSearchQuality;
  languages: InteractiveSearchLanguage[];
  size: number;
  ageHours: number;
  releaseGroup: string;
  protocol: string;
  seeders?: number | null;
  leechers?: number | null;
  customFormatScore: number;
  indexer: string;
  rejected: boolean;
  rejections: string[];
  seasonNumber?: number | null;
  fullSeason?: boolean;
  episodeNumbers?: number[];
  absoluteEpisodeNumbers?: number[];
  episodeCount?: number;
  isPartialSeason?: boolean;
}

export interface InteractiveSearchEpisodeInfo {
  episodeNumber: number;
  monitored: boolean;
  hasFile: boolean;
}

export interface InteractiveSearchReleasesResponse {
  sessionId: string;
  mediaType: MediaType;
  seasonNumber: number | null;
  fetchedAt: string;
  totalResults: number;
  truncated: boolean;
  episodes: InteractiveSearchEpisodeInfo[];
  releases: InteractiveSearchRelease[];
}

export interface InteractiveSearchSelection {
  releaseId: string;
  seasonNumber?: number;
}

export interface InteractiveSearchGrabRequest {
  selections: InteractiveSearchSelection[];
  fillRemaining?: boolean;
}

export interface InteractiveSearchGrabError {
  code: string;
  message: string;
  retryable: boolean;
}

export interface InteractiveSearchGrabResult {
  releaseId: string;
  seasonNumber: number | null;
  success: boolean;
  error?: InteractiveSearchGrabError;
}

export interface InteractiveSearchGrabFreeze {
  movieMonitored: boolean | null;
  episodes: {
    seasonNumber: number;
    episodeNumbers: number[];
    monitored: boolean;
  }[];
  errors: string[];
}

export interface InteractiveSearchFillSeason {
  seasonNumber: number;
  missingEpisodeNumbers: number[];
  searchTriggered: boolean;
  error: string | null;
}

export interface InteractiveSearchFillResult {
  requested: boolean;
  seasons: InteractiveSearchFillSeason[];
}

export interface InteractiveSearchGrabResponse {
  status: 'success' | 'partial' | 'failed';
  results: InteractiveSearchGrabResult[];
  freeze: InteractiveSearchGrabFreeze;
  fillRemaining: InteractiveSearchFillResult;
  message: string;
}

export interface InteractiveSearchUseProfileRequest {
  seasons?: number[];
}

export interface InteractiveSearchUseProfileResponse {
  success: boolean;
  monitored: {
    movie: boolean;
    seasons: number[];
    episodes: number[];
  };
  searches: {
    movie: boolean | null;
    seasons: {
      seasonNumber: number;
      triggered: boolean;
      error: string | null;
    }[];
  };
  errors: string[];
}

export interface InteractiveSearchRollbackResponse {
  rolledBack: boolean;
  reason: string | null;
  keptTitle: boolean;
  deletedRequest: boolean;
  removedFromArr: boolean;
  message?: string;
}

export interface InteractiveSearchErrorResponse {
  message: string;
  code: string;
}

export type InteractiveSearchErrorCode =
  | 'missing_permission'
  | 'not_auto_approved'
  | 'invalid_body'
  | 'invalid_season'
  | 'season_not_in_request'
  | 'request_failed'
  | 'quota_exceeded'
  | 'duplicate_request'
  | 'blocklisted'
  | 'not_in_arr'
  | 'tvdb_id_missing'
  | 'arr_conflict'
  | 'release_expired'
  | 'release_cache_expired'
  | 'overlapping_selections'
  | 'multiple_movie_selections'
  | 'grab_failed'
  | 'arr_auth_failed'
  | 'arr_timeout'
  | 'arr_unreachable'
  | 'rate_limited'
  | 'rollback_failed'
  | 'session_expired'
  | 'no_seasons_available'
  | 'unknown_error';
