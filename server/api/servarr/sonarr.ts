import logger from '@server/logger';
import type { AxiosResponse } from 'axios';
import ServarrBase, {
  ArrApiError,
  getArrApiErrorLogContext,
  mapArrApiError,
  RELEASE_SEARCH_TIMEOUT_MS,
} from './base';

export interface SonarrSeason {
  seasonNumber: number;
  monitored: boolean;
  statistics?: {
    previousAiring?: string;
    episodeFileCount: number;
    episodeCount: number;
    totalEpisodeCount: number;
    sizeOnDisk: number;
    percentOfEpisodes: number;
  };
}
export interface EpisodeResult {
  seriesId: number;
  episodeFileId: number;
  seasonNumber: number;
  episodeNumber: number;
  title: string;
  airDate: string;
  airDateUtc: string;
  overview: string;
  hasFile: boolean;
  monitored: boolean;
  absoluteEpisodeNumber: number;
  unverifiedSceneNumbering: boolean;
  id: number;
}

export interface SonarrSeries {
  title: string;
  sortTitle: string;
  seasonCount: number;
  status: string;
  overview: string;
  network: string;
  airTime: string;
  images: {
    coverType: string;
    url: string;
  }[];
  remotePoster: string;
  seasons: SonarrSeason[];
  year: number;
  path: string;
  profileId: number;
  languageProfileId: number;
  seasonFolder: boolean;
  monitored: boolean;
  monitorNewItems: 'all' | 'none';
  useSceneNumbering: boolean;
  runtime: number;
  tvdbId: number;
  tvRageId: number;
  tvMazeId: number;
  firstAired: string;
  lastInfoSync?: string;
  seriesType: 'standard' | 'daily' | 'anime';
  cleanTitle: string;
  imdbId: string;
  titleSlug: string;
  certification: string;
  genres: string[];
  tags: number[];
  added: string;
  ratings: {
    votes: number;
    value: number;
  };
  qualityProfileId: number;
  id?: number;
  rootFolderPath?: string;
  addOptions?: {
    ignoreEpisodesWithFiles?: boolean;
    ignoreEpisodesWithoutFiles?: boolean;
    searchForMissingEpisodes?: boolean;
  };
  statistics: {
    seasonCount: number;
    episodeFileCount: number;
    episodeCount: number;
    totalEpisodeCount: number;
    sizeOnDisk: number;
    releaseGroups: string[];
    percentOfEpisodes: number;
  };
}

export interface SonarrQuality {
  quality?: {
    id?: number;
    name?: string;
    source?: string;
    resolution?: number;
    modifier?: string;
  };
  revision?: {
    version?: number;
    real?: number;
    isRepack?: boolean;
  };
}

export interface SonarrLanguage {
  id: number;
  name: string;
}

export interface SonarrReleaseEpisodeInfo {
  id: number;
  seasonNumber: number;
  episodeNumber: number;
  absoluteEpisodeNumber?: number | null;
  title?: string;
}

export interface SonarrRelease {
  guid: string;
  indexerId: number;
  indexer: string;
  title: string;
  quality: SonarrQuality;
  languages: SonarrLanguage[];
  size: number;
  ageHours: number;
  releaseGroup?: string;
  protocol: string;
  seeders?: number | null;
  leechers?: number | null;
  customFormatScore: number;
  approved: boolean;
  rejected: boolean;
  temporarilyRejected: boolean;
  rejections: string[];
  seasonNumber: number;
  seasonNumbers?: number[];
  fullSeason: boolean;
  episodeNumbers?: number[];
  absoluteEpisodeNumbers?: number[];
  mappedSeasonNumber?: number | null;
  mappedEpisodeNumbers?: number[];
  mappedAbsoluteEpisodeNumbers?: number[];
  mappedEpisodeInfo?: SonarrReleaseEpisodeInfo[];
  mappedSeriesId?: number | null;
  seriesId?: number;
  episodeId?: number;
  episodeIds?: number[];
  shouldOverride?: boolean;
  downloadUrl?: string;
  magnetUrl?: string;
  infoUrl?: string;
  commentUrl?: string;
  downloadClientId?: number;
  downloadClient?: string;
  qualityWeight?: number;
  age?: number;
  ageMinutes?: number;
  publishDate?: string;
  sceneSource?: boolean;
  releaseHash?: string;
  subGroup?: string;
  languageWeight?: number;
  airDate?: string;
  seriesTitle?: string;
  tvdbId?: number;
  tvRageId?: number;
  imdbId?: string;
  tmdbId?: number;
  episodeRequested?: boolean;
  downloadAllowed?: boolean;
  releaseWeight?: number;
  customFormats?: unknown[];
  sceneMapping?: unknown;
  infoHash?: string;
  indexerFlags?: number;
  isDaily?: boolean;
  isAbsoluteNumbering?: boolean;
  isPossibleSpecialEpisode?: boolean;
  special?: boolean;
  [key: string]: unknown;
}

function compactPayload(
  payload: Record<string, unknown>
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(payload).filter(([, value]) => value !== undefined)
  );
}

export interface AddSeriesOptions {
  tvdbid: number;
  title: string;
  profileId: number;
  languageProfileId?: number;
  seasons: number[];
  seasonFolder: boolean;
  rootFolderPath: string;
  tags?: number[];
  seriesType: SonarrSeries['seriesType'];
  monitored?: boolean;
  monitorNewItems?: SonarrSeries['monitorNewItems'];
  searchNow?: boolean;
}

export interface LanguageProfile {
  id: number;
  name: string;
}

export class SonarrMissingSeasonsError extends Error {
  constructor(
    missingSeasons: number[],
    title: string,
    public readonly series?: SonarrSeries
  ) {
    super(
      `Sonarr does not have seasons ${missingSeasons.join(', ')} of ${title}`
    );
  }
}

class SonarrAPI extends ServarrBase<{
  seriesId: number;
  episodeId: number;
  episode: EpisodeResult;
}> {
  constructor({ url, apiKey }: { url: string; apiKey: string }) {
    super({ url, apiKey, apiName: 'Sonarr', cacheName: 'sonarr' });
  }

  public async getSeries(): Promise<SonarrSeries[]> {
    try {
      const response = await this.axios.get<SonarrSeries[]>('/series');

      return response.data;
    } catch (e) {
      throw new Error(`[Sonarr] Failed to retrieve series: ${e.message}`, {
        cause: e,
      });
    }
  }

  public async getLibrarySeriesByTvdbId(
    tvdbId: number
  ): Promise<SonarrSeries[]> {
    try {
      const response = await this.axios.get<SonarrSeries[]>('/series', {
        params: { tvdbId },
      });

      return response.data;
    } catch (e) {
      throw new Error(
        `[Sonarr] Failed to retrieve series by TVDB ID: ${e.message}`,
        { cause: e }
      );
    }
  }

  public async getSeriesById(id: number): Promise<SonarrSeries> {
    try {
      const response = await this.axios.get<SonarrSeries>(`/series/${id}`);

      return response.data;
    } catch (e) {
      throw new Error(
        `[Sonarr] Failed to retrieve series by ID: ${e.message}`,
        { cause: e }
      );
    }
  }

  public async getReleases(
    seriesId: number,
    seasonNumber: number,
    options: { signal?: AbortSignal; timeout?: number } = {}
  ): Promise<SonarrRelease[]> {
    try {
      const response = await this.axios.get<SonarrRelease[]>('/release', {
        params: { seriesId, seasonNumber },
        timeout: options.timeout ?? RELEASE_SEARCH_TIMEOUT_MS,
        signal: options.signal,
      });

      return response.data;
    } catch (e) {
      const mappedError = mapArrApiError(
        e,
        'Sonarr',
        'Failed to retrieve releases'
      );
      logger.error('Failed to retrieve Sonarr releases', {
        label: 'Sonarr API',
        seriesId,
        seasonNumber,
        errorCode: mappedError.code,
        errorName: mappedError.name,
        errorMessage: mappedError.message,
      });
      throw mappedError;
    }
  }

  public async grabRelease(
    release: SonarrRelease,
    options: {
      seriesId: number;
      episodeIds: number[];
      shouldOverride?: boolean;
      signal?: AbortSignal;
      timeout?: number;
    }
  ): Promise<void> {
    if (!options.episodeIds || options.episodeIds.length === 0) {
      throw new ArrApiError(
        'arr_error',
        '[Sonarr] Failed to grab release: at least one episode ID is required.'
      );
    }

    const payload = compactPayload({
      ...release,
      shouldOverride: options.shouldOverride ?? true,
      seriesId: options.seriesId,
      episodeIds: options.episodeIds,
      quality: release.quality,
      languages: release.languages,
    });

    try {
      await this.axios.post('/release', payload, {
        timeout: options.timeout ?? RELEASE_SEARCH_TIMEOUT_MS,
        signal: options.signal,
      });
    } catch (e) {
      const mappedError = mapArrApiError(e, 'Sonarr', 'Failed to grab release');
      logger.error('Failed to grab Sonarr release', {
        label: 'Sonarr API',
        seriesId: options.seriesId,
        errorCode: mappedError.code,
        errorName: mappedError.name,
        errorMessage: mappedError.message,
      });
      throw mappedError;
    }
  }

  public async getSeriesByTitle(title: string): Promise<SonarrSeries[]> {
    try {
      const response = await this.axios.get<SonarrSeries[]>('/series/lookup', {
        params: {
          term: title,
        },
      });

      if (!response.data[0]) {
        throw new Error('No series found');
      }

      return response.data;
    } catch (e) {
      logger.error('Error retrieving series by series title', {
        label: 'Sonarr API',
        ...getArrApiErrorLogContext(
          e,
          'Sonarr',
          'Failed to retrieve series by title'
        ),
        title,
      });
      throw new Error('No series found', { cause: e });
    }
  }

  public async getSeriesByTvdbId(id: number): Promise<SonarrSeries> {
    let response: AxiosResponse<SonarrSeries[]>;
    try {
      response = await this.axios.get<SonarrSeries[]>('/series/lookup', {
        params: {
          term: `tvdb:${id}`,
        },
      });
    } catch (e) {
      logger.error('Error retrieving series by tvdb ID', {
        label: 'Sonarr API',
        ...getArrApiErrorLogContext(
          e,
          'Sonarr',
          'Failed to retrieve series by TVDB ID'
        ),
        tvdbId: id,
      });
      throw e;
    }

    if (!response.data[0]) {
      throw new Error('Series not found');
    }

    return response.data[0];
  }

  public async addSeries(options: AddSeriesOptions): Promise<SonarrSeries> {
    try {
      const series = await this.getSeriesByTvdbId(options.tvdbid);

      const missingSeasons = options.seasons.filter(
        (seasonNumber) =>
          !series.seasons.some((season) => season.seasonNumber === seasonNumber)
      );

      // With none of the seasons to apply, an update would only search unrelated ones
      if (
        missingSeasons.length > 0 &&
        missingSeasons.length === options.seasons.length
      ) {
        throw new SonarrMissingSeasonsError(missingSeasons, series.title);
      }

      // If the series already exists, we will simply just update it
      if (series.id) {
        series.monitored = options.monitored ?? series.monitored;
        series.tags = options.tags
          ? Array.from(new Set([...series.tags, ...options.tags]))
          : series.tags;
        series.seasons = this.buildSeasonList(options.seasons, series.seasons);

        const newSeriesResponse = await this.axios.put<SonarrSeries>(
          '/series',
          series
        );

        if (newSeriesResponse.data.id) {
          logger.info('Updated existing series in Sonarr.', {
            label: 'Sonarr',
            seriesId: newSeriesResponse.data.id,
            seriesTitle: newSeriesResponse.data.title,
          });
          logger.debug('Sonarr update details', {
            label: 'Sonarr',
            series: newSeriesResponse.data,
          });

          try {
            const episodes = await this.getEpisodes(newSeriesResponse.data.id);
            const episodeIdsToMonitor = episodes
              .filter(
                (ep) =>
                  options.seasons.includes(ep.seasonNumber) && !ep.monitored
              )
              .map((ep) => ep.id);

            if (episodeIdsToMonitor.length > 0) {
              logger.debug(
                'Re-monitoring unmonitored episodes for requested seasons.',
                {
                  label: 'Sonarr',
                  seriesId: newSeriesResponse.data.id,
                  episodeCount: episodeIdsToMonitor.length,
                }
              );
              await this.monitorEpisodes(episodeIdsToMonitor);
            }
          } catch (e) {
            logger.warn('Failed to re-monitor episodes', {
              label: 'Sonarr',
              ...getArrApiErrorLogContext(
                e,
                'Sonarr',
                'Failed to re-monitor episodes'
              ),
              seriesId: newSeriesResponse.data.id,
            });
          }

          if (options.searchNow) {
            this.searchSeries(newSeriesResponse.data.id);
          }

          if (missingSeasons.length > 0) {
            throw new SonarrMissingSeasonsError(
              missingSeasons,
              series.title,
              newSeriesResponse.data
            );
          }

          return newSeriesResponse.data;
        } else {
          logger.error('Failed to update series in Sonarr', {
            label: 'Sonarr',
            options,
          });
          throw new Error('Failed to update series in Sonarr');
        }
      }

      const createdSeriesResponse = await this.axios.post<SonarrSeries>(
        '/series',
        {
          tvdbId: options.tvdbid,
          title: options.title,
          qualityProfileId: options.profileId,
          languageProfileId: options.languageProfileId,
          seasons: this.buildSeasonList(
            options.seasons,
            series.seasons.map((season) => ({
              seasonNumber: season.seasonNumber,
              // We force all seasons to false if its the first request
              monitored: false,
            }))
          ),
          tags: options.tags,
          seasonFolder: options.seasonFolder,
          monitored: options.monitored,
          monitorNewItems: options.monitorNewItems,
          rootFolderPath: options.rootFolderPath,
          seriesType: options.seriesType,
          addOptions: {
            ignoreEpisodesWithFiles: true,
            searchForMissingEpisodes: options.searchNow,
          },
        } as Partial<SonarrSeries>
      );

      if (createdSeriesResponse.data.id) {
        logger.info('Sonarr accepted request', { label: 'Sonarr' });
        logger.debug('Sonarr add details', {
          label: 'Sonarr',
          series: createdSeriesResponse.data,
        });
      } else {
        logger.error('Failed to add series to Sonarr', {
          label: 'Sonarr',
          options,
        });
        throw new Error('Failed to add series to Sonarr');
      }

      if (missingSeasons.length > 0) {
        throw new SonarrMissingSeasonsError(
          missingSeasons,
          series.title,
          createdSeriesResponse.data
        );
      }

      return createdSeriesResponse.data;
    } catch (e) {
      logger.error('Something went wrong while adding a series to Sonarr.', {
        label: 'Sonarr API',
        ...getArrApiErrorLogContext(e, 'Sonarr', 'Failed to add series'),
        options,
      });

      if (e instanceof SonarrMissingSeasonsError) {
        throw e;
      }

      throw new Error('Failed to add series', { cause: e });
    }
  }

  public async addSeriesUnmonitored(
    options: AddSeriesOptions
  ): Promise<SonarrSeries> {
    try {
      const series = await this.getSeriesByTvdbId(options.tvdbid);

      if (series.id) {
        logger.info(
          'Series already exists in Sonarr; leaving existing title unchanged',
          {
            label: 'Sonarr',
            seriesId: series.id,
            seriesTitle: series.title,
          }
        );
        return series;
      }

      const missingSeasons = options.seasons.filter(
        (seasonNumber) =>
          !series.seasons?.some(
            (season) => season.seasonNumber === seasonNumber
          )
      );

      if (
        missingSeasons.length > 0 &&
        missingSeasons.length === options.seasons.length
      ) {
        throw new SonarrMissingSeasonsError(missingSeasons, series.title);
      }

      const seasons = (series.seasons ?? []).map((season) => ({
        seasonNumber: season.seasonNumber,
        monitored: false,
      }));

      const createdSeriesResponse = await this.axios.post<SonarrSeries>(
        '/series',
        compactPayload({
          tvdbId: options.tvdbid,
          title: options.title,
          qualityProfileId: options.profileId,
          languageProfileId: options.languageProfileId,
          seasons,
          tags: options.tags,
          seasonFolder: options.seasonFolder,
          monitored: false,
          monitorNewItems: options.monitorNewItems,
          rootFolderPath: options.rootFolderPath,
          seriesType: options.seriesType,
          addOptions: {
            ignoreEpisodesWithFiles: true,
            searchForMissingEpisodes: false,
          },
        })
      );

      if (!createdSeriesResponse.data.id) {
        throw new ArrApiError(
          'arr_error',
          '[Sonarr] Failed to add series: Sonarr did not accept the series.'
        );
      }

      logger.info('Sonarr accepted unmonitored series request', {
        label: 'Sonarr',
        seriesId: createdSeriesResponse.data.id,
        seriesTitle: createdSeriesResponse.data.title,
      });

      if (missingSeasons.length > 0) {
        throw new SonarrMissingSeasonsError(
          missingSeasons,
          series.title,
          createdSeriesResponse.data
        );
      }

      return createdSeriesResponse.data;
    } catch (e) {
      logger.error('Failed to add series to Sonarr', {
        label: 'Sonarr API',
        ...getArrApiErrorLogContext(e, 'Sonarr', 'Failed to add series'),
        tvdbId: options.tvdbid,
      });

      if (e instanceof SonarrMissingSeasonsError) {
        throw e;
      }

      if (e instanceof ArrApiError) {
        throw e;
      }

      throw mapArrApiError(e, 'Sonarr', 'Failed to add series');
    }
  }

  public async getLanguageProfiles(): Promise<LanguageProfile[]> {
    try {
      const data = await this.getRolling<LanguageProfile[]>(
        '/languageprofile',
        undefined,
        3600
      );

      return data;
    } catch (e) {
      logger.error(
        'Something went wrong while retrieving Sonarr language profiles.',
        {
          label: 'Sonarr API',
          ...getArrApiErrorLogContext(
            e,
            'Sonarr',
            'Failed to get language profiles'
          ),
        }
      );

      throw new Error('Failed to get language profiles', { cause: e });
    }
  }

  public async searchSeries(seriesId: number): Promise<void> {
    logger.info('Executing series search command.', {
      label: 'Sonarr API',
      seriesId,
    });

    try {
      await this.runCommand('MissingEpisodeSearch', { seriesId });
    } catch (e) {
      logger.error(
        'Something went wrong while executing Sonarr missing episode search.',
        {
          label: 'Sonarr API',
          ...getArrApiErrorLogContext(
            e,
            'Sonarr',
            'Failed to start series search'
          ),
          seriesId,
        }
      );
    }
  }

  public async searchSeason(
    seriesId: number,
    seasonNumber: number
  ): Promise<void> {
    logger.info('Executing season search command.', {
      label: 'Sonarr API',
      seriesId,
      seasonNumber,
    });

    try {
      await this.runCommand('SeasonSearch', { seriesId, seasonNumber });
    } catch (e) {
      const mappedError = mapArrApiError(
        e,
        'Sonarr',
        'Failed to start season search'
      );
      logger.error(
        'Something went wrong while executing Sonarr season search.',
        {
          label: 'Sonarr API',
          errorCode: mappedError.code,
          errorName: mappedError.name,
          errorMessage: mappedError.message,
          seriesId,
          seasonNumber,
        }
      );
      throw mappedError;
    }
  }

  public async searchEpisodes(episodeIds: number[]): Promise<void> {
    logger.info('Executing episode search command.', {
      label: 'Sonarr API',
      episodeIds,
    });

    try {
      await this.runCommand('EpisodeSearch', { episodeIds });
    } catch (e) {
      const mappedError = mapArrApiError(
        e,
        'Sonarr',
        'Failed to start episode search'
      );
      logger.error(
        'Something went wrong while executing Sonarr episode search.',
        {
          label: 'Sonarr API',
          errorCode: mappedError.code,
          errorName: mappedError.name,
          errorMessage: mappedError.message,
          episodeIds,
        }
      );
      throw mappedError;
    }
  }

  public async getEpisodes(seriesId: number): Promise<EpisodeResult[]> {
    try {
      const response = await this.axios.get<EpisodeResult[]>('/episode', {
        params: { seriesId },
      });
      return response.data;
    } catch (e) {
      logger.error('Failed to retrieve episodes', {
        label: 'Sonarr API',
        ...getArrApiErrorLogContext(e, 'Sonarr', 'Failed to get episodes'),
        seriesId,
      });
      throw new Error('Failed to get episodes', { cause: e });
    }
  }

  public async setEpisodesMonitored(
    episodeIds: number[],
    monitored: boolean
  ): Promise<void> {
    try {
      await this.axios.put('/episode/monitor', {
        episodeIds,
        monitored,
      });
    } catch (e) {
      const mappedError = mapArrApiError(
        e,
        'Sonarr',
        'Failed to update episode monitoring'
      );
      logger.error('Failed to update episode monitoring', {
        label: 'Sonarr API',
        errorCode: mappedError.code,
        errorName: mappedError.name,
        errorMessage: mappedError.message,
        episodeIds,
      });
      throw mappedError;
    }
  }

  public async monitorEpisodes(episodeIds: number[]): Promise<void> {
    await this.setEpisodesMonitored(episodeIds, true);
  }

  private buildSeasonList(
    seasons: number[],
    existingSeasons?: SonarrSeason[]
  ): SonarrSeason[] {
    if (existingSeasons) {
      const newSeasons = existingSeasons.map((season) => {
        if (seasons.includes(season.seasonNumber)) {
          season.monitored = true;
        }
        return season;
      });

      return newSeasons;
    }

    const newSeasons = seasons.map(
      (seasonNumber): SonarrSeason => ({
        seasonNumber,
        monitored: true,
      })
    );

    return newSeasons;
  }
  public async setSeriesMonitored(
    seriesId: number,
    monitored: boolean
  ): Promise<void> {
    try {
      const seriesResponse = await this.axios.get<SonarrSeries>(
        `/series/${seriesId}`
      );
      await this.axios.put('/series', {
        ...seriesResponse.data,
        monitored,
      });
    } catch (e) {
      const mappedError = mapArrApiError(
        e,
        'Sonarr',
        'Failed to update series monitoring'
      );
      logger.error('Failed to update Sonarr series monitoring', {
        label: 'Sonarr API',
        errorCode: mappedError.code,
        errorName: mappedError.name,
        errorMessage: mappedError.message,
        seriesId,
      });
      throw mappedError;
    }
  }

  public async setSeasonsMonitored(
    seriesId: number,
    seasonNumbers: number[],
    monitored: boolean
  ): Promise<void> {
    try {
      const seriesResponse = await this.axios.get<SonarrSeries>(
        `/series/${seriesId}`
      );
      const series = seriesResponse.data;

      await this.axios.put('/series', {
        ...series,
        seasons: (series.seasons ?? []).map((season) =>
          seasonNumbers.includes(season.seasonNumber)
            ? { ...season, monitored }
            : season
        ),
      });
    } catch (e) {
      const mappedError = mapArrApiError(
        e,
        'Sonarr',
        'Failed to update season monitoring'
      );
      logger.error('Failed to update Sonarr season monitoring', {
        label: 'Sonarr API',
        errorCode: mappedError.code,
        errorName: mappedError.name,
        errorMessage: mappedError.message,
        seriesId,
        seasonNumbers,
      });
      throw mappedError;
    }
  }

  public async removeSeriesById(
    seriesId: number,
    options: { deleteFiles?: boolean; addImportExclusion?: boolean } = {}
  ): Promise<void> {
    try {
      await this.axios.delete(`/series/${seriesId}`, {
        params: {
          deleteFiles: options.deleteFiles ?? false,
          // Sonarr 4 uses addImportListExclusion for this query parameter.
          addImportListExclusion: options.addImportExclusion ?? false,
        },
      });
      logger.info(`[Sonarr] Removed series ${seriesId}`);
    } catch (e) {
      if (e?.response?.status === 404) {
        logger.info(`[Sonarr] Series already removed from Sonarr`, {
          seriesId,
        });
        return;
      }
      const mappedError = mapArrApiError(
        e,
        'Sonarr',
        'Failed to remove series'
      );
      logger.error('Failed to remove Sonarr series', {
        label: 'Sonarr API',
        errorCode: mappedError.code,
        errorName: mappedError.name,
        errorMessage: mappedError.message,
        seriesId,
      });
      throw mappedError;
    }
  }

  public removeSeries = async (tvdbId: number): Promise<void> => {
    const { id, title } = await this.getSeriesByTvdbId(tvdbId);

    if (!id) {
      logger.info(`[Sonarr] Series not in library, nothing to remove`, {
        tvdbId,
      });
      return;
    }

    try {
      await this.axios.delete(`/series/${id}`, {
        params: {
          deleteFiles: true,
          addImportExclusion: false,
        },
      });
      logger.info(`[Sonarr] Removed series ${title}`);
    } catch (e) {
      if (e?.response?.status === 404) {
        logger.info(`[Sonarr] Series already removed from Sonarr`, {
          tvdbId,
        });
        return;
      }
      throw e;
    }
  };

  public clearCache = ({
    tvdbId,
    externalId,
    title,
  }: {
    tvdbId?: number | null;
    externalId?: number | null;
    title?: string | null;
  }) => {
    if (tvdbId) {
      this.removeCache('/series/lookup', {
        term: `tvdb:${tvdbId}`,
      });
    }
    if (externalId) {
      this.removeCache(`/series/${externalId}`);
    }
    if (title) {
      this.removeCache('/series/lookup', {
        term: title,
      });
    }
  };
}

export default SonarrAPI;
