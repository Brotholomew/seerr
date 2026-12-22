import ExternalAPI from '@server/api/externalapi';
import type { AvailableCacheIds } from '@server/lib/cache';
import cacheManager from '@server/lib/cache';
import { getSettings, type DVRSettings } from '@server/lib/settings';

export type ArrApiErrorCode =
  | 'release_cache_expired'
  | 'arr_timeout'
  | 'arr_auth_failed'
  | 'arr_unreachable'
  | 'arr_error';

export class ArrApiError extends Error {
  public readonly code: ArrApiErrorCode;
  public readonly status?: number;
  public readonly retryable?: boolean;

  constructor(
    code: ArrApiErrorCode,
    message: string,
    options?: { status?: number; retryable?: boolean; cause?: unknown }
  ) {
    super(
      message,
      options?.cause !== undefined ? { cause: options.cause } : undefined
    );
    this.name = 'ArrApiError';
    this.code = code;
    this.status = options?.status;
    this.retryable = options?.retryable;
  }
}

/**
 * Release searches can take minutes when an indexer relies on a solver such as
 * FlareSolverr. Keep this timeout scoped to release/grab requests so the global
 * apiRequestTimeout configuration remains untouched.
 */
export const RELEASE_SEARCH_TIMEOUT_MS = 180_000;

interface ArrErrorLike {
  code?: unknown;
  name?: unknown;
  message?: unknown;
  isAxiosError?: unknown;
  request?: unknown;
  config?: unknown;
  response?: {
    status?: unknown;
    data?: unknown;
  };
}

const RELEASE_CACHE_ERROR_PATTERN =
  /requested release in cache|try searching again/i;

function isTimeoutOrAbort(error: ArrErrorLike): boolean {
  const code = typeof error.code === 'string' ? error.code : '';
  const name = typeof error.name === 'string' ? error.name : '';
  const message = typeof error.message === 'string' ? error.message : '';

  if (
    [
      'ECONNABORTED',
      'ETIMEDOUT',
      'ERR_CANCELED',
      'ERR_TIMEOUT',
      'ABORT_ERR',
    ].includes(code)
  ) {
    return true;
  }

  if (
    name === 'AbortError' ||
    name === 'CanceledError' ||
    name === 'TimeoutError'
  ) {
    return true;
  }

  if (
    typeof DOMException !== 'undefined' &&
    error instanceof DOMException &&
    error.name === 'AbortError'
  ) {
    return true;
  }

  return !error.response && /timeout|aborted|canceled/i.test(message);
}

function isReleaseCacheError(data: unknown, error: ArrErrorLike): boolean {
  const texts: string[] = [];

  if (typeof data === 'string') {
    texts.push(data);
  } else if (data && typeof data === 'object') {
    for (const key of [
      'message',
      'errorMessage',
      'error',
      'title',
      'detail',
      'errors',
    ]) {
      const value = (data as Record<string, unknown>)[key];
      if (typeof value === 'string') {
        texts.push(value);
      } else if (Array.isArray(value)) {
        for (const item of value) {
          if (typeof item === 'string') {
            texts.push(item);
          }
        }
      }
    }
  }

  if (typeof error.message === 'string') {
    texts.push(error.message);
  }

  return texts.some((text) => RELEASE_CACHE_ERROR_PATTERN.test(text));
}

/**
 * Map an axios/network error to a sanitized ArrApiError. Messages never include
 * request URLs, credentials or API keys from the underlying axios config.
 */
export function mapArrApiError(
  error: unknown,
  apiName: string,
  action: string
): ArrApiError {
  if (error instanceof ArrApiError) {
    return error;
  }

  const err = (error && typeof error === 'object' ? error : {}) as ArrErrorLike;
  const status =
    typeof err.response?.status === 'number' ? err.response.status : undefined;

  if (isTimeoutOrAbort(err)) {
    return new ArrApiError(
      'arr_timeout',
      `[${apiName}] ${action}: request timed out.`,
      { status, retryable: true, cause: error }
    );
  }

  if (status === 401 || status === 403) {
    return new ArrApiError(
      'arr_auth_failed',
      `[${apiName}] ${action}: authentication failed.`,
      { status, retryable: false, cause: error }
    );
  }

  if (err.response) {
    if (
      status !== undefined &&
      [400, 404, 409].includes(status) &&
      isReleaseCacheError(err.response.data, err)
    ) {
      return new ArrApiError(
        'release_cache_expired',
        "Couldn't find requested release in cache; search again.",
        { status, retryable: true, cause: error }
      );
    }

    return new ArrApiError(
      'arr_error',
      status !== undefined
        ? `[${apiName}] ${action}: request failed with status ${status}.`
        : `[${apiName}] ${action}: request failed.`,
      { status, retryable: false, cause: error }
    );
  }

  const looksLikeAxiosError =
    err.isAxiosError === true ||
    Boolean(err.request) ||
    Boolean(err.config) ||
    (typeof err.code === 'string' && err.code.length > 0);

  if (looksLikeAxiosError) {
    return new ArrApiError(
      'arr_unreachable',
      `[${apiName}] ${action}: service unreachable.`,
      { retryable: true, cause: error }
    );
  }

  return new ArrApiError(
    'arr_error',
    `[${apiName}] ${action}: request failed.`,
    {
      retryable: false,
      cause: error,
    }
  );
}

export interface SystemStatus {
  version: string;
  buildTime: Date;
  isDebug: boolean;
  isProduction: boolean;
  isAdmin: boolean;
  isUserInteractive: boolean;
  startupPath: string;
  appData: string;
  osName: string;
  osVersion: string;
  isNetCore: boolean;
  isMono: boolean;
  isLinux: boolean;
  isOsx: boolean;
  isWindows: boolean;
  isDocker: boolean;
  mode: string;
  branch: string;
  authentication: string;
  sqliteVersion: string;
  migrationVersion: number;
  urlBase: string;
  runtimeVersion: string;
  runtimeName: string;
  startTime: Date;
  packageUpdateMechanism: string;
}

export interface RootFolder {
  id: number;
  path: string;
  freeSpace: number;
  totalSpace: number;
  unmappedFolders: {
    name: string;
    path: string;
  }[];
}

export interface QualityProfile {
  id: number;
  name: string;
}

export interface QueueItem {
  size: number;
  title: string;
  sizeleft: number;
  timeleft: string;
  estimatedCompletionTime: string;
  status: string;
  trackedDownloadStatus: string;
  trackedDownloadState: string;
  downloadId: string;
  protocol: string;
  downloadClient: string;
  indexer: string;
  id: number;
  movieId?: number;
  seriesId?: number;
  episodeId?: number;
  seasonNumber?: number;
}

export interface Tag {
  id: number;
  label: string;
}

interface QueueResponse<QueueItemAppendT> {
  page: number;
  pageSize: number;
  sortKey: string;
  sortDirection: string;
  totalRecords: number;
  records: (QueueItem & QueueItemAppendT)[];
}

class ServarrBase<QueueItemAppendT> extends ExternalAPI {
  static buildUrl(settings: DVRSettings, path?: string): string {
    return `${settings.useSsl ? 'https' : 'http'}://${settings.hostname}:${
      settings.port
    }${settings.baseUrl ?? ''}${path}`;
  }

  protected apiName: string;

  constructor({
    url,
    apiKey,
    cacheName,
    apiName,
  }: {
    url: string;
    apiKey: string;
    cacheName: AvailableCacheIds;
    apiName: string;
  }) {
    const timeout = getSettings().network.apiRequestTimeout;

    super(
      url,
      {
        apikey: apiKey,
      },
      {
        nodeCache: cacheManager.getCache(cacheName).data,
        timeout,
      }
    );

    this.apiName = apiName;
  }

  public getSystemStatus = async (): Promise<SystemStatus> => {
    try {
      const response = await this.axios.get<SystemStatus>('/system/status');

      return response.data;
    } catch (e) {
      throw new Error(
        `[${this.apiName}] Failed to retrieve system status: ${e.message}`,
        { cause: e }
      );
    }
  };

  public getProfiles = async (): Promise<QualityProfile[]> => {
    try {
      const data = await this.getRolling<QualityProfile[]>(
        `/qualityProfile`,
        undefined,
        3600
      );

      return data;
    } catch (e) {
      throw new Error(
        `[${this.apiName}] Failed to retrieve profiles: ${e.message}`,
        { cause: e }
      );
    }
  };

  public getRootFolders = async (): Promise<RootFolder[]> => {
    try {
      const data = await this.getRolling<RootFolder[]>(
        `/rootfolder`,
        undefined,
        3600
      );

      return data;
    } catch (e) {
      throw new Error(
        `[${this.apiName}] Failed to retrieve root folders: ${e.message}`,
        { cause: e }
      );
    }
  };

  public getQueue = async (): Promise<(QueueItem & QueueItemAppendT)[]> => {
    try {
      const response = await this.axios.get<QueueResponse<QueueItemAppendT>>(
        `/queue`,
        {
          params: {
            includeEpisode: true,
          },
        }
      );

      return response.data.records;
    } catch (e) {
      throw new Error(
        `[${this.apiName}] Failed to retrieve queue: ${e.message}`,
        { cause: e }
      );
    }
  };

  public getTags = async (): Promise<Tag[]> => {
    try {
      const response = await this.axios.get<Tag[]>(`/tag`);

      return response.data;
    } catch (e) {
      throw new Error(
        `[${this.apiName}] Failed to retrieve tags: ${e.message}`,
        { cause: e }
      );
    }
  };

  public createTag = async ({ label }: { label: string }): Promise<Tag> => {
    try {
      const response = await this.axios.post<Tag>(`/tag`, {
        label,
      });

      return response.data;
    } catch (e) {
      throw new Error(`[${this.apiName}] Failed to create tag: ${e.message}`, {
        cause: e,
      });
    }
  };

  public renameTag = async ({
    id,
    label,
  }: {
    id: number;
    label: string;
  }): Promise<Tag> => {
    try {
      const response = await this.axios.put<Tag>(`/tag/${id}`, {
        id,
        label,
      });

      return response.data;
    } catch (e) {
      throw new Error(`[${this.apiName}] Failed to rename tag: ${e.message}`, {
        cause: e,
      });
    }
  };

  async refreshMonitoredDownloads(): Promise<void> {
    await this.runCommand('RefreshMonitoredDownloads', {});
  }

  protected async runCommand(
    commandName: string,
    options: Record<string, unknown>
  ): Promise<void> {
    try {
      await this.axios.post(`/command`, {
        name: commandName,
        ...options,
      });
    } catch (e) {
      throw mapArrApiError(e, this.apiName, 'Failed to run command');
    }
  }
}

export default ServarrBase;
