import type { ButtonType } from '@app/components/Common/Button';
import Button from '@app/components/Common/Button';
import {
  ensureSentence,
  getErrorMessage,
} from '@app/components/InteractiveSearch/helpers';
import InteractiveSearchModal from '@app/components/InteractiveSearch/index';
import messages from '@app/components/InteractiveSearch/messages';
import {
  extractInteractiveSearchError,
  isInteractiveSearchAbort,
} from '@app/hooks/useInteractiveSearch';
import useToasts from '@app/hooks/useToasts';
import { useUser } from '@app/hooks/useUser';
import { canUseInteractiveSearchEntry } from '@app/utils/interactiveSearchPermissions';
import {
  ArrowPathIcon,
  MagnifyingGlassIcon,
} from '@heroicons/react/24/outline';
import type {
  InteractiveSearchTarget,
  InteractiveSearchTargetResponse,
} from '@server/interfaces/api/interactiveSearchInterfaces';
import axios from 'axios';
import { useEffect, useRef, useState } from 'react';
import { useIntl } from 'react-intl';

export type ButtonSize = 'default' | 'lg' | 'md' | 'sm';

export interface InteractiveSearchButtonProps {
  mediaType: 'movie' | 'tv';
  tmdbId: number;
  is4k?: boolean;
  onUpdate?: () => void;
  className?: string;
  buttonType?: ButtonType;
  buttonSize?: ButtonSize;
}

interface ExistingSession {
  sessionId: string;
  target: InteractiveSearchTarget;
}

const InteractiveSearchButton = ({
  mediaType,
  tmdbId,
  is4k = false,
  onUpdate,
  className,
  buttonType = 'default',
  buttonSize = 'md',
}: InteractiveSearchButtonProps) => {
  const intl = useIntl();
  const { addToast } = useToasts();
  const { hasPermission } = useUser();
  const [loading, setLoading] = useState(false);
  const [session, setSession] = useState<ExistingSession | null>(null);
  const requestControllerRef = useRef<AbortController | null>(null);
  const finishedRef = useRef(false);

  const canEnter = canUseInteractiveSearchEntry({
    hasPermission,
    mediaType,
    is4k,
  });

  useEffect(() => {
    return () => {
      requestControllerRef.current?.abort();
    };
  }, []);

  if (!canEnter) {
    return null;
  }

  const handleOpen = async () => {
    if (loading) {
      return;
    }

    requestControllerRef.current?.abort();
    const controller = new AbortController();
    requestControllerRef.current = controller;
    setLoading(true);

    try {
      const response = await axios.get<InteractiveSearchTargetResponse>(
        '/api/v1/interactiveSearch/target',
        {
          params: {
            mediaType,
            mediaId: tmdbId,
            is4k: is4k ? 'true' : 'false',
          },
          signal: controller.signal,
        }
      );

      if (controller.signal.aborted) {
        return;
      }

      finishedRef.current = false;
      setSession({
        sessionId: response.data.sessionId,
        target: response.data.target,
      });
    } catch (error) {
      if (isInteractiveSearchAbort(error)) {
        return;
      }

      const errorInfo = extractInteractiveSearchError(error);
      addToast(ensureSentence(getErrorMessage(intl, errorInfo)), {
        appearance: 'error',
        autoDismiss: true,
      });
    } finally {
      if (requestControllerRef.current === controller) {
        requestControllerRef.current = null;
      }

      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  };

  const handleFinished = () => {
    if (finishedRef.current) {
      return;
    }

    finishedRef.current = true;
    setSession(null);
    onUpdate?.();
  };

  return (
    <>
      <Button
        type="button"
        buttonType={buttonType}
        buttonSize={buttonSize}
        className={className}
        onClick={() => {
          void handleOpen();
        }}
        disabled={loading}
        aria-busy={loading}
      >
        {loading ? (
          <ArrowPathIcon className="mr-1.5 h-4 w-4 animate-spin" />
        ) : (
          <MagnifyingGlassIcon className="mr-1.5 h-4 w-4" />
        )}
        {intl.formatMessage(
          loading
            ? is4k
              ? messages.opening4k
              : messages.opening
            : is4k
              ? messages.interactiveSearchButton4k
              : messages.interactiveSearchButton
        )}
      </Button>
      {session && (
        <InteractiveSearchModal
          mode="existing"
          sessionId={session.sessionId}
          target={session.target}
          onClose={handleFinished}
          onComplete={handleFinished}
        />
      )}
    </>
  );
};

export default InteractiveSearchButton;
