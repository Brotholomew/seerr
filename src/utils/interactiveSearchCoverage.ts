import type {
  InteractiveSearchRelease,
  InteractiveSearchRollbackResponse,
  InteractiveSearchSelection,
  InteractiveSearchTarget,
} from '@server/interfaces/api/interactiveSearchInterfaces';

export type InteractiveSearchMode = 'new' | 'existing';
export type InteractiveSearchMediaType =
  | 'movie'
  | 'tv'
  | InteractiveSearchTarget['mediaType'];

export type SelectionConflictCode =
  | 'no_selection'
  | 'multiple_movie_selections'
  | 'duplicate_release'
  | 'pack_conflict'
  | 'overlapping_episodes';

export interface SelectionConflict {
  code: SelectionConflictCode;
  seasonNumber?: number;
  releaseId?: string;
  conflictingReleaseIds?: string[];
  episodeNumbers?: number[];
}

export interface SeasonEpisodeLike {
  episodeNumber: number;
  monitored?: boolean;
  hasFile?: boolean;
}

export type EpisodeNumberInput = number | SeasonEpisodeLike;

export interface MovieSelectionValidation {
  valid: boolean;
  releaseId: string | null;
  conflict: SelectionConflict | null;
}

export interface SeasonReleaseConflictParams {
  seasonNumber: number;
  release: InteractiveSearchRelease;
  selectedReleases: InteractiveSearchRelease[];
}

export interface SeasonCoverageInput {
  seasonNumber: number;
  selectedReleases: InteractiveSearchRelease[];
  episodes?: EpisodeNumberInput[];
  episodeCount?: number;
  truncated?: boolean;
}

export interface SeasonReleaseCoverage {
  releaseId: string;
  episodeNumbers: number[];
}

export interface SeasonCoverageResult {
  seasonNumber: number;
  selectedReleaseIds: string[];
  selectionCount: number;
  conflicts: SelectionConflict[];
  valid: boolean;
  packSelected: boolean;
  episodeNumbers: number[];
  coveredEpisodeNumbers: number[];
  missingEpisodeNumbers: number[];
  coveredByRelease: SeasonReleaseCoverage[];
  truncated: boolean;
  canFillRemaining: boolean;
}

export interface TvSelectionsValidation {
  valid: boolean;
  hasSelection: boolean;
  conflicts: SelectionConflict[];
  seasons: SeasonCoverageResult[];
  totalSelectedReleases: number;
  coveredEpisodeCount: number;
  missingEpisodeCount: number;
  truncated: boolean;
  canFillRemaining: boolean;
}

const sortNumbers = (numbers: number[]): number[] =>
  [...numbers].sort((a, b) => a - b);

const uniqueSortedNumbers = (numbers: number[]): number[] =>
  sortNumbers([...new Set(numbers)]);

export const normalizeEpisodeNumbers = (
  episodes?: EpisodeNumberInput[]
): number[] => {
  if (!episodes || episodes.length === 0) {
    return [];
  }

  return uniqueSortedNumbers(
    episodes
      .map((episode) =>
        typeof episode === 'number' ? episode : episode.episodeNumber
      )
      .filter((episodeNumber) => Number.isFinite(episodeNumber))
  );
};

export const getSeasonEpisodeNumbers = ({
  episodes,
  episodeCount,
}: {
  episodes?: EpisodeNumberInput[];
  episodeCount?: number;
}): number[] => {
  const fromEpisodes = normalizeEpisodeNumbers(episodes);

  if (fromEpisodes.length > 0) {
    return fromEpisodes;
  }

  if (episodeCount && episodeCount > 0) {
    return Array.from({ length: episodeCount }, (_, index) => index + 1);
  }

  return [];
};

export const getReleaseEpisodeNumbers = (
  release: InteractiveSearchRelease,
  seasonEpisodeNumbers: number[] = []
): number[] => {
  const episodeNumbers = normalizeEpisodeNumbers(release.episodeNumbers ?? []);
  const absoluteEpisodeNumbers = normalizeEpisodeNumbers(
    release.absoluteEpisodeNumbers ?? []
  );

  if (release.fullSeason) {
    if (release.isPartialSeason && episodeNumbers.length > 0) {
      return episodeNumbers;
    }

    if (seasonEpisodeNumbers.length > 0) {
      return uniqueSortedNumbers(seasonEpisodeNumbers);
    }

    if (episodeNumbers.length > 0) {
      return episodeNumbers;
    }

    return absoluteEpisodeNumbers;
  }

  return episodeNumbers.length > 0 ? episodeNumbers : absoluteEpisodeNumbers;
};

export const getSeasonScope = (
  target: InteractiveSearchTarget,
  mode: InteractiveSearchMode
): NonNullable<InteractiveSearchTarget['seasons']> => {
  if (target.mediaType !== 'tv') {
    return [];
  }

  const seasons = target.seasons ?? [];

  if (mode === 'existing') {
    return [...seasons].sort((a, b) => a.seasonNumber - b.seasonNumber);
  }

  const requestedSeasons = target.requestedSeasons;

  if (requestedSeasons && requestedSeasons.length > 0) {
    const seasonsByNumber = new Map(
      seasons.map((season) => [season.seasonNumber, season])
    );

    return uniqueSortedNumbers(requestedSeasons).map(
      (seasonNumber) =>
        seasonsByNumber.get(seasonNumber) ?? {
          seasonNumber,
          episodeCount: 0,
          monitored: false,
        }
    );
  }

  return [...seasons].sort((a, b) => a.seasonNumber - b.seasonNumber);
};

export type ReleaseKind = 'pack' | 'single' | 'multi';

export const getReleaseKind = (
  release: InteractiveSearchRelease
): ReleaseKind => {
  if (release.fullSeason) {
    return 'pack';
  }

  const episodeCount =
    release.episodeNumbers?.length ?? release.episodeCount ?? 1;

  return episodeCount > 1 ? 'multi' : 'single';
};

export const isPartialRollbackResponse = (
  response: InteractiveSearchRollbackResponse
): boolean => {
  if (response.rolledBack) {
    return false;
  }

  return (
    response.deletedRequest !== response.removedFromArr ||
    response.deletedRequest ||
    response.removedFromArr ||
    response.reason === 'arr_removal_failed' ||
    response.reason === 'request_deletion_failed' ||
    response.reason === 'rollback_failed' ||
    response.reason === 'partial_rollback'
  );
};

export const getActiveRequestedSeasonNumbers = (
  target: InteractiveSearchTarget
): number[] => {
  if (target.mediaType !== 'tv') {
    return [];
  }

  return uniqueSortedNumbers(target.requestedSeasons ?? []);
};

export const getUseProfileSeasonNumbers = (
  target: InteractiveSearchTarget,
  mode: InteractiveSearchMode
): number[] | null => {
  if (target.mediaType === 'movie') {
    return null;
  }

  if (mode === 'new') {
    if (target.requestedSeasons && target.requestedSeasons.length > 0) {
      return uniqueSortedNumbers(target.requestedSeasons);
    }

    return uniqueSortedNumbers(
      (target.seasons ?? []).map((season) => season.seasonNumber)
    );
  }

  return uniqueSortedNumbers(
    (target.seasons ?? [])
      .filter((season) => season.seasonNumber !== 0 && season.episodeCount > 0)
      .map((season) => season.seasonNumber)
  );
};

export interface ReleaseSelectionReconciliation {
  selectedReleases: InteractiveSearchRelease[];
  removedReleases: InteractiveSearchRelease[];
  removedReleaseIds: string[];
}

export const reconcileReleaseSelections = (
  selectedReleases: InteractiveSearchRelease[],
  availableReleases: InteractiveSearchRelease[]
): ReleaseSelectionReconciliation => {
  if (selectedReleases.length === 0) {
    return {
      selectedReleases: [],
      removedReleases: [],
      removedReleaseIds: [],
    };
  }

  const availableIds = new Set(availableReleases.map((release) => release.id));
  const keptReleases: InteractiveSearchRelease[] = [];
  const removedReleases: InteractiveSearchRelease[] = [];

  for (const release of selectedReleases) {
    if (availableIds.has(release.id)) {
      keptReleases.push(release);
    } else {
      removedReleases.push(release);
    }
  }

  return {
    selectedReleases: keptReleases,
    removedReleases,
    removedReleaseIds: removedReleases.map((release) => release.id),
  };
};

export const validateMovieSelection = (
  selectedReleaseIds: string[]
): MovieSelectionValidation => {
  const ids = selectedReleaseIds.filter((id) => id.length > 0);

  if (ids.length === 0) {
    return {
      valid: false,
      releaseId: null,
      conflict: { code: 'no_selection' },
    };
  }

  if (ids.length > 1) {
    return {
      valid: false,
      releaseId: null,
      conflict: {
        code: 'multiple_movie_selections',
        releaseId: ids[1],
        conflictingReleaseIds: [ids[0]],
      },
    };
  }

  return { valid: true, releaseId: ids[0], conflict: null };
};

export const getSeasonReleaseConflict = ({
  seasonNumber,
  release,
  selectedReleases,
}: SeasonReleaseConflictParams): SelectionConflict | null => {
  const otherSelections = selectedReleases.filter(
    (selected) => selected.id !== release.id
  );
  const selectedPack = otherSelections.find((selected) => selected.fullSeason);

  if (release.fullSeason) {
    if (selectedPack) {
      return {
        code: 'pack_conflict',
        seasonNumber,
        releaseId: release.id,
        conflictingReleaseIds: [selectedPack.id],
      };
    }

    const selectedEpisodeRelease = otherSelections.find(
      (selected) => !selected.fullSeason
    );

    if (selectedEpisodeRelease) {
      return {
        code: 'pack_conflict',
        seasonNumber,
        releaseId: release.id,
        conflictingReleaseIds: [selectedEpisodeRelease.id],
      };
    }

    return null;
  }

  if (selectedPack) {
    return {
      code: 'pack_conflict',
      seasonNumber,
      releaseId: release.id,
      conflictingReleaseIds: [selectedPack.id],
    };
  }

  const releaseEpisodes = getReleaseEpisodeNumbers(release);

  if (releaseEpisodes.length === 0) {
    return null;
  }

  for (const otherSelection of otherSelections) {
    if (otherSelection.fullSeason) {
      continue;
    }

    const otherEpisodes = getReleaseEpisodeNumbers(otherSelection);
    const overlappingEpisodes = releaseEpisodes.filter((episodeNumber) =>
      otherEpisodes.includes(episodeNumber)
    );

    if (overlappingEpisodes.length > 0) {
      return {
        code: 'overlapping_episodes',
        seasonNumber,
        releaseId: release.id,
        conflictingReleaseIds: [otherSelection.id],
        episodeNumbers: sortNumbers(overlappingEpisodes),
      };
    }
  }

  return null;
};

export const getSeasonCoverage = ({
  seasonNumber,
  selectedReleases,
  episodes,
  episodeCount,
  truncated = false,
}: SeasonCoverageInput): SeasonCoverageResult => {
  const seasonEpisodeNumbers = getSeasonEpisodeNumbers({
    episodes,
    episodeCount,
  });
  const conflicts: SelectionConflict[] = [];
  const seenReleaseIds = new Set<string>();
  const uniqueReleases: InteractiveSearchRelease[] = [];

  for (const release of selectedReleases) {
    if (seenReleaseIds.has(release.id)) {
      conflicts.push({
        code: 'duplicate_release',
        seasonNumber,
        releaseId: release.id,
      });
      continue;
    }

    seenReleaseIds.add(release.id);
    uniqueReleases.push(release);
  }

  const packs = uniqueReleases.filter((release) => release.fullSeason);
  const episodeReleases = uniqueReleases.filter(
    (release) => !release.fullSeason
  );

  if (packs.length > 1) {
    const firstPack = packs[0];

    for (const pack of packs.slice(1)) {
      conflicts.push({
        code: 'pack_conflict',
        seasonNumber,
        releaseId: pack.id,
        conflictingReleaseIds: [firstPack.id],
      });
    }
  }

  if (packs.length > 0) {
    const packIds = packs.map((pack) => pack.id);

    for (const episodeRelease of episodeReleases) {
      conflicts.push({
        code: 'pack_conflict',
        seasonNumber,
        releaseId: episodeRelease.id,
        conflictingReleaseIds: packIds,
      });
    }
  }

  for (let i = 0; i < episodeReleases.length; i += 1) {
    const currentRelease = episodeReleases[i];
    const currentEpisodes = getReleaseEpisodeNumbers(currentRelease);

    if (currentEpisodes.length === 0) {
      continue;
    }

    for (let j = i + 1; j < episodeReleases.length; j += 1) {
      const otherRelease = episodeReleases[j];
      const otherEpisodes = getReleaseEpisodeNumbers(otherRelease);
      const overlappingEpisodes = currentEpisodes.filter((episodeNumber) =>
        otherEpisodes.includes(episodeNumber)
      );

      if (overlappingEpisodes.length > 0) {
        conflicts.push({
          code: 'overlapping_episodes',
          seasonNumber,
          releaseId: otherRelease.id,
          conflictingReleaseIds: [currentRelease.id],
          episodeNumbers: sortNumbers(overlappingEpisodes),
        });
      }
    }
  }

  const coveredByRelease = uniqueReleases.map((release) => ({
    releaseId: release.id,
    episodeNumbers: getReleaseEpisodeNumbers(release, seasonEpisodeNumbers),
  }));
  const coveredEpisodes = uniqueSortedNumbers(
    coveredByRelease.flatMap((release) => release.episodeNumbers)
  );
  const coveredEpisodeSet = new Set(coveredEpisodes);
  const missingEpisodeNumbers = seasonEpisodeNumbers.filter(
    (episodeNumber) => !coveredEpisodeSet.has(episodeNumber)
  );

  return {
    seasonNumber,
    selectedReleaseIds: uniqueReleases.map((release) => release.id),
    selectionCount: uniqueReleases.length,
    conflicts,
    valid: conflicts.length === 0,
    packSelected: packs.length > 0,
    episodeNumbers: seasonEpisodeNumbers,
    coveredEpisodeNumbers: coveredEpisodes,
    missingEpisodeNumbers,
    coveredByRelease,
    truncated,
    canFillRemaining: !truncated,
  };
};

export const validateTvSelections = (
  inputs: SeasonCoverageInput[]
): TvSelectionsValidation => {
  const seasons = [...inputs]
    .sort((a, b) => a.seasonNumber - b.seasonNumber)
    .map((input) => getSeasonCoverage(input));
  const conflicts = seasons.flatMap((season) => season.conflicts);
  const totalSelectedReleases = seasons.reduce(
    (total, season) => total + season.selectionCount,
    0
  );
  const coveredEpisodeCount = seasons.reduce(
    (total, season) => total + season.coveredEpisodeNumbers.length,
    0
  );
  const missingEpisodeCount = seasons.reduce(
    (total, season) => total + season.missingEpisodeNumbers.length,
    0
  );
  const truncated = seasons.some((season) => season.truncated);

  return {
    valid: totalSelectedReleases > 0 && conflicts.length === 0,
    hasSelection: totalSelectedReleases > 0,
    conflicts,
    seasons,
    totalSelectedReleases,
    coveredEpisodeCount,
    missingEpisodeCount,
    truncated,
    canFillRemaining: !truncated,
  };
};

export const buildGrabSelections = ({
  mediaType,
  movieReleaseIds = [],
  selectionsBySeason = {},
}: {
  mediaType: InteractiveSearchMediaType;
  movieReleaseIds?: string[];
  selectionsBySeason?: Record<number, string[]>;
}): InteractiveSearchSelection[] => {
  if (mediaType === 'movie') {
    return movieReleaseIds.map((releaseId) => ({ releaseId }));
  }

  return uniqueSortedNumbers(
    Object.keys(selectionsBySeason)
      .map((seasonNumber) => Number(seasonNumber))
      .filter((seasonNumber) => Number.isFinite(seasonNumber))
  ).flatMap((seasonNumber) =>
    (selectionsBySeason[seasonNumber] ?? []).map((releaseId) => ({
      releaseId,
      seasonNumber,
    }))
  );
};

export const hasTruncatedReleaseData = ({
  mediaType,
  movieTruncated,
  seasonTruncated,
}: {
  mediaType: InteractiveSearchMediaType;
  movieTruncated?: boolean;
  seasonTruncated?: Record<number, boolean | undefined>;
}): boolean => {
  if (mediaType === 'movie') {
    return Boolean(movieTruncated);
  }

  return Object.values(seasonTruncated ?? {}).some(Boolean);
};
