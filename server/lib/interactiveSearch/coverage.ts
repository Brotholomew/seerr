export type InteractiveSearchCoverageErrorCode =
  | 'invalid_body'
  | 'multiple_movie_selections'
  | 'invalid_season'
  | 'season_not_in_request'
  | 'overlapping_selections';

export class InteractiveSearchCoverageError extends Error {
  public readonly code: InteractiveSearchCoverageErrorCode;

  constructor(code: InteractiveSearchCoverageErrorCode, message: string) {
    super(message);
    this.name = 'InteractiveSearchCoverageError';
    this.code = code;
  }
}

export interface CoverageSelection {
  releaseId: string;
  seasonNumber?: number | null;
}

export interface CoverageReleaseInfo {
  releaseId: string;
  seasonNumber?: number | null;
  fullSeason?: boolean | null;
  episodeNumbers?: number[] | null;
  mappedEpisodeNumbers?: number[] | null;
}

export type CoverageReleaseLookup =
  | Map<string, CoverageReleaseInfo>
  | Record<string, CoverageReleaseInfo>
  | ((releaseId: string) => CoverageReleaseInfo | undefined);

export type SeasonEpisodeLookup =
  | Map<number, number[]>
  | Record<number, number[]>
  | ((seasonNumber: number) => number[] | undefined);

export interface SeasonCoverageResult {
  seasonNumber: number;
  packReleaseId: string | null;
  releaseIds: string[];
  coveredEpisodeNumbers: number[];
  missingEpisodeNumbers: number[];
  coveredByRelease: Record<string, number[]>;
}

export interface TvCoverageInput {
  selections: CoverageSelection[];
  allowedSeasons: number[] | Set<number>;
  seasonEpisodes: SeasonEpisodeLookup;
  releases: CoverageReleaseLookup;
}

const sortNumbers = (numbers: number[]): number[] =>
  [...numbers].sort((a, b) => a - b);

export const normalizeEpisodeNumbers = (values: unknown): number[] => {
  if (!Array.isArray(values)) {
    return [];
  }

  return sortNumbers([
    ...new Set(
      values.filter(
        (value): value is number =>
          typeof value === 'number' && Number.isInteger(value) && value >= 0
      )
    ),
  ]);
};

const getReleaseInfo = (
  releases: CoverageReleaseLookup,
  releaseId: string
): CoverageReleaseInfo | undefined => {
  if (typeof releases === 'function') {
    return releases(releaseId);
  }

  if (releases instanceof Map) {
    return releases.get(releaseId);
  }

  return releases[releaseId];
};

const getSeasonEpisodes = (
  seasonEpisodes: SeasonEpisodeLookup,
  seasonNumber: number
): number[] => {
  if (typeof seasonEpisodes === 'function') {
    return normalizeEpisodeNumbers(seasonEpisodes(seasonNumber));
  }

  if (seasonEpisodes instanceof Map) {
    return normalizeEpisodeNumbers(seasonEpisodes.get(seasonNumber));
  }

  return normalizeEpisodeNumbers(seasonEpisodes[seasonNumber]);
};

export const validateMovieSelections = (
  selections: CoverageSelection[]
): string => {
  if (!Array.isArray(selections) || selections.length === 0) {
    throw new InteractiveSearchCoverageError(
      'invalid_body',
      'At least one release selection is required.'
    );
  }

  if (selections.length > 1) {
    throw new InteractiveSearchCoverageError(
      'multiple_movie_selections',
      'Only one release can be selected for a movie.'
    );
  }

  const releaseId = selections[0]?.releaseId;

  if (typeof releaseId !== 'string' || releaseId.length === 0) {
    throw new InteractiveSearchCoverageError(
      'invalid_body',
      'Each selection requires a release ID.'
    );
  }

  return releaseId;
};

export const getReleaseEpisodeNumbers = (
  release: Pick<CoverageReleaseInfo, 'episodeNumbers' | 'mappedEpisodeNumbers'>
): number[] => {
  const episodeNumbers = normalizeEpisodeNumbers(release.episodeNumbers);

  if (episodeNumbers.length > 0) {
    return episodeNumbers;
  }

  return normalizeEpisodeNumbers(release.mappedEpisodeNumbers);
};

export const computeMissingEpisodeNumbers = (
  seasonEpisodeNumbers: number[],
  coveredEpisodeNumbers: number[]
): number[] => {
  const covered = new Set(coveredEpisodeNumbers);

  return normalizeEpisodeNumbers(seasonEpisodeNumbers).filter(
    (episodeNumber) => !covered.has(episodeNumber)
  );
};

export const validateTvSelections = ({
  selections,
  allowedSeasons,
  seasonEpisodes,
  releases,
}: TvCoverageInput): SeasonCoverageResult[] => {
  if (!Array.isArray(selections) || selections.length === 0) {
    throw new InteractiveSearchCoverageError(
      'invalid_body',
      'At least one release selection is required.'
    );
  }

  const allowedSeasonSet =
    allowedSeasons instanceof Set ? allowedSeasons : new Set(allowedSeasons);
  const seenReleaseIds = new Set<string>();
  const bySeason = new Map<
    number,
    {
      selection: CoverageSelection;
      releaseInfo: CoverageReleaseInfo;
    }[]
  >();

  for (const selection of selections) {
    if (!selection || typeof selection !== 'object') {
      throw new InteractiveSearchCoverageError(
        'invalid_body',
        'Each selection must be an object.'
      );
    }

    if (
      typeof selection.releaseId !== 'string' ||
      selection.releaseId.length === 0
    ) {
      throw new InteractiveSearchCoverageError(
        'invalid_body',
        'Each selection requires a release ID.'
      );
    }

    if (seenReleaseIds.has(selection.releaseId)) {
      throw new InteractiveSearchCoverageError(
        'invalid_body',
        'Duplicate release selection.'
      );
    }
    seenReleaseIds.add(selection.releaseId);

    if (
      typeof selection.seasonNumber !== 'number' ||
      !Number.isInteger(selection.seasonNumber) ||
      selection.seasonNumber < 0
    ) {
      throw new InteractiveSearchCoverageError(
        'invalid_season',
        'A valid season number is required for TV selections.'
      );
    }

    if (!allowedSeasonSet.has(selection.seasonNumber)) {
      throw new InteractiveSearchCoverageError(
        'season_not_in_request',
        `Season ${selection.seasonNumber} is not available in this session.`
      );
    }

    const releaseInfo = getReleaseInfo(releases, selection.releaseId);

    if (!releaseInfo) {
      throw new InteractiveSearchCoverageError(
        'invalid_body',
        'A selected release is no longer available in this session.'
      );
    }

    if (
      typeof releaseInfo.seasonNumber === 'number' &&
      releaseInfo.seasonNumber !== selection.seasonNumber
    ) {
      throw new InteractiveSearchCoverageError(
        'season_not_in_request',
        'A selected release does not belong to the requested season.'
      );
    }

    const entries = bySeason.get(selection.seasonNumber) ?? [];
    entries.push({ selection, releaseInfo });
    bySeason.set(selection.seasonNumber, entries);
  }

  const results: SeasonCoverageResult[] = [];

  for (const seasonNumber of [...bySeason.keys()].sort((a, b) => a - b)) {
    const entries = bySeason.get(seasonNumber) ?? [];
    const seasonEpisodeNumbers = getSeasonEpisodes(
      seasonEpisodes,
      seasonNumber
    );
    const packEntries = entries.filter(
      ({ releaseInfo }) => releaseInfo.fullSeason === true
    );
    const episodeEntries = entries.filter(
      ({ releaseInfo }) => releaseInfo.fullSeason !== true
    );

    if (packEntries.length > 1) {
      throw new InteractiveSearchCoverageError(
        'overlapping_selections',
        `Only one season pack can be selected for season ${seasonNumber}.`
      );
    }

    if (packEntries.length > 0 && episodeEntries.length > 0) {
      throw new InteractiveSearchCoverageError(
        'overlapping_selections',
        `A season pack cannot be combined with episode selections for season ${seasonNumber}.`
      );
    }

    const coveredByRelease: Record<string, number[]> = {};
    let coveredEpisodeNumbers: number[] = [];
    let packReleaseId: string | null = null;

    if (packEntries.length === 1) {
      const packEntry = packEntries[0];
      packReleaseId = packEntry.releaseInfo.releaseId;
      const packEpisodes =
        seasonEpisodeNumbers.length > 0
          ? seasonEpisodeNumbers
          : getReleaseEpisodeNumbers(packEntry.releaseInfo);
      coveredByRelease[packReleaseId] = packEpisodes;
      coveredEpisodeNumbers = packEpisodes;
    } else {
      const covered = new Set<number>();

      for (const { releaseInfo } of episodeEntries) {
        const episodeNumbers = getReleaseEpisodeNumbers(releaseInfo);

        if (episodeNumbers.length === 0) {
          throw new InteractiveSearchCoverageError(
            'invalid_season',
            `A selected release for season ${seasonNumber} does not list any episodes.`
          );
        }

        if (seasonEpisodeNumbers.length > 0) {
          const seasonSet = new Set(seasonEpisodeNumbers);
          const invalidEpisode = episodeNumbers.find(
            (episodeNumber) => !seasonSet.has(episodeNumber)
          );

          if (invalidEpisode !== undefined) {
            throw new InteractiveSearchCoverageError(
              'invalid_season',
              `Episode ${invalidEpisode} is not part of season ${seasonNumber}.`
            );
          }
        }

        const overlapping = episodeNumbers.filter((episodeNumber) =>
          covered.has(episodeNumber)
        );

        if (overlapping.length > 0) {
          throw new InteractiveSearchCoverageError(
            'overlapping_selections',
            `Selected episodes overlap for season ${seasonNumber}.`
          );
        }

        for (const episodeNumber of episodeNumbers) {
          covered.add(episodeNumber);
        }
        coveredByRelease[releaseInfo.releaseId] = episodeNumbers;
      }

      coveredEpisodeNumbers = sortNumbers([...covered]);
    }

    results.push({
      seasonNumber,
      packReleaseId,
      releaseIds: entries.map(({ selection }) => selection.releaseId),
      coveredEpisodeNumbers,
      missingEpisodeNumbers: computeMissingEpisodeNumbers(
        seasonEpisodeNumbers,
        coveredEpisodeNumbers
      ),
      coveredByRelease,
    });
  }

  return results;
};

export const computeTvCoverage = validateTvSelections;

export const getCoveredEpisodeNumbersForRelease = (
  seasonCoverage: SeasonCoverageResult,
  releaseId: string
): number[] => {
  return [...(seasonCoverage.coveredByRelease[releaseId] ?? [])].sort(
    (a, b) => a - b
  );
};
