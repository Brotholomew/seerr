import Alert from '@app/components/Common/Alert';
import Button from '@app/components/Common/Button';
import { SmallLoadingSpinner } from '@app/components/Common/LoadingSpinner';
import ReleaseList from '@app/components/InteractiveSearch/ReleaseList';
import SeasonSection from '@app/components/InteractiveSearch/SeasonSection';
import {
  ensureSentence,
  formatEpisodeRanges,
  getErrorMessage,
  getGrabErrorHint,
  getRollbackReasonMessage,
  getSeasonDisplayName,
  isReleaseExpiredCode,
} from '@app/components/InteractiveSearch/helpers';
import messages from '@app/components/InteractiveSearch/messages';
import type {
  InteractiveSearchGrabErrorMap,
  SeasonRequestState,
} from '@app/components/InteractiveSearch/types';
import { isPartialRollbackResponse } from '@app/components/InteractiveSearch/types';
import useClickOutside from '@app/hooks/useClickOutside';
import type { InteractiveSearchApiErrorInfo } from '@app/hooks/useInteractiveSearch';
import {
  extractInteractiveSearchError,
  isInteractiveSearchAbort,
  useInteractiveSearch,
} from '@app/hooks/useInteractiveSearch';
import { useLockBodyScroll } from '@app/hooks/useLockBodyScroll';
import useToasts from '@app/hooks/useToasts';
import {
  buildGrabSelections,
  getActiveRequestedSeasonNumbers,
  getSeasonCoverage,
  getSeasonReleaseConflict,
  getSeasonScope,
  getUseProfileSeasonNumbers,
  hasTruncatedReleaseData,
  reconcileReleaseSelections,
  validateMovieSelection,
  validateTvSelections,
} from '@app/utils/interactiveSearchCoverage';
import { ArrowPathIcon, XMarkIcon } from '@heroicons/react/24/outline';
import type {
  InteractiveSearchGrabResponse,
  InteractiveSearchRelease,
  InteractiveSearchReleasesResponse,
  InteractiveSearchRollbackResponse,
  InteractiveSearchTarget,
  InteractiveSearchUseProfileResponse,
} from '@server/interfaces/api/interactiveSearchInterfaces';
import axios from 'axios';
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import ReactDOM from 'react-dom';
import { useIntl } from 'react-intl';

export interface InteractiveSearchModalProps {
  mode: 'new' | 'existing';
  sessionId: string;
  target: InteractiveSearchTarget;
  onBack?: () => void;
  onClose: () => void;
  onRolledBackUnavailable?: (
    response: InteractiveSearchRollbackResponse
  ) => void;
  onComplete?: () => void;
  onDataChanged?: () => void;
}

type PendingAction = 'apply' | 'profile' | 'back' | 'retryRollback' | null;

interface RollbackState {
  response: InteractiveSearchRollbackResponse;
  partial: boolean;
}

interface StaleSelectionNotice {
  seasonNumber: number | null;
  releaseId: string;
  title: string;
}

const getStaleNoticeScopeKey = (seasonNumber: number | null): string =>
  seasonNumber === null ? 'movie' : `season:${seasonNumber}`;

const InteractiveSearchModal = ({
  mode,
  sessionId,
  target,
  onBack,
  onClose,
  onRolledBackUnavailable,
  onComplete,
  onDataChanged,
}: InteractiveSearchModalProps) => {
  const intl = useIntl();
  const { addToast } = useToasts();
  const { notifyDataChanged } = useInteractiveSearch({ onDataChanged });
  const baseId = useId();
  const mediaType: 'movie' | 'tv' =
    target.mediaType === 'movie' ? 'movie' : 'tv';
  const isNewFlowRollbackAvailable =
    mode === 'new' && target.canRollback === true;
  const dialogRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const mountedRef = useRef(true);
  const movieControllerRef = useRef<AbortController | null>(null);
  const seasonControllersRef = useRef<Map<number, AbortController>>(new Map());

  const [movieState, setMovieState] = useState<SeasonRequestState>({
    status: 'idle',
  });
  const [selectedMovieRelease, setSelectedMovieRelease] =
    useState<InteractiveSearchRelease | null>(null);
  const [seasonStates, setSeasonStates] = useState<
    Record<number, SeasonRequestState>
  >({});
  const [expandedSeasons, setExpandedSeasons] = useState<
    Record<number, boolean>
  >({});
  const [selectedBySeason, setSelectedBySeason] = useState<
    Record<number, InteractiveSearchRelease[]>
  >({});
  const [fillRemaining, setFillRemaining] = useState(false);
  const [truncatedConfirmed, setTruncatedConfirmed] = useState(false);
  const [grabFeedback, setGrabFeedback] =
    useState<InteractiveSearchGrabResponse | null>(null);
  const [grabRequestError, setGrabRequestError] =
    useState<InteractiveSearchApiErrorInfo | null>(null);
  const [useProfileConfirmOpen, setUseProfileConfirmOpen] = useState(false);
  const [useProfileErrors, setUseProfileErrors] = useState<string[]>([]);
  const [useProfileRequestError, setUseProfileRequestError] =
    useState<InteractiveSearchApiErrorInfo | null>(null);
  const [pendingAction, setPendingAction] = useState<PendingAction>(null);
  const [rollbackState, setRollbackState] = useState<RollbackState | null>(
    null
  );
  const [staleSelectionNotices, setStaleSelectionNotices] = useState<
    StaleSelectionNotice[]
  >([]);

  useLockBodyScroll(true);

  useEffect(() => {
    mountedRef.current = true;
    const seasonControllers = seasonControllersRef.current;

    return () => {
      mountedRef.current = false;
      movieControllerRef.current?.abort();
      movieControllerRef.current = null;
      seasonControllers.forEach((controller) => controller.abort());
      seasonControllers.clear();
    };
  }, []);

  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus();

    return () => {
      previousFocus?.focus?.();
    };
  }, []);

  const abortAllSearches = useCallback(() => {
    movieControllerRef.current?.abort();
    movieControllerRef.current = null;
    seasonControllersRef.current.forEach((controller) => controller.abort());
    seasonControllersRef.current.clear();
  }, []);

  const clearStaleSelectionNotice = useCallback(
    (seasonNumber: number | null) => {
      setStaleSelectionNotices((previous) => {
        if (previous.length === 0) {
          return previous;
        }

        const scopeKey = getStaleNoticeScopeKey(seasonNumber);
        const next = previous.filter(
          (notice) => getStaleNoticeScopeKey(notice.seasonNumber) !== scopeKey
        );

        return next.length === previous.length ? previous : next;
      });
    },
    []
  );

  const fetchMovieReleases = useCallback(
    async (refresh = false) => {
      if (movieControllerRef.current && !refresh) {
        return;
      }

      movieControllerRef.current?.abort();
      const controller = new AbortController();
      movieControllerRef.current = controller;
      setMovieState({ status: 'loading' });

      if (refresh) {
        setGrabRequestError(null);
      }

      try {
        const response = await axios.get<InteractiveSearchReleasesResponse>(
          `/api/v1/interactiveSearch/session/${encodeURIComponent(
            sessionId
          )}/releases`,
          {
            params: refresh ? { refresh: true } : undefined,
            signal: controller.signal,
          }
        );

        if (movieControllerRef.current !== controller || !mountedRef.current) {
          return;
        }

        movieControllerRef.current = null;
        clearStaleSelectionNotice(null);
        setMovieState({ status: 'success', data: response.data });
      } catch (error) {
        if (movieControllerRef.current !== controller || !mountedRef.current) {
          return;
        }

        movieControllerRef.current = null;

        if (isInteractiveSearchAbort(error)) {
          setMovieState({ status: 'idle' });
          return;
        }

        setMovieState({
          status: 'error',
          error: extractInteractiveSearchError(error),
        });
      }
    },
    [clearStaleSelectionNotice, sessionId]
  );

  const fetchSeasonReleases = useCallback(
    async (seasonNumber: number, refresh = false) => {
      const existingController = seasonControllersRef.current.get(seasonNumber);

      if (existingController && !refresh) {
        return;
      }

      existingController?.abort();
      const controller = new AbortController();
      seasonControllersRef.current.set(seasonNumber, controller);
      setSeasonStates((previous) => ({
        ...previous,
        [seasonNumber]: {
          status: 'loading',
          data: previous[seasonNumber]?.data,
        },
      }));

      if (refresh) {
        setGrabRequestError(null);
      }

      try {
        const response = await axios.get<InteractiveSearchReleasesResponse>(
          `/api/v1/interactiveSearch/session/${encodeURIComponent(
            sessionId
          )}/releases`,
          {
            params: {
              seasonNumber,
              ...(refresh ? { refresh: true } : {}),
            },
            signal: controller.signal,
          }
        );

        if (
          seasonControllersRef.current.get(seasonNumber) !== controller ||
          !mountedRef.current
        ) {
          return;
        }

        seasonControllersRef.current.delete(seasonNumber);
        clearStaleSelectionNotice(seasonNumber);
        setSeasonStates((previous) => ({
          ...previous,
          [seasonNumber]: { status: 'success', data: response.data },
        }));
      } catch (error) {
        if (
          seasonControllersRef.current.get(seasonNumber) !== controller ||
          !mountedRef.current
        ) {
          return;
        }

        seasonControllersRef.current.delete(seasonNumber);

        if (isInteractiveSearchAbort(error)) {
          setSeasonStates((previous) => {
            const current = previous[seasonNumber];

            if (current?.data) {
              return {
                ...previous,
                [seasonNumber]: { status: 'success', data: current.data },
              };
            }

            return { ...previous, [seasonNumber]: { status: 'idle' } };
          });
          return;
        }

        setSeasonStates((previous) => ({
          ...previous,
          [seasonNumber]: {
            status: 'error',
            error: extractInteractiveSearchError(error),
          },
        }));
      }
    },
    [clearStaleSelectionNotice, sessionId]
  );

  useEffect(() => {
    if (mediaType !== 'movie') {
      return;
    }

    void fetchMovieReleases(false);

    return () => {
      movieControllerRef.current?.abort();
      movieControllerRef.current = null;
    };
  }, [fetchMovieReleases, mediaType]);

  const seasons = useMemo(() => getSeasonScope(target, mode), [target, mode]);
  const useProfileSeasons = useMemo(
    () => getUseProfileSeasonNumbers(target, mode),
    [target, mode]
  );
  const activeRequestedSeasonSet = useMemo(
    () => new Set(getActiveRequestedSeasonNumbers(target)),
    [target]
  );

  useEffect(() => {
    const applyStaleSelectionNotices = (
      removals: {
        seasonNumber: number | null;
        release: InteractiveSearchRelease;
      }[]
    ) => {
      if (removals.length === 0) {
        return;
      }

      setStaleSelectionNotices((previous) => {
        const affectedScopes = new Set(
          removals.map(({ seasonNumber }) =>
            getStaleNoticeScopeKey(seasonNumber)
          )
        );
        const retained = previous.filter(
          (notice) =>
            !affectedScopes.has(getStaleNoticeScopeKey(notice.seasonNumber))
        );

        return [
          ...retained,
          ...removals.map(({ seasonNumber, release }) => ({
            seasonNumber,
            releaseId: release.id,
            title: release.title,
          })),
        ];
      });

      const details = removals
        .map(({ seasonNumber, release }) =>
          seasonNumber === null
            ? release.title
            : `${getSeasonDisplayName(intl, seasonNumber)} — ${release.title}`
        )
        .join('; ');

      addToast(
        intl.formatMessage(messages.staleSelectionRemovedToast, { details }),
        { appearance: 'warning', autoDismiss: true }
      );
    };

    if (mediaType === 'movie') {
      if (!movieState.data || !selectedMovieRelease) {
        return;
      }

      if (
        movieState.data.releases.some(
          (release) => release.id === selectedMovieRelease.id
        )
      ) {
        return;
      }

      const removed = selectedMovieRelease;
      setSelectedMovieRelease(null);
      applyStaleSelectionNotices([{ seasonNumber: null, release: removed }]);
      return;
    }

    const removals: {
      seasonNumber: number;
      release: InteractiveSearchRelease;
    }[] = [];
    let nextSelectedBySeason: Record<
      number,
      InteractiveSearchRelease[]
    > | null = null;

    for (const season of seasons) {
      const seasonNumber = season.seasonNumber;
      const data = seasonStates[seasonNumber]?.data;
      const selected = selectedBySeason[seasonNumber];

      if (!data || !selected || selected.length === 0) {
        continue;
      }

      const reconciliation = reconcileReleaseSelections(
        selected,
        data.releases
      );

      if (reconciliation.removedReleases.length === 0) {
        continue;
      }

      if (!nextSelectedBySeason) {
        nextSelectedBySeason = { ...selectedBySeason };
      }
      nextSelectedBySeason[seasonNumber] = reconciliation.selectedReleases;

      for (const release of reconciliation.removedReleases) {
        removals.push({ seasonNumber, release });
      }
    }

    if (nextSelectedBySeason) {
      setSelectedBySeason(nextSelectedBySeason);
      applyStaleSelectionNotices(removals);
    }
  }, [
    addToast,
    intl,
    mediaType,
    movieState.data,
    seasons,
    seasonStates,
    selectedBySeason,
    selectedMovieRelease,
  ]);

  const tvValidation = useMemo(
    () =>
      validateTvSelections(
        mediaType === 'tv'
          ? seasons.map((season) => {
              const state = seasonStates[season.seasonNumber];

              return {
                seasonNumber: season.seasonNumber,
                selectedReleases: selectedBySeason[season.seasonNumber] ?? [],
                episodes: state?.data?.episodes,
                episodeCount: season.episodeCount,
                truncated: state?.data?.truncated ?? false,
              };
            })
          : []
      ),
    [mediaType, seasons, seasonStates, selectedBySeason]
  );

  const seasonCoverageByNumber = useMemo(
    () =>
      new Map(
        tvValidation.seasons.map((coverage) => [
          coverage.seasonNumber,
          coverage,
        ])
      ),
    [tvValidation]
  );

  const movieValidation = useMemo(
    () =>
      validateMovieSelection(
        selectedMovieRelease ? [selectedMovieRelease.id] : []
      ),
    [selectedMovieRelease]
  );

  const hasTruncatedData = useMemo(
    () =>
      hasTruncatedReleaseData({
        mediaType,
        movieTruncated: movieState.data?.truncated,
        seasonTruncated: Object.fromEntries(
          Object.entries(seasonStates).map(([seasonNumber, state]) => [
            Number(seasonNumber),
            state.data?.truncated,
          ])
        ),
      }),
    [mediaType, movieState.data?.truncated, seasonStates]
  );

  useEffect(() => {
    if (!hasTruncatedData) {
      setTruncatedConfirmed(false);
    }
  }, [hasTruncatedData]);

  useEffect(() => {
    if (!tvValidation.canFillRemaining && fillRemaining) {
      setFillRemaining(false);
    }
  }, [fillRemaining, tvValidation.canFillRemaining]);

  useEffect(() => {
    if (
      grabFeedback ||
      grabRequestError ||
      useProfileErrors.length > 0 ||
      useProfileRequestError
    ) {
      contentRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [
    grabFeedback,
    grabRequestError,
    useProfileErrors.length,
    useProfileRequestError,
  ]);

  const grabErrorsBySeason = useMemo(() => {
    const movie: InteractiveSearchGrabErrorMap = {};
    const tv: Record<number, InteractiveSearchGrabErrorMap> = {};

    if (grabFeedback) {
      for (const result of grabFeedback.results) {
        if (!result.success && result.error) {
          if (
            result.seasonNumber !== null &&
            result.seasonNumber !== undefined
          ) {
            tv[result.seasonNumber] = {
              ...(tv[result.seasonNumber] ?? {}),
              [result.releaseId]: result.error,
            };
          } else {
            movie[result.releaseId] = result.error;
          }
        }
      }
    }

    return { movie, tv };
  }, [grabFeedback]);

  const selectionsBySeasonIds = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(selectedBySeason).map(([seasonNumber, releases]) => [
          Number(seasonNumber),
          releases.map((release) => release.id),
        ])
      ) as Record<number, string[]>,
    [selectedBySeason]
  );

  const hasExpiredGrabError =
    isReleaseExpiredCode(grabRequestError?.code) ||
    Boolean(
      grabFeedback?.results.some(
        (result) =>
          !result.success &&
          result.error &&
          isReleaseExpiredCode(result.error.code)
      )
    );

  const isRefreshingReleases =
    mediaType === 'movie'
      ? movieState.status === 'loading'
      : Object.values(seasonStates).some((state) => state.status === 'loading');

  const findReleaseTitle = useCallback(
    (releaseId: string, seasonNumber: number | null): string => {
      if (seasonNumber !== null) {
        const loaded = seasonStates[seasonNumber]?.data?.releases.find(
          (release) => release.id === releaseId
        );

        if (loaded) {
          return loaded.title;
        }

        const selected = selectedBySeason[seasonNumber]?.find(
          (release) => release.id === releaseId
        );

        return selected?.title ?? releaseId;
      }

      const loaded = movieState.data?.releases.find(
        (release) => release.id === releaseId
      );

      if (loaded) {
        return loaded.title;
      }

      return selectedMovieRelease?.id === releaseId
        ? selectedMovieRelease.title
        : releaseId;
    },
    [
      movieState.data?.releases,
      seasonStates,
      selectedBySeason,
      selectedMovieRelease,
    ]
  );

  const handleToggleSeason = (seasonNumber: number) => {
    if (expandedSeasons[seasonNumber]) {
      setExpandedSeasons((previous) => ({
        ...previous,
        [seasonNumber]: false,
      }));
      const controller = seasonControllersRef.current.get(seasonNumber);

      if (controller) {
        seasonControllersRef.current.delete(seasonNumber);
        controller.abort();
        setSeasonStates((previous) => {
          const current = previous[seasonNumber];

          if (current?.status === 'loading') {
            return {
              ...previous,
              [seasonNumber]: current.data
                ? { status: 'success', data: current.data }
                : { status: 'idle' },
            };
          }

          return previous;
        });
      }
      return;
    }

    setExpandedSeasons((previous) => ({
      ...previous,
      [seasonNumber]: true,
    }));

    const state = seasonStates[seasonNumber];

    if (!state || state.status === 'idle') {
      void fetchSeasonReleases(seasonNumber, false);
    }
  };

  const handleToggleRelease = (
    seasonNumber: number,
    release: InteractiveSearchRelease
  ) => {
    setSelectedBySeason((previous) => {
      const current = previous[seasonNumber] ?? [];
      const isSelected = current.some((selected) => selected.id === release.id);

      if (isSelected) {
        return {
          ...previous,
          [seasonNumber]: current.filter(
            (selected) => selected.id !== release.id
          ),
        };
      }

      if (
        getSeasonReleaseConflict({
          seasonNumber,
          release,
          selectedReleases: current,
        })
      ) {
        return previous;
      }

      return { ...previous, [seasonNumber]: [...current, release] };
    });
  };

  const handleApply = async () => {
    if (pendingAction !== null) {
      return;
    }

    if (mediaType === 'movie') {
      if (!movieValidation.valid || !selectedMovieRelease) {
        return;
      }
    } else if (!tvValidation.valid) {
      return;
    }

    if (hasTruncatedData && !truncatedConfirmed) {
      return;
    }

    setPendingAction('apply');
    setGrabFeedback(null);
    setGrabRequestError(null);
    setUseProfileErrors([]);
    setUseProfileRequestError(null);

    const selections =
      mediaType === 'movie'
        ? buildGrabSelections({
            mediaType: 'movie',
            movieReleaseIds: selectedMovieRelease
              ? [selectedMovieRelease.id]
              : [],
          })
        : buildGrabSelections({
            mediaType: 'tv',
            selectionsBySeason: selectionsBySeasonIds,
          });
    const fillRemainingForGrab =
      mediaType === 'tv' && tvValidation.canFillRemaining && fillRemaining;

    try {
      const response = await axios.post<InteractiveSearchGrabResponse>(
        `/api/v1/interactiveSearch/session/${encodeURIComponent(
          sessionId
        )}/grab`,
        {
          selections,
          fillRemaining: fillRemainingForGrab,
        }
      );

      if (!mountedRef.current) {
        return;
      }

      const data = response.data;

      if (data.status === 'success') {
        addToast(
          intl.formatMessage(messages.toastApplySuccess, {
            serverName: target.serverName,
          }),
          { appearance: 'success', autoDismiss: true }
        );
        await notifyDataChanged();

        if (!mountedRef.current) {
          return;
        }

        onComplete?.();
        onClose();
        return;
      }

      setGrabFeedback(data);
      await notifyDataChanged();
    } catch (error) {
      if (!mountedRef.current) {
        return;
      }

      setGrabRequestError(extractInteractiveSearchError(error));
    } finally {
      if (mountedRef.current) {
        setPendingAction(null);
      }
    }
  };

  const executeUseProfileSettings = async () => {
    if (pendingAction !== null) {
      return;
    }

    setUseProfileConfirmOpen(false);
    setPendingAction('profile');
    setUseProfileErrors([]);
    setUseProfileRequestError(null);

    const seasonsForProfile =
      mediaType === 'tv' && useProfileSeasons && useProfileSeasons.length > 0
        ? { seasons: useProfileSeasons }
        : {};

    try {
      const response = await axios.post<InteractiveSearchUseProfileResponse>(
        `/api/v1/interactiveSearch/session/${encodeURIComponent(
          sessionId
        )}/use-profile-settings`,
        seasonsForProfile
      );

      if (!mountedRef.current) {
        return;
      }

      const data = response.data;
      const errors: string[] = [];

      for (const error of data.errors ?? []) {
        if (error) {
          errors.push(error);
        }
      }

      for (const seasonSearch of data.searches?.seasons ?? []) {
        if (seasonSearch.error) {
          errors.push(
            intl.formatMessage(messages.seasonSearchError, {
              season: getSeasonDisplayName(intl, seasonSearch.seasonNumber),
              error: seasonSearch.error,
            })
          );
        }
      }

      if (mediaType === 'movie' && data.searches?.movie === false) {
        errors.push(intl.formatMessage(messages.movieSearchNotTriggered));
      }

      await notifyDataChanged();

      if (!mountedRef.current) {
        return;
      }

      if (data.success) {
        if (errors.length > 0) {
          addToast(
            intl.formatMessage(messages.toastUseProfilePartialErrorsDetails, {
              errors: ensureSentence(errors.join(' ')),
            }),
            { appearance: 'warning', autoDismiss: true }
          );
        } else {
          addToast(intl.formatMessage(messages.toastUseProfileSuccess), {
            appearance: 'success',
            autoDismiss: true,
          });
        }
        onComplete?.();
        onClose();
        return;
      }

      setUseProfileErrors(
        errors.length > 0 ? errors : [intl.formatMessage(messages.genericError)]
      );
    } catch (error) {
      if (!mountedRef.current) {
        return;
      }

      setUseProfileRequestError(extractInteractiveSearchError(error));
    } finally {
      if (mountedRef.current) {
        setPendingAction(null);
      }
    }
  };

  const handleRetryRollback = async () => {
    if (pendingAction !== null) {
      return;
    }

    setPendingAction('retryRollback');

    try {
      const response = await axios.delete<InteractiveSearchRollbackResponse>(
        `/api/v1/interactiveSearch/session/${encodeURIComponent(sessionId)}`
      );

      if (!mountedRef.current) {
        return;
      }

      const data = response.data;

      if (data.rolledBack) {
        await notifyDataChanged();

        if (!mountedRef.current) {
          return;
        }

        if (onBack) {
          onBack();
        } else {
          onClose();
        }
        return;
      }

      setRollbackState({
        response: data,
        partial: isPartialRollbackResponse(data),
      });
      onRolledBackUnavailable?.(data);
      await notifyDataChanged();
    } catch (error) {
      if (!mountedRef.current) {
        return;
      }

      const errorInfo = extractInteractiveSearchError(error);
      const reason =
        errorInfo.code === 'session_expired'
          ? 'session_expired'
          : 'rollback_failed';
      const previous = rollbackState?.response;
      const data: InteractiveSearchRollbackResponse = {
        rolledBack: false,
        reason,
        keptTitle: true,
        deletedRequest: previous?.deletedRequest ?? false,
        removedFromArr: previous?.removedFromArr ?? false,
        message: errorInfo.message || previous?.message,
      };

      setRollbackState({
        response: data,
        partial: reason !== 'session_expired',
      });
    } finally {
      if (mountedRef.current) {
        setPendingAction(null);
      }
    }
  };

  const handleBackOrClose = useCallback(async () => {
    if (pendingAction !== null) {
      return;
    }

    if (rollbackState) {
      onClose();
      return;
    }

    abortAllSearches();

    if (!isNewFlowRollbackAvailable) {
      if (mode === 'new') {
        // New flow started on a pre-existing ARR title: Close ends the flow
        // without rollback. Session cleanup is best effort only.
        void axios
          .delete(
            `/api/v1/interactiveSearch/session/${encodeURIComponent(sessionId)}`
          )
          .catch(() => {
            // Best-effort cleanup only; Close must not imply rollback.
          });
        onClose();
        return;
      }

      setPendingAction('back');

      try {
        await axios.delete(
          `/api/v1/interactiveSearch/session/${encodeURIComponent(sessionId)}`
        );
      } catch {
        // Existing-title cleanup is best effort and must not block closing.
      }

      if (!mountedRef.current) {
        return;
      }

      setPendingAction(null);
      onClose();
      return;
    }

    setPendingAction('back');

    try {
      const response = await axios.delete<InteractiveSearchRollbackResponse>(
        `/api/v1/interactiveSearch/session/${encodeURIComponent(sessionId)}`
      );

      if (!mountedRef.current) {
        return;
      }

      const data = response.data;

      if (data.rolledBack) {
        await notifyDataChanged();

        if (!mountedRef.current) {
          return;
        }

        if (onBack) {
          onBack();
        } else {
          onClose();
        }
        return;
      }

      setRollbackState({
        response: data,
        partial: isPartialRollbackResponse(data),
      });
      onRolledBackUnavailable?.(data);
      await notifyDataChanged();
    } catch (error) {
      if (!mountedRef.current) {
        return;
      }

      const errorInfo = extractInteractiveSearchError(error);
      const reason =
        errorInfo.code === 'session_expired'
          ? 'session_expired'
          : 'rollback_failed';
      const data: InteractiveSearchRollbackResponse = {
        rolledBack: false,
        reason,
        keptTitle: true,
        deletedRequest: false,
        removedFromArr: false,
        message: errorInfo.message || undefined,
      };

      setRollbackState({
        response: data,
        partial: reason !== 'session_expired',
      });
      onRolledBackUnavailable?.(data);
      await notifyDataChanged();
    } finally {
      if (mountedRef.current) {
        setPendingAction(null);
      }
    }
  }, [
    abortAllSearches,
    isNewFlowRollbackAvailable,
    mode,
    notifyDataChanged,
    onBack,
    onClose,
    onRolledBackUnavailable,
    pendingAction,
    rollbackState,
    sessionId,
  ]);

  const handleRefreshExpired = () => {
    if (mediaType === 'movie') {
      void fetchMovieReleases(true);
      return;
    }

    const seasonsToRefresh = new Set<number>();

    if (grabFeedback) {
      for (const result of grabFeedback.results) {
        if (
          !result.success &&
          result.error &&
          isReleaseExpiredCode(result.error.code) &&
          result.seasonNumber !== null &&
          result.seasonNumber !== undefined
        ) {
          seasonsToRefresh.add(result.seasonNumber);
        }
      }
    }

    if (seasonsToRefresh.size === 0) {
      for (const season of seasons) {
        if (
          selectedBySeason[season.seasonNumber]?.length ||
          seasonStates[season.seasonNumber]?.data
        ) {
          seasonsToRefresh.add(season.seasonNumber);
        }
      }
    }

    seasonsToRefresh.forEach((seasonNumber) => {
      void fetchSeasonReleases(seasonNumber, true);
    });
    setGrabRequestError(null);
  };

  useClickOutside(dialogRef, () => {
    void handleBackOrClose();
  });

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        void handleBackOrClose();
        return;
      }

      if (event.key !== 'Tab') {
        return;
      }

      const dialog = dialogRef.current;

      if (!dialog) {
        return;
      }

      const focusable = Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      ).filter(
        (element) =>
          element.offsetParent !== null || element === document.activeElement
      );

      if (focusable.length === 0) {
        event.preventDefault();
        dialog.focus();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];

      if (!dialog.contains(document.activeElement)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown, true);

    return () => document.removeEventListener('keydown', handleKeyDown, true);
  }, [handleBackOrClose]);

  const dialogTitleId = `${baseId}-title`;
  const pending = pendingAction !== null;
  const isApplying = pendingAction === 'apply';
  const isApplyingProfile = pendingAction === 'profile';
  const isRetryingRollback = pendingAction === 'retryRollback';
  const isBackAction = isNewFlowRollbackAvailable && !rollbackState;
  const applyDisabled =
    pending ||
    (mediaType === 'movie' ? !movieValidation.valid : !tvValidation.valid) ||
    (hasTruncatedData && !truncatedConfirmed);

  const selectedSeasonCoverages = tvValidation.seasons.filter(
    (coverage) => coverage.selectionCount > 0
  );
  const canFillRemaining = mediaType === 'tv' && tvValidation.canFillRemaining;

  const useProfileConfirmDescription = useMemo(() => {
    if (mediaType === 'movie') {
      return intl.formatMessage(messages.useProfileConfirmMovieDescription);
    }

    if (!useProfileSeasons || useProfileSeasons.length === 0) {
      return intl.formatMessage(messages.useProfileConfirmTvAllDescription);
    }

    const seasonNames = useProfileSeasons.map((seasonNumber) =>
      getSeasonDisplayName(intl, seasonNumber)
    );

    return intl.formatMessage(messages.useProfileConfirmTvSeasonsDescription, {
      seasons: intl.formatList(seasonNames, { type: 'unit' }),
    });
  }, [intl, mediaType, useProfileSeasons]);

  const renderSeason = (
    season: NonNullable<InteractiveSearchTarget['seasons']>[number],
    index: number
  ) => {
    const seasonNumber = season.seasonNumber;
    const state = seasonStates[seasonNumber];
    const coverage =
      seasonCoverageByNumber.get(seasonNumber) ??
      getSeasonCoverage({
        seasonNumber,
        selectedReleases: selectedBySeason[seasonNumber] ?? [],
        episodes: state?.data?.episodes,
        episodeCount: season.episodeCount,
        truncated: state?.data?.truncated ?? false,
      });

    return (
      <SeasonSection
        key={seasonNumber}
        season={season}
        searchState={state ?? { status: 'idle' }}
        expanded={Boolean(expandedSeasons[seasonNumber])}
        onToggleExpand={() => handleToggleSeason(seasonNumber)}
        onRetrySearch={(refresh) => {
          void fetchSeasonReleases(seasonNumber, refresh);
        }}
        selectedReleases={selectedBySeason[seasonNumber] ?? []}
        onToggleRelease={(release) =>
          handleToggleRelease(seasonNumber, release)
        }
        coverage={coverage}
        errorsByReleaseId={grabErrorsBySeason.tv[seasonNumber] ?? {}}
        fillRemaining={fillRemaining && canFillRemaining}
        isRequested={
          mode === 'existing' && activeRequestedSeasonSet.has(seasonNumber)
        }
        idPrefix={`${baseId}-season-${seasonNumber}-${index}`}
      />
    );
  };

  return ReactDOM.createPortal(
    <div className="fixed inset-0 z-[100] flex items-end justify-center bg-gray-900/80 sm:items-center sm:p-4">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={dialogTitleId}
        tabIndex={-1}
        className="relative flex max-h-[100dvh] w-full flex-col overflow-hidden rounded-t-lg bg-gray-800 text-left text-gray-300 shadow-xl ring-1 ring-gray-700 focus:outline-none sm:max-h-[90vh] sm:max-w-5xl sm:rounded-lg"
      >
        <header className="flex items-start justify-between gap-3 border-b border-gray-700 px-4 py-4 sm:px-6">
          <div className="min-w-0">
            <h2
              id={dialogTitleId}
              className="truncate text-xl font-bold text-white sm:text-2xl"
            >
              {intl.formatMessage(messages.modalTitle)}
            </h2>
            <p className="mt-1 truncate text-sm text-gray-300">
              {target.title}{' '}
              <span className="text-gray-400">
                · {target.serverName}
                {target.is4k ? ` · ${intl.formatMessage(messages.fourK)}` : ''}
              </span>
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              void handleBackOrClose();
            }}
            disabled={pending}
            aria-label={intl.formatMessage(
              isBackAction ? messages.back : messages.close
            )}
            className="rounded-md p-1.5 text-gray-400 transition hover:bg-gray-700 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <XMarkIcon className="h-6 w-6" />
          </button>
        </header>

        <div
          ref={contentRef}
          className="flex-1 overflow-y-auto px-4 py-4 sm:px-6"
        >
          {rollbackState ? (
            <div role="alert">
              <Alert
                title={intl.formatMessage(
                  rollbackState.partial
                    ? messages.rollbackPartialTitle
                    : messages.rollbackKeptTitle
                )}
                type={rollbackState.partial ? 'error' : 'warning'}
              >
                <p>
                  {getRollbackReasonMessage(
                    intl,
                    rollbackState.response.reason,
                    target.serverName
                  )}
                </p>
                {rollbackState.partial && (
                  <p className="mt-2">
                    {intl.formatMessage(messages.rollbackPartialDescription)}
                  </p>
                )}
                {rollbackState.response.message && (
                  <p className="mt-2">
                    {ensureSentence(rollbackState.response.message)}
                  </p>
                )}
                <ul className="mt-2 list-disc space-y-0.5 pl-4">
                  <li>
                    {intl.formatMessage(
                      rollbackState.response.deletedRequest
                        ? messages.rollbackRequestDeleted
                        : messages.rollbackRequestKept
                    )}
                  </li>
                  <li>
                    {intl.formatMessage(
                      rollbackState.response.removedFromArr
                        ? messages.rollbackTitleRemoved
                        : messages.rollbackTitleKept,
                      { serverName: target.serverName }
                    )}
                  </li>
                </ul>
              </Alert>
            </div>
          ) : (
            <>
              {staleSelectionNotices.length > 0 && (
                <div role="status" aria-live="polite" className="mb-4">
                  <Alert
                    title={intl.formatMessage(messages.staleSelectionTitle)}
                    type="warning"
                  >
                    <ul className="list-disc space-y-0.5 pl-4">
                      {staleSelectionNotices.map((notice) => (
                        <li
                          key={`${getStaleNoticeScopeKey(
                            notice.seasonNumber
                          )}-${notice.releaseId}`}
                        >
                          {notice.seasonNumber === null
                            ? intl.formatMessage(
                                messages.staleSelectionRemovedMovie,
                                { title: notice.title }
                              )
                            : intl.formatMessage(
                                messages.staleSelectionRemovedSeason,
                                {
                                  season: getSeasonDisplayName(
                                    intl,
                                    notice.seasonNumber
                                  ),
                                  title: notice.title,
                                }
                              )}
                        </li>
                      ))}
                    </ul>
                  </Alert>
                </div>
              )}

              {mode === 'new' && (
                <div className="mb-4">
                  <Alert type="info">
                    {intl.formatMessage(
                      target.createdByFlow
                        ? messages.newFlowNotice
                        : messages.newFlowExistingTitleNotice,
                      { serverName: target.serverName }
                    )}
                  </Alert>
                </div>
              )}

              {grabRequestError && (
                <div role="alert" className="mb-4">
                  <Alert
                    title={intl.formatMessage(messages.grabRequestFailedTitle)}
                    type="error"
                  >
                    <p>{getErrorMessage(intl, grabRequestError)}</p>
                    <p className="mt-1 font-mono text-xs">
                      {intl.formatMessage(messages.errorCode, {
                        code: grabRequestError.code,
                      })}
                    </p>
                    {getGrabErrorHint(intl, grabRequestError) && (
                      <p className="mt-2">
                        {getGrabErrorHint(intl, grabRequestError)}
                      </p>
                    )}
                    {isReleaseExpiredCode(grabRequestError.code) && (
                      <div className="mt-3">
                        <Button
                          type="button"
                          buttonType="default"
                          buttonSize="sm"
                          onClick={handleRefreshExpired}
                          disabled={isRefreshingReleases}
                        >
                          <ArrowPathIcon className="mr-1.5 h-4 w-4" />
                          {intl.formatMessage(messages.refreshReleases)}
                        </Button>
                      </div>
                    )}
                  </Alert>
                </div>
              )}

              {grabFeedback && (
                <div role="alert" className="mb-4">
                  <Alert
                    title={intl.formatMessage(
                      grabFeedback.status === 'partial'
                        ? messages.grabPartialTitle
                        : messages.grabFailedTitle
                    )}
                    type="error"
                  >
                    <p>
                      {ensureSentence(
                        grabFeedback.message ||
                          intl.formatMessage(
                            grabFeedback.status === 'partial'
                              ? messages.grabPartialDescription
                              : messages.grabFailedDescription
                          )
                      )}
                    </p>
                    <p className="mt-1">
                      {intl.formatMessage(
                        grabFeedback.status === 'partial'
                          ? messages.grabPartialDescription
                          : messages.grabFailedDescription
                      )}
                    </p>
                    {grabFeedback.results.some((result) => !result.success) && (
                      <ul className="mt-2 list-disc space-y-1 pl-4">
                        {grabFeedback.results
                          .filter((result) => !result.success)
                          .map((result, index) => {
                            const seasonPrefix =
                              result.seasonNumber !== null &&
                              result.seasonNumber !== undefined
                                ? `${getSeasonDisplayName(
                                    intl,
                                    result.seasonNumber
                                  )} — `
                                : '';
                            const title = findReleaseTitle(
                              result.releaseId,
                              result.seasonNumber ?? null
                            );
                            const message = result.error
                              ? getErrorMessage(intl, {
                                  message: result.error.message,
                                  code: result.error.code,
                                })
                              : intl.formatMessage(messages.errorGrabFailed);
                            const hint = result.error
                              ? getGrabErrorHint(intl, result.error)
                              : null;

                            return (
                              <li
                                key={`${result.releaseId}-${
                                  result.seasonNumber ?? 'movie'
                                }-${index}`}
                              >
                                <span>
                                  {seasonPrefix}
                                  {title}: {message}
                                </span>
                                {result.error && (
                                  <span className="ml-1 font-mono text-xs">
                                    (
                                    {intl.formatMessage(messages.errorCode, {
                                      code: result.error.code,
                                    })}
                                    )
                                  </span>
                                )}
                                {hint && <p className="text-xs">{hint}</p>}
                              </li>
                            );
                          })}
                      </ul>
                    )}
                    {hasExpiredGrabError && (
                      <div className="mt-3">
                        <Button
                          type="button"
                          buttonType="default"
                          buttonSize="sm"
                          onClick={handleRefreshExpired}
                          disabled={isRefreshingReleases}
                        >
                          <ArrowPathIcon className="mr-1.5 h-4 w-4" />
                          {intl.formatMessage(messages.refreshReleases)}
                        </Button>
                      </div>
                    )}
                    {grabFeedback.freeze?.errors?.length > 0 && (
                      <div className="mt-2">
                        <p className="font-semibold">
                          {intl.formatMessage(messages.freezeErrorsTitle)}
                        </p>
                        <ul className="mt-1 list-disc space-y-0.5 pl-4">
                          {grabFeedback.freeze.errors.map((error, index) => (
                            <li key={`freeze-error-${index}`}>{error}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {grabFeedback.fillRemaining?.seasons?.some(
                      (season) => season.error
                    ) && (
                      <div className="mt-2">
                        <p className="font-semibold">
                          {intl.formatMessage(messages.fillErrorsTitle)}
                        </p>
                        <ul className="mt-1 list-disc space-y-0.5 pl-4">
                          {grabFeedback.fillRemaining.seasons
                            .filter((season) => season.error)
                            .map((season) => (
                              <li key={`fill-error-${season.seasonNumber}`}>
                                {intl.formatMessage(
                                  messages.fillSeasonSummary,
                                  {
                                    seasonNumber: season.seasonNumber,
                                    missingCount:
                                      season.missingEpisodeNumbers.length,
                                  }
                                )}{' '}
                                — {season.error}{' '}
                                {intl.formatMessage(
                                  season.searchTriggered
                                    ? messages.fillSearchTriggered
                                    : messages.fillSearchNotTriggered
                                )}
                              </li>
                            ))}
                        </ul>
                      </div>
                    )}
                  </Alert>
                </div>
              )}

              {useProfileRequestError && (
                <div role="alert" className="mb-4">
                  <Alert
                    title={intl.formatMessage(messages.useProfileErrorsTitle)}
                    type="error"
                  >
                    <p>{getErrorMessage(intl, useProfileRequestError)}</p>
                    <p className="mt-1 font-mono text-xs">
                      {intl.formatMessage(messages.errorCode, {
                        code: useProfileRequestError.code,
                      })}
                    </p>
                  </Alert>
                </div>
              )}

              {useProfileErrors.length > 0 && (
                <div role="alert" className="mb-4">
                  <Alert
                    title={intl.formatMessage(messages.useProfileErrorsTitle)}
                    type="error"
                  >
                    <ul className="list-disc space-y-1 pl-4">
                      {useProfileErrors.map((error, index) => (
                        <li key={`use-profile-error-${index}`}>{error}</li>
                      ))}
                    </ul>
                  </Alert>
                </div>
              )}

              {mediaType === 'movie' ? (
                <>
                  {target.hasFile && (
                    <div className="mb-4">
                      <Alert
                        title={intl.formatMessage(
                          messages.existingFileMovieTitle
                        )}
                        type="warning"
                      >
                        {intl.formatMessage(
                          messages.existingFileMovieDescription
                        )}
                      </Alert>
                    </div>
                  )}

                  {movieState.status === 'loading' && (
                    <div
                      role="status"
                      aria-live="polite"
                      className="flex flex-col items-center justify-center gap-2 py-12 text-center"
                    >
                      <div className="h-12 w-12">
                        <SmallLoadingSpinner />
                      </div>
                      <p className="text-sm text-gray-300">
                        {intl.formatMessage(messages.searchingReleases)}
                      </p>
                    </div>
                  )}

                  {movieState.status === 'error' && (
                    <div role="alert">
                      <Alert
                        title={intl.formatMessage(messages.searchFailedTitle)}
                        type="error"
                      >
                        <p>{getErrorMessage(intl, movieState.error)}</p>
                        {movieState.error?.code && (
                          <p className="mt-1 font-mono text-xs">
                            {intl.formatMessage(messages.errorCode, {
                              code: movieState.error.code,
                            })}
                          </p>
                        )}
                        <div className="mt-3">
                          <Button
                            type="button"
                            buttonType="default"
                            buttonSize="sm"
                            onClick={() => {
                              void fetchMovieReleases(true);
                            }}
                          >
                            <ArrowPathIcon className="mr-1.5 h-4 w-4" />
                            {intl.formatMessage(messages.retrySearch)}
                          </Button>
                        </div>
                      </Alert>
                    </div>
                  )}

                  {movieState.status === 'success' && movieState.data && (
                    <>
                      {movieState.data.truncated && (
                        <div className="mb-4">
                          <Alert
                            title={intl.formatMessage(messages.truncatedTitle)}
                            type="warning"
                          >
                            {intl.formatMessage(messages.truncatedDescription)}
                          </Alert>
                        </div>
                      )}

                      {movieState.data.releases.length === 0 ? (
                        <div className="flex flex-col items-center gap-3 rounded-md border border-gray-700 bg-gray-900/40 p-6 text-center">
                          <p className="text-sm text-gray-300">
                            {intl.formatMessage(messages.movieNoReleases)}
                          </p>
                          <Button
                            type="button"
                            buttonType="ghost"
                            buttonSize="sm"
                            onClick={() => {
                              void fetchMovieReleases(true);
                            }}
                          >
                            <ArrowPathIcon className="mr-1.5 h-4 w-4" />
                            {intl.formatMessage(messages.refreshReleases)}
                          </Button>
                        </div>
                      ) : (
                        <>
                          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <h3 className="text-base font-semibold text-white">
                                {intl.formatMessage(
                                  messages.movieReleasesHeading
                                )}
                              </h3>
                              <p className="text-xs text-gray-400">
                                {intl.formatMessage(messages.moviePickHint)}
                              </p>
                            </div>
                            <Button
                              type="button"
                              buttonType="ghost"
                              buttonSize="sm"
                              onClick={() => {
                                void fetchMovieReleases(true);
                              }}
                              disabled={pending}
                            >
                              <ArrowPathIcon className="mr-1.5 h-4 w-4" />
                              {intl.formatMessage(messages.refreshReleases)}
                            </Button>
                          </div>
                          <ReleaseList
                            mediaType="movie"
                            releases={movieState.data.releases}
                            selectedReleases={
                              selectedMovieRelease ? [selectedMovieRelease] : []
                            }
                            onToggleRelease={setSelectedMovieRelease}
                            errorsByReleaseId={grabErrorsBySeason.movie}
                            idPrefix={`${baseId}-movie`}
                          />
                        </>
                      )}
                    </>
                  )}
                </>
              ) : seasons.length === 0 ? (
                <Alert type="warning">
                  {intl.formatMessage(messages.noSeasons)}
                </Alert>
              ) : (
                <>
                  {seasons.some((season) => season.hasFile) && (
                    <div className="mb-4">
                      <Alert
                        title={intl.formatMessage(
                          messages.existingFileSeasonTitle
                        )}
                        type="warning"
                      >
                        {intl.formatMessage(
                          messages.existingFileSeriesDescription
                        )}
                      </Alert>
                    </div>
                  )}
                  {hasTruncatedData && (
                    <div className="mb-4">
                      <Alert
                        title={intl.formatMessage(messages.truncatedTitle)}
                        type="warning"
                      >
                        {intl.formatMessage(messages.truncatedDescription)}
                      </Alert>
                    </div>
                  )}
                  <div className="space-y-3">
                    {seasons.map((season, index) =>
                      renderSeason(season, index)
                    )}
                  </div>
                </>
              )}
            </>
          )}
        </div>

        <footer className="border-t border-gray-700 bg-gray-800 px-4 py-3 sm:px-6">
          {rollbackState ? (
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
              <Button
                type="button"
                buttonType="default"
                onClick={onClose}
                disabled={pending}
              >
                {intl.formatMessage(messages.close)}
              </Button>
              {rollbackState.partial && (
                <Button
                  type="button"
                  buttonType="warning"
                  onClick={() => {
                    void handleRetryRollback();
                  }}
                  disabled={pending}
                >
                  <ArrowPathIcon className="mr-1.5 h-4 w-4" />
                  {intl.formatMessage(
                    isRetryingRollback
                      ? messages.retryingRollback
                      : messages.retryRollback
                  )}
                </Button>
              )}
            </div>
          ) : (
            <>
              {mediaType === 'tv' && (
                <div className="mb-3 max-h-48 overflow-y-auto rounded-md border border-gray-700 bg-gray-900/40 p-3">
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-300">
                    {intl.formatMessage(messages.selectionSummaryTitle)}
                  </p>
                  {selectedSeasonCoverages.length === 0 ? (
                    <p className="text-xs text-gray-400">
                      {intl.formatMessage(messages.selectionSummaryEmpty)}
                    </p>
                  ) : (
                    <ul className="space-y-1 text-xs text-gray-300">
                      {selectedSeasonCoverages.map((coverage) => (
                        <li key={coverage.seasonNumber}>
                          <span className="font-medium text-gray-200">
                            {getSeasonDisplayName(intl, coverage.seasonNumber)}:
                          </span>{' '}
                          <span>
                            {intl.formatMessage(messages.coveredEpisodes)}:{' '}
                            {coverage.episodeNumbers.length === 0
                              ? intl.formatMessage(
                                  messages.episodeDetailsUnavailable
                                )
                              : formatEpisodeRanges(
                                  intl,
                                  coverage.coveredEpisodeNumbers
                                ) || intl.formatMessage(messages.none)}
                          </span>
                          {coverage.episodeNumbers.length > 0 && (
                            <>
                              {' · '}
                              <span>
                                {intl.formatMessage(messages.missingEpisodes)}:{' '}
                                {coverage.missingEpisodeNumbers.length > 0
                                  ? formatEpisodeRanges(
                                      intl,
                                      coverage.missingEpisodeNumbers
                                    )
                                  : intl.formatMessage(
                                      messages.allEpisodesCovered
                                    )}
                              </span>
                            </>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                  {selectedSeasonCoverages.some(
                    (coverage) => coverage.missingEpisodeNumbers.length > 0
                  ) && (
                    <p className="mt-2 text-xs text-gray-400">
                      {intl.formatMessage(
                        fillRemaining && canFillRemaining
                          ? messages.fillRemainingOnDescription
                          : messages.fillRemainingOffDescription
                      )}
                    </p>
                  )}
                  <label className="mt-3 flex items-start gap-2 text-sm text-gray-200">
                    <input
                      type="checkbox"
                      checked={fillRemaining && canFillRemaining}
                      disabled={!canFillRemaining || pending}
                      onChange={(event) =>
                        setFillRemaining(event.target.checked)
                      }
                      className="mt-0.5 h-4 w-4 rounded border-gray-500 bg-gray-900 text-indigo-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 focus-visible:ring-offset-gray-800 disabled:cursor-not-allowed disabled:opacity-50"
                    />
                    <span>
                      {intl.formatMessage(messages.fillRemainingLabel)}
                    </span>
                  </label>
                  {!canFillRemaining && (
                    <p className="mt-1 text-xs text-yellow-300">
                      {intl.formatMessage(
                        messages.fillRemainingDisabledTruncated
                      )}
                    </p>
                  )}
                </div>
              )}

              {hasTruncatedData && (
                <div className="mb-3 rounded-md border border-yellow-500/50 bg-yellow-500/10 p-3">
                  <label className="flex items-start gap-2 text-sm text-yellow-100">
                    <input
                      type="checkbox"
                      checked={truncatedConfirmed}
                      disabled={pending}
                      onChange={(event) =>
                        setTruncatedConfirmed(event.target.checked)
                      }
                      className="mt-0.5 h-4 w-4 rounded border-gray-500 bg-gray-900 text-indigo-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 focus-visible:ring-offset-gray-800 disabled:cursor-not-allowed disabled:opacity-50"
                    />
                    <span>
                      {intl.formatMessage(messages.truncatedConfirmLabel)}
                    </span>
                  </label>
                </div>
              )}

              {useProfileConfirmOpen && (
                <div className="mb-3 rounded-md border border-indigo-500/60 bg-indigo-500/10 p-3">
                  <p className="text-sm font-semibold text-white">
                    {intl.formatMessage(messages.useProfileConfirmTitle)}
                  </p>
                  <p className="mt-1 text-sm text-gray-300">
                    {useProfileConfirmDescription}
                  </p>
                  <div className="mt-3 flex flex-wrap justify-end gap-2">
                    <Button
                      type="button"
                      buttonType="default"
                      buttonSize="sm"
                      onClick={() => setUseProfileConfirmOpen(false)}
                      disabled={pending}
                    >
                      {intl.formatMessage(messages.cancel)}
                    </Button>
                    <Button
                      type="button"
                      buttonType="primary"
                      buttonSize="sm"
                      onClick={() => {
                        void executeUseProfileSettings();
                      }}
                      disabled={pending}
                    >
                      {intl.formatMessage(
                        isApplyingProfile
                          ? messages.usingProfileSettings
                          : messages.confirm
                      )}
                    </Button>
                  </div>
                </div>
              )}

              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
                <Button
                  type="button"
                  buttonType="default"
                  onClick={() => {
                    void handleBackOrClose();
                  }}
                  disabled={pending}
                >
                  {intl.formatMessage(
                    isBackAction ? messages.back : messages.close
                  )}
                </Button>
                {!useProfileConfirmOpen && (
                  <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center">
                    <Button
                      type="button"
                      buttonType="default"
                      onClick={() => {
                        setUseProfileErrors([]);
                        setUseProfileRequestError(null);
                        setUseProfileConfirmOpen(true);
                      }}
                      disabled={pending}
                    >
                      {intl.formatMessage(
                        isApplyingProfile
                          ? messages.usingProfileSettings
                          : messages.useProfileSettings
                      )}
                    </Button>
                    <Button
                      type="button"
                      buttonType="primary"
                      onClick={() => {
                        void handleApply();
                      }}
                      disabled={applyDisabled}
                    >
                      {intl.formatMessage(
                        isApplying ? messages.applying : messages.apply
                      )}
                    </Button>
                  </div>
                )}
              </div>
            </>
          )}
        </footer>
      </div>
    </div>,
    document.body
  );
};

export default InteractiveSearchModal;
