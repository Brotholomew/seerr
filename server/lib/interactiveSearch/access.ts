import { MediaType } from '@server/constants/media';
import type { User } from '@server/entity/User';
import { Permission } from '@server/lib/permissions';

export interface InteractiveSearchSessionLike {
  userId: number;
}

const requestPermissions = (
  mediaType: MediaType,
  is4k: boolean
): Permission[] => {
  if (mediaType === MediaType.MOVIE) {
    return is4k
      ? [Permission.REQUEST_4K, Permission.REQUEST_4K_MOVIE]
      : [Permission.REQUEST, Permission.REQUEST_MOVIE];
  }

  return is4k
    ? [Permission.REQUEST_4K, Permission.REQUEST_4K_TV]
    : [Permission.REQUEST, Permission.REQUEST_TV];
};

export const hasInteractiveSearchAccess = (
  user: Pick<User, 'hasPermission'> | null | undefined
): boolean => {
  return !!user?.hasPermission(Permission.REQUEST_ADVANCED);
};

export const canRequestMediaType = (
  user: Pick<User, 'hasPermission'> | null | undefined,
  mediaType: MediaType,
  is4k = false
): boolean => {
  if (!user) {
    return false;
  }

  return user.hasPermission(
    [Permission.MANAGE_REQUESTS, ...requestPermissions(mediaType, is4k)],
    { type: 'or' }
  );
};

export const canAutoApproveInteractive = (
  user: Pick<User, 'hasPermission'> | null | undefined,
  mediaType: MediaType,
  is4k = false
): boolean => {
  if (!user) {
    return false;
  }

  const autoApprovePermissions =
    mediaType === MediaType.MOVIE
      ? [
          Permission.MANAGE_REQUESTS,
          is4k ? Permission.AUTO_APPROVE_4K : Permission.AUTO_APPROVE,
          is4k
            ? Permission.AUTO_APPROVE_4K_MOVIE
            : Permission.AUTO_APPROVE_MOVIE,
        ]
      : [
          Permission.MANAGE_REQUESTS,
          is4k ? Permission.AUTO_APPROVE_4K : Permission.AUTO_APPROVE,
          is4k ? Permission.AUTO_APPROVE_4K_TV : Permission.AUTO_APPROVE_TV,
        ];

  return user.hasPermission(autoApprovePermissions, { type: 'or' });
};

export const canAccessSession = (
  user: Pick<User, 'id' | 'hasPermission'> | null | undefined,
  session: InteractiveSearchSessionLike
): boolean => {
  if (!user) {
    return false;
  }

  return (
    session.userId === user.id || user.hasPermission(Permission.MANAGE_REQUESTS)
  );
};
