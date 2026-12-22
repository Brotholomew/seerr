import { useUser } from '@app/hooks/useUser';
import axios from 'axios';
import { useCallback } from 'react';
import { mutate } from 'swr';

export interface InteractiveSearchApiErrorInfo {
  message: string;
  code: string;
  status?: number;
  retryable?: boolean;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

export const extractInteractiveSearchError = (
  error: unknown
): InteractiveSearchApiErrorInfo => {
  if (axios.isAxiosError(error)) {
    const data = isRecord(error.response?.data)
      ? error.response.data
      : undefined;
    const message =
      typeof data?.message === 'string' && data.message.trim().length > 0
        ? data.message
        : '';
    const code =
      typeof data?.code === 'string' && data.code.length > 0
        ? data.code
        : error.response?.status === 504 || error.code === 'ECONNABORTED'
          ? 'arr_timeout'
          : error.response?.status === 429
            ? 'rate_limited'
            : error.response?.status === 401 || error.response?.status === 403
              ? 'missing_permission'
              : error.code === 'ERR_NETWORK'
                ? 'arr_unreachable'
                : 'unknown_error';

    return {
      message,
      code,
      status: error.response?.status,
      retryable:
        typeof data?.retryable === 'boolean' ? data.retryable : undefined,
    };
  }

  if (error instanceof Error) {
    return {
      message: '',
      code: error.name === 'AbortError' ? 'aborted' : 'unknown_error',
    };
  }

  return { message: '', code: 'unknown_error' };
};

export const isInteractiveSearchAbort = (error: unknown): boolean => {
  if (axios.isCancel(error)) {
    return true;
  }

  return (
    isRecord(error) &&
    (error.name === 'CanceledError' ||
      error.name === 'AbortError' ||
      error.code === 'ERR_CANCELED')
  );
};

export const mutateInteractiveSearchCaches = async (
  userId?: number
): Promise<void> => {
  const keys = [
    '/api/v1/request?filter=all&take=10&sort=modified&skip=0',
    '/api/v1/request/count',
  ];

  if (userId) {
    keys.push(`/api/v1/user/${userId}/quota`);
  }

  await Promise.allSettled(keys.map((key) => mutate(key)));
};

export const useInteractiveSearch = ({
  onDataChanged,
}: {
  onDataChanged?: () => void;
} = {}) => {
  const { user } = useUser();

  const notifyDataChanged = useCallback(async () => {
    await mutateInteractiveSearchCaches(user?.id);
    onDataChanged?.();
  }, [onDataChanged, user?.id]);

  return {
    notifyDataChanged,
    extractError: extractInteractiveSearchError,
    isAbortError: isInteractiveSearchAbort,
  };
};

export default useInteractiveSearch;
