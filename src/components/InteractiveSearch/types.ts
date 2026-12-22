import type { InteractiveSearchApiErrorInfo } from '@app/hooks/useInteractiveSearch';
import type { SelectionConflict } from '@app/utils/interactiveSearchCoverage';
import type {
  InteractiveSearchGrabError,
  InteractiveSearchReleasesResponse,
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

export { isPartialRollbackResponse } from '@app/utils/interactiveSearchCoverage';
