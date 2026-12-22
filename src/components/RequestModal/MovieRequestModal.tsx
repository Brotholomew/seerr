import Alert from '@app/components/Common/Alert';
import Modal from '@app/components/Common/Modal';
import InteractiveSearchModal from '@app/components/InteractiveSearch';
import type { RequestOverrides } from '@app/components/RequestModal/AdvancedRequester';
import AdvancedRequester from '@app/components/RequestModal/AdvancedRequester';
import QuotaDisplay from '@app/components/RequestModal/QuotaDisplay';
import useToasts from '@app/hooks/useToasts';
import { useUser } from '@app/hooks/useUser';
import globalMessages from '@app/i18n/globalMessages';
import defineMessages from '@app/utils/defineMessages';
import { canUseNewInteractiveSearch } from '@app/utils/interactiveSearchPermissions';
import { TransitionChild } from '@headlessui/react';
import { MediaStatus } from '@server/constants/media';
import type { MediaRequest } from '@server/entity/MediaRequest';
import type { NonFunctionProperties } from '@server/interfaces/api/common';
import type {
  InteractiveSearchCreateResponse,
  InteractiveSearchErrorResponse,
  InteractiveSearchTarget,
} from '@server/interfaces/api/interactiveSearchInterfaces';
import type { QuotaResponse } from '@server/interfaces/api/userInterfaces';
import { Permission } from '@server/lib/permissions';
import type { MovieDetails } from '@server/models/Movie';
import axios from 'axios';
import { useCallback, useEffect, useState } from 'react';
import type { IntlShape } from 'react-intl';
import { useIntl } from 'react-intl';
import useSWR, { mutate } from 'swr';

const messages = defineMessages('components.RequestModal', {
  requestadmin: 'This request will be approved automatically.',
  requestSuccess: '<strong>{title}</strong> requested successfully!',
  requestCancel: 'Request for <strong>{title}</strong> canceled.',
  requestmovietitle: 'Request Movie',
  requestmovie4ktitle: 'Request Movie in 4K',
  edit: 'Edit Request',
  approve: 'Approve Request',
  cancel: 'Cancel Request',
  pendingrequest: 'Pending Movie Request',
  pending4krequest: 'Pending 4K Movie Request',
  requestfrom: "{username}'s request is pending approval.",
  errorediting: 'Something went wrong while editing the request.',
  requestedited: 'Request for <strong>{title}</strong> edited successfully!',
  requestApproved: 'Request for <strong>{title}</strong> approved!',
  requesterror: 'Something went wrong while submitting the request.',
  pendingapproval: 'Your request is pending approval.',
  interactiveSearch: 'Interactive Search',
  interactiveSearchOpening: 'Opening Interactive Search…',
  interactiveSearchError:
    'Something went wrong while starting Interactive Search.',
  interactiveSearchPermissionError:
    'You do not have permission to use Interactive Search.',
  interactiveSearchNotAutoApproved:
    'You do not have permission to use Interactive Search without approval.',
  interactiveSearchQuotaError: 'This request exceeds your quota.',
  interactiveSearchDuplicateError: 'A request already exists for this title.',
  interactiveSearchBlocklisted: 'This title is blocklisted.',
  interactiveSearchNotInArr: 'This title is not available in Radarr or Sonarr.',
  interactiveSearchTvdbIdMissing: 'TheTVDB ID is missing for this series.',
  interactiveSearchArrConflict: 'Radarr or Sonarr reported a conflict.',
  interactiveSearchTimeout: 'The request timed out. Try again in a moment.',
  interactiveSearchUnreachable:
    'Radarr or Sonarr is unreachable. Try again in a moment.',
  interactiveSearchNoSeasons: 'No seasons are available to request.',
});

const getInteractiveSearchErrorMessage = (
  intl: IntlShape,
  error: unknown
): string => {
  const data = axios.isAxiosError(error)
    ? (error.response?.data as Partial<InteractiveSearchErrorResponse> | null)
    : null;
  const serverMessage =
    typeof data?.message === 'string' ? data.message.trim() : '';

  if (serverMessage) {
    return /[.!?]$/.test(serverMessage) ? serverMessage : `${serverMessage}.`;
  }

  switch (data?.code) {
    case 'missing_permission':
      return intl.formatMessage(messages.interactiveSearchPermissionError);
    case 'not_auto_approved':
      return intl.formatMessage(messages.interactiveSearchNotAutoApproved);
    case 'quota_exceeded':
      return intl.formatMessage(messages.interactiveSearchQuotaError);
    case 'duplicate_request':
      return intl.formatMessage(messages.interactiveSearchDuplicateError);
    case 'blocklisted':
      return intl.formatMessage(messages.interactiveSearchBlocklisted);
    case 'not_in_arr':
      return intl.formatMessage(messages.interactiveSearchNotInArr);
    case 'tvdb_id_missing':
      return intl.formatMessage(messages.interactiveSearchTvdbIdMissing);
    case 'arr_conflict':
      return intl.formatMessage(messages.interactiveSearchArrConflict);
    case 'no_seasons_available':
      return intl.formatMessage(messages.interactiveSearchNoSeasons);
    case 'arr_timeout':
      return intl.formatMessage(messages.interactiveSearchTimeout);
    case 'arr_unreachable':
      return intl.formatMessage(messages.interactiveSearchUnreachable);
    default:
      break;
  }

  if (axios.isAxiosError(error)) {
    if (error.code === 'ECONNABORTED') {
      return intl.formatMessage(messages.interactiveSearchTimeout);
    }
    if (error.code === 'ERR_NETWORK') {
      return intl.formatMessage(messages.interactiveSearchUnreachable);
    }
  }

  return intl.formatMessage(messages.interactiveSearchError);
};

interface RequestModalProps extends React.HTMLAttributes<HTMLDivElement> {
  tmdbId: number;
  is4k?: boolean;
  editRequest?: NonFunctionProperties<MediaRequest>;
  onCancel?: () => void;
  onComplete?: (newStatus: MediaStatus) => void;
  onUpdating?: (isUpdating: boolean) => void;
}

const MovieRequestModal = ({
  onCancel,
  onComplete,
  tmdbId,
  onUpdating,
  editRequest,
  is4k = false,
}: RequestModalProps) => {
  const [isUpdating, setIsUpdating] = useState(false);
  const [interactiveSession, setInteractiveSession] = useState<{
    sessionId: string;
    target: InteractiveSearchTarget;
  } | null>(null);
  const [requestOverrides, setRequestOverrides] =
    useState<RequestOverrides | null>(null);
  const { addToast } = useToasts();
  const { data, error } = useSWR<MovieDetails>(`/api/v1/movie/${tmdbId}`, {
    revalidateOnMount: true,
  });
  const intl = useIntl();
  const { user, hasPermission } = useUser();
  const { data: quota } = useSWR<QuotaResponse>(
    user &&
      (!requestOverrides?.user?.id || hasPermission(Permission.MANAGE_USERS))
      ? `/api/v1/user/${requestOverrides?.user?.id ?? user.id}/quota`
      : null
  );

  useEffect(() => {
    if (onUpdating) {
      onUpdating(isUpdating);
    }
  }, [isUpdating, onUpdating]);

  const sendRequest = useCallback(async () => {
    setIsUpdating(true);

    try {
      let overrideParams = {};
      if (requestOverrides) {
        overrideParams = {
          serverId: requestOverrides.server,
          profileId: requestOverrides.profile,
          rootFolder: requestOverrides.folder,
          userId: requestOverrides.user?.id,
          tags: requestOverrides.tags,
        };
      }
      const response = await axios.post<MediaRequest>('/api/v1/request', {
        mediaId: data?.id,
        mediaType: 'movie',
        is4k,
        ignoreQuota: requestOverrides?.ignoreQuota,
        ...overrideParams,
      });
      mutate('/api/v1/request?filter=all&take=10&sort=modified&skip=0');
      mutate('/api/v1/request/count');

      if (response.data) {
        if (onComplete) {
          onComplete(
            hasPermission(
              is4k ? Permission.AUTO_APPROVE_4K : Permission.AUTO_APPROVE
            ) ||
              hasPermission(
                is4k
                  ? Permission.AUTO_APPROVE_4K_MOVIE
                  : Permission.AUTO_APPROVE_MOVIE
              )
              ? MediaStatus.PROCESSING
              : MediaStatus.PENDING
          );
        }
        addToast(
          <span>
            {intl.formatMessage(messages.requestSuccess, {
              title: data?.title,
              strong: (msg: React.ReactNode) => <strong>{msg}</strong>,
            })}
          </span>,
          { appearance: 'success', autoDismiss: true }
        );
      }
    } catch {
      addToast(intl.formatMessage(messages.requesterror), {
        appearance: 'error',
        autoDismiss: true,
      });
    } finally {
      setIsUpdating(false);
    }
  }, [
    requestOverrides,
    data?.id,
    data?.title,
    is4k,
    onComplete,
    addToast,
    intl,
    hasPermission,
  ]);

  const revalidateRequestData = useCallback(() => {
    mutate('/api/v1/request?filter=all&take=10&sort=modified&skip=0');
    mutate('/api/v1/request/count');
    mutate(`/api/v1/movie/${tmdbId}`);
    const quotaUserId = requestOverrides?.user?.id ?? user?.id;
    if (quotaUserId) {
      mutate(`/api/v1/user/${quotaUserId}/quota`);
    }
  }, [requestOverrides?.user?.id, tmdbId, user?.id]);

  const isInteractiveSearchCreateResponse = (
    data: unknown
  ): data is InteractiveSearchCreateResponse => {
    if (!data || typeof data !== 'object') {
      return false;
    }
    const candidate = data as Partial<InteractiveSearchCreateResponse>;
    return (
      typeof candidate.sessionId === 'string' &&
      candidate.sessionId.length > 0 &&
      typeof candidate.target === 'object' &&
      candidate.target !== null &&
      !Array.isArray(candidate.target)
    );
  };

  const createInteractiveRequest = async () => {
    if (!data || isUpdating) {
      return;
    }

    setIsUpdating(true);

    try {
      let overrideParams = {};
      if (requestOverrides) {
        overrideParams = {
          serverId: requestOverrides.server,
          profileId: requestOverrides.profile,
          rootFolder: requestOverrides.folder,
          userId: requestOverrides.user?.id,
          tags: requestOverrides.tags,
        };
      }
      const response = await axios.post<
        InteractiveSearchCreateResponse | InteractiveSearchErrorResponse
      >('/api/v1/interactiveSearch/request', {
        mediaId: data.id,
        mediaType: 'movie',
        is4k,
        ignoreQuota: requestOverrides?.ignoreQuota,
        ...overrideParams,
      });

      const responseData = response.data;
      revalidateRequestData();
      if (
        response.status === 202 ||
        !isInteractiveSearchCreateResponse(responseData)
      ) {
        addToast(intl.formatMessage(messages.interactiveSearchNoSeasons), {
          appearance: 'info',
          autoDismiss: true,
        });
        return;
      }

      setInteractiveSession({
        sessionId: responseData.sessionId,
        target: responseData.target,
      });
    } catch (error) {
      addToast(getInteractiveSearchErrorMessage(intl, error), {
        appearance: 'error',
        autoDismiss: true,
      });
    } finally {
      setIsUpdating(false);
      onUpdating?.(false);
    }
  };

  const handleInteractiveBack = () => {
    setInteractiveSession(null);
    setIsUpdating(false);
    onUpdating?.(false);
    revalidateRequestData();
  };

  const handleInteractiveDataChanged = () => {
    revalidateRequestData();
    setIsUpdating(false);
    onUpdating?.(false);
  };

  const handleInteractiveComplete = () => {
    revalidateRequestData();
    setIsUpdating(false);
    onUpdating?.(false);
  };

  const handleInteractiveClose = () => {
    setInteractiveSession(null);
    setIsUpdating(false);
    onUpdating?.(false);
    revalidateRequestData();

    if (onComplete) {
      onComplete(MediaStatus.PROCESSING);
    } else {
      onCancel?.();
    }
  };

  const cancelRequest = async () => {
    setIsUpdating(true);

    try {
      const response = await axios.delete<MediaRequest>(
        `/api/v1/request/${editRequest?.id}`
      );
      mutate('/api/v1/request?filter=all&take=10&sort=modified&skip=0');
      mutate('/api/v1/request/count');

      if (response.status === 204) {
        if (onComplete) {
          onComplete(MediaStatus.UNKNOWN);
        }
        addToast(
          <span>
            {intl.formatMessage(messages.requestCancel, {
              title: data?.title,
              strong: (msg: React.ReactNode) => <strong>{msg}</strong>,
            })}
          </span>,
          { appearance: 'success', autoDismiss: true }
        );
      }
    } catch {
      setIsUpdating(false);
    }
  };

  const updateRequest = async (alsoApproveRequest = false) => {
    setIsUpdating(true);

    try {
      await axios.put(`/api/v1/request/${editRequest?.id}`, {
        mediaType: 'movie',
        serverId: requestOverrides?.server,
        profileId: requestOverrides?.profile,
        rootFolder: requestOverrides?.folder,
        userId: requestOverrides?.user?.id,
        tags: requestOverrides?.tags,
      });

      if (alsoApproveRequest) {
        await axios.post(`/api/v1/request/${editRequest?.id}/approve`);
      }
      mutate('/api/v1/request?filter=all&take=10&sort=modified&skip=0');
      mutate('/api/v1/request/count');

      addToast(
        <span>
          {intl.formatMessage(
            alsoApproveRequest
              ? messages.requestApproved
              : messages.requestedited,
            {
              title: data?.title,
              strong: (msg: React.ReactNode) => <strong>{msg}</strong>,
            }
          )}
        </span>,
        {
          appearance: 'success',
          autoDismiss: true,
        }
      );

      if (onComplete) {
        onComplete(MediaStatus.PENDING);
      }
    } catch {
      addToast(<span>{intl.formatMessage(messages.errorediting)}</span>, {
        appearance: 'error',
        autoDismiss: true,
      });
    } finally {
      setIsUpdating(false);
    }
  };

  if (editRequest) {
    const isOwner = editRequest.requestedBy.id === user?.id;

    return (
      <Modal
        loading={!data && !error}
        backgroundClickable
        onCancel={onCancel}
        title={intl.formatMessage(
          is4k ? messages.pending4krequest : messages.pendingrequest
        )}
        subTitle={data?.title}
        onOk={() =>
          hasPermission(Permission.MANAGE_REQUESTS)
            ? updateRequest(true)
            : hasPermission(Permission.REQUEST_ADVANCED)
              ? updateRequest()
              : cancelRequest()
        }
        okDisabled={isUpdating}
        okText={
          hasPermission(Permission.MANAGE_REQUESTS)
            ? intl.formatMessage(messages.approve)
            : hasPermission(Permission.REQUEST_ADVANCED)
              ? intl.formatMessage(messages.edit)
              : intl.formatMessage(messages.cancel)
        }
        okButtonType={
          hasPermission(Permission.MANAGE_REQUESTS)
            ? 'success'
            : hasPermission(Permission.REQUEST_ADVANCED)
              ? 'primary'
              : 'danger'
        }
        onSecondary={
          isOwner &&
          hasPermission(
            [Permission.REQUEST_ADVANCED, Permission.MANAGE_REQUESTS],
            { type: 'or' }
          )
            ? () => cancelRequest()
            : undefined
        }
        secondaryDisabled={isUpdating}
        secondaryText={
          isOwner &&
          hasPermission(
            [Permission.REQUEST_ADVANCED, Permission.MANAGE_REQUESTS],
            { type: 'or' }
          )
            ? intl.formatMessage(messages.cancel)
            : undefined
        }
        secondaryButtonType="danger"
        cancelText={intl.formatMessage(globalMessages.close)}
        backdrop={`https://image.tmdb.org/t/p/w1920_and_h800_multi_faces/${data?.backdropPath}`}
      >
        {isOwner
          ? intl.formatMessage(messages.pendingapproval)
          : intl.formatMessage(messages.requestfrom, {
              username: editRequest.requestedBy.displayName,
            })}
        {hasPermission(
          [Permission.REQUEST_ADVANCED, Permission.MANAGE_REQUESTS],
          { type: 'or' }
        ) && (
          <AdvancedRequester
            type="movie"
            tmdbId={tmdbId}
            is4k={is4k}
            requestUser={editRequest.requestedBy}
            requestId={editRequest.id}
            defaultOverrides={{
              folder: editRequest.rootFolder,
              profile: editRequest.profileId,
              server: editRequest.serverId,
              tags: editRequest.tags,
            }}
            onChange={(overrides) => {
              setRequestOverrides(overrides);
            }}
          />
        )}
      </Modal>
    );
  }

  if (interactiveSession) {
    return (
      <TransitionChild as="div" className="hidden" aria-hidden="true">
        <InteractiveSearchModal
          mode="new"
          sessionId={interactiveSession.sessionId}
          target={interactiveSession.target}
          onBack={handleInteractiveBack}
          onClose={handleInteractiveClose}
          onComplete={handleInteractiveComplete}
          onDataChanged={handleInteractiveDataChanged}
        />
      </TransitionChild>
    );
  }

  const hasAutoApprove = hasPermission(
    [
      Permission.MANAGE_REQUESTS,
      is4k ? Permission.AUTO_APPROVE_4K : Permission.AUTO_APPROVE,
      is4k ? Permission.AUTO_APPROVE_4K_MOVIE : Permission.AUTO_APPROVE_MOVIE,
    ],
    { type: 'or' }
  );

  const canShowInteractiveSearch =
    canUseNewInteractiveSearch({
      hasPermission,
      mediaType: 'movie',
      is4k,
    }) && !(quota?.movie.restricted && !requestOverrides?.ignoreQuota);

  return (
    <Modal
      loading={(!data && !error) || !quota}
      backgroundClickable
      onCancel={onCancel}
      onOk={sendRequest}
      onTertiary={
        canShowInteractiveSearch ? createInteractiveRequest : undefined
      }
      tertiaryText={
        canShowInteractiveSearch
          ? intl.formatMessage(
              isUpdating
                ? messages.interactiveSearchOpening
                : messages.interactiveSearch
            )
          : undefined
      }
      tertiaryDisabled={isUpdating}
      tertiaryButtonType="default"
      okDisabled={
        isUpdating ||
        (quota?.movie.restricted && !requestOverrides?.ignoreQuota)
      }
      title={intl.formatMessage(
        is4k ? messages.requestmovie4ktitle : messages.requestmovietitle
      )}
      subTitle={data?.title}
      okText={
        isUpdating
          ? intl.formatMessage(globalMessages.requesting)
          : intl.formatMessage(
              is4k ? globalMessages.request4k : globalMessages.request
            )
      }
      okButtonType={'primary'}
      backdrop={`https://image.tmdb.org/t/p/w1920_and_h800_multi_faces/${data?.backdropPath}`}
    >
      {hasAutoApprove && !quota?.movie.restricted && (
        <div className="mt-6">
          <Alert
            title={intl.formatMessage(messages.requestadmin)}
            type="info"
          />
        </div>
      )}
      {(quota?.movie.limit ?? 0) > 0 && (
        <QuotaDisplay
          mediaType="movie"
          quota={quota?.movie}
          userOverride={
            requestOverrides?.user && requestOverrides.user.id !== user?.id
              ? requestOverrides?.user?.id
              : undefined
          }
        />
      )}
      {hasPermission(
        [Permission.REQUEST_ADVANCED, Permission.MANAGE_REQUESTS],
        { type: 'or' }
      ) && (
        <AdvancedRequester
          tmdbId={tmdbId}
          type="movie"
          is4k={is4k}
          quota={quota}
          onChange={(overrides) => {
            setRequestOverrides(overrides);
          }}
        />
      )}
    </Modal>
  );
};

export default MovieRequestModal;
