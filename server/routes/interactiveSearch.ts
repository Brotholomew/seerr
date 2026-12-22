import { MediaType } from '@server/constants/media';
import type { User } from '@server/entity/User';
import {
  InteractiveSearchServiceError,
  createInteractiveRequest,
  grabSelections,
  resolveExistingTarget,
  rollbackSession,
  searchReleases,
  useProfileSettings,
} from '@server/lib/interactiveSearch/service';
import logger from '@server/logger';
import type { Request, Response } from 'express';
import { Router } from 'express';

const interactiveSearchRoutes = Router();

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const invalidBody = (message: string): InteractiveSearchServiceError =>
  new InteractiveSearchServiceError(400, 'invalid_body', message);

const parseBooleanQuery = (value: unknown, defaultValue: boolean): boolean => {
  if (value === undefined) {
    return defaultValue;
  }
  if (typeof value === 'boolean') {
    return value;
  }
  if (value === 'true') {
    return true;
  }
  if (value === 'false') {
    return false;
  }
  throw invalidBody('Boolean query parameters must be true or false.');
};

const parseMediaTypeQuery = (value: unknown): MediaType => {
  if (value === MediaType.MOVIE) {
    return MediaType.MOVIE;
  }
  if (value === MediaType.TV) {
    return MediaType.TV;
  }
  throw invalidBody('mediaType must be "movie" or "tv".');
};

const parsePositiveIntegerQuery = (value: unknown, field: string): number => {
  let parsed: number | undefined;

  if (typeof value === 'number') {
    parsed = value;
  } else if (typeof value === 'string' && /^\d+$/.test(value)) {
    parsed = Number(value);
  }

  if (parsed === undefined || !Number.isSafeInteger(parsed) || parsed <= 0) {
    throw invalidBody(`${field} must be a positive integer.`);
  }

  return parsed;
};

const parseSeasonNumberQuery = (value: unknown): number | undefined => {
  if (value === undefined) {
    return undefined;
  }

  let parsed: number | undefined;

  if (typeof value === 'number') {
    parsed = value;
  } else if (typeof value === 'string' && /^-?\d+$/.test(value)) {
    parsed = Number(value);
  }

  if (parsed === undefined || !Number.isSafeInteger(parsed)) {
    return undefined;
  }

  return parsed;
};

const requireUser = (req: Request): User => {
  if (!req.user) {
    throw new InteractiveSearchServiceError(
      401,
      'missing_permission',
      'Authentication required.'
    );
  }
  return req.user;
};

const sendError = (res: Response, error: unknown): void => {
  if (error instanceof InteractiveSearchServiceError) {
    if (error.retryAfter !== undefined) {
      res.setHeader('Retry-After', String(error.retryAfter));
    }
    res.status(error.status).json({
      message: error.message,
      code: error.code,
    });
    return;
  }

  logger.error('Interactive search request failed', {
    label: 'API',
    errorName: error instanceof Error ? error.name : 'UnknownError',
  });
  res.status(500).json({
    message: 'Something went wrong.',
    code: 'unknown_error',
  });
};

type AsyncRouteHandler = (req: Request, res: Response) => Promise<void>;

const sessionIdFromRequest = (req: Request): string => {
  const value = req.params.sessionId;
  if (Array.isArray(value)) {
    return value[0] ?? '';
  }
  return typeof value === 'string' ? value : '';
};

const route = (handler: AsyncRouteHandler) => {
  return (req: Request, res: Response): void => {
    void handler(req, res).catch((error: unknown) => {
      sendError(res, error);
    });
  };
};

interactiveSearchRoutes.post(
  '/request',
  route(async (req, res) => {
    const user = requireUser(req);
    if (!isRecord(req.body)) {
      throw invalidBody('Request body must be an object.');
    }
    const response = await createInteractiveRequest(user, req.body);
    res.status(201).json(response);
  })
);

interactiveSearchRoutes.get(
  '/target',
  route(async (req, res) => {
    const user = requireUser(req);
    const mediaType = parseMediaTypeQuery(req.query.mediaType);
    const mediaId = parsePositiveIntegerQuery(req.query.mediaId, 'mediaId');
    const is4k = parseBooleanQuery(req.query.is4k, false);
    const response = await resolveExistingTarget(user, {
      mediaType,
      mediaId,
      is4k,
    });
    res.status(200).json(response);
  })
);

interactiveSearchRoutes.get(
  '/session/:sessionId/releases',
  route(async (req, res) => {
    const user = requireUser(req);
    const seasonNumber = parseSeasonNumberQuery(req.query.seasonNumber);
    const refresh = parseBooleanQuery(req.query.refresh, false);
    const response = await searchReleases(sessionIdFromRequest(req), user, {
      seasonNumber,
      refresh,
    });
    res.status(200).json(response);
  })
);

interactiveSearchRoutes.post(
  '/session/:sessionId/grab',
  route(async (req, res) => {
    const user = requireUser(req);
    if (!isRecord(req.body)) {
      throw invalidBody('Request body must be an object.');
    }
    if (!Array.isArray(req.body.selections)) {
      throw invalidBody('selections must be an array.');
    }
    if (
      req.body.fillRemaining !== undefined &&
      typeof req.body.fillRemaining !== 'boolean'
    ) {
      throw invalidBody('fillRemaining must be a boolean.');
    }
    for (const selection of req.body.selections) {
      if (!isRecord(selection)) {
        throw invalidBody('Each selection must be an object.');
      }
      if (
        typeof selection.releaseId !== 'string' ||
        selection.releaseId.length === 0
      ) {
        throw invalidBody('Each selection requires a release ID.');
      }
    }

    const response = await grabSelections(
      sessionIdFromRequest(req),
      user,
      req.body
    );
    res.status(200).json(response);
  })
);

interactiveSearchRoutes.post(
  '/session/:sessionId/use-profile-settings',
  route(async (req, res) => {
    const user = requireUser(req);
    const body = req.body === undefined ? {} : req.body;
    if (!isRecord(body)) {
      throw invalidBody('Request body must be an object.');
    }
    if (body.seasons !== undefined && !Array.isArray(body.seasons)) {
      throw invalidBody('seasons must be an array.');
    }

    const response = await useProfileSettings(
      sessionIdFromRequest(req),
      user,
      body
    );
    res.status(200).json(response);
  })
);

interactiveSearchRoutes.delete(
  '/session/:sessionId',
  route(async (req, res) => {
    const user = requireUser(req);
    const response = await rollbackSession(sessionIdFromRequest(req), user);
    res.status(200).json(response);
  })
);

export default interactiveSearchRoutes;
