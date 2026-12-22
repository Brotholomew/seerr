import type { InteractiveSearchApiErrorInfo } from '@app/hooks/useInteractiveSearch';
import type { SelectionConflict } from '@app/utils/interactiveSearchCoverage';
import type {
  InteractiveSearchGrabError,
  InteractiveSearchReleasesResponse,
  InteractiveSearchRollbackResponse,
} from '@server/interfaces/api/interactiveSearchInterfaces';

export interface SeasonRequestState {
  status: 'idle' | 'loading' | 'success' | 'error';
  data?: InteractiveSearchReleasesResponse;
  error?: InteractiveSearchApiErrorInfo;
}

export type InteractiveSearchConflict = SelectionConflict;

export type InteractiveSearchGrabErrorMap = Record<
  string,
  InteractiveSearchGrabError
>;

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
    response.reason === 'rollback_failed' ||
    response.reason === 'partial_rollback'
  );
};
