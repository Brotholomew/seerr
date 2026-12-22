import type { PermissionCheckOptions } from '@server/lib/permissions';
import { Permission } from '@server/lib/permissions';

export type InteractiveSearchPermissionChecker = (
  permission: Permission | Permission[],
  options?: PermissionCheckOptions
) => boolean;

export interface InteractiveSearchPermissionParams {
  hasPermission: InteractiveSearchPermissionChecker;
  mediaType: 'movie' | 'tv';
  is4k?: boolean;
}

const getRequestPermissions = (
  mediaType: 'movie' | 'tv',
  is4k: boolean
): Permission[] => {
  if (is4k) {
    return [
      Permission.REQUEST_4K,
      mediaType === 'movie'
        ? Permission.REQUEST_4K_MOVIE
        : Permission.REQUEST_4K_TV,
    ];
  }

  return [
    Permission.REQUEST,
    mediaType === 'movie' ? Permission.REQUEST_MOVIE : Permission.REQUEST_TV,
  ];
};

const getAutoApprovePermissions = (
  mediaType: 'movie' | 'tv',
  is4k: boolean
): Permission[] => {
  if (is4k) {
    return [
      Permission.MANAGE_REQUESTS,
      Permission.AUTO_APPROVE_4K,
      mediaType === 'movie'
        ? Permission.AUTO_APPROVE_4K_MOVIE
        : Permission.AUTO_APPROVE_4K_TV,
    ];
  }

  return [
    Permission.MANAGE_REQUESTS,
    Permission.AUTO_APPROVE,
    mediaType === 'movie'
      ? Permission.AUTO_APPROVE_MOVIE
      : Permission.AUTO_APPROVE_TV,
  ];
};

export const canUseInteractiveSearchEntry = ({
  hasPermission,
  mediaType,
  is4k = false,
}: InteractiveSearchPermissionParams): boolean => {
  return (
    hasPermission(Permission.REQUEST_ADVANCED) &&
    (hasPermission(Permission.MANAGE_REQUESTS) ||
      hasPermission(getRequestPermissions(mediaType, is4k), { type: 'or' }))
  );
};

export const canUseNewInteractiveSearch = ({
  hasPermission,
  mediaType,
  is4k = false,
}: InteractiveSearchPermissionParams): boolean => {
  return (
    hasPermission(Permission.REQUEST_ADVANCED) &&
    hasPermission(getRequestPermissions(mediaType, is4k), { type: 'or' }) &&
    hasPermission(getAutoApprovePermissions(mediaType, is4k), { type: 'or' })
  );
};
