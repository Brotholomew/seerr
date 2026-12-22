import type { PermissionCheckOptions } from '@server/lib/permissions';
import { hasPermission, Permission } from '@server/lib/permissions';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  canUseInteractiveSearchEntry,
  canUseNewInteractiveSearch,
} from './interactiveSearchPermissions';

const permissions =
  (
    value: number
  ): ((
    permission: Permission | Permission[],
    options?: PermissionCheckOptions
  ) => boolean) =>
  (permission, options) =>
    hasPermission(permission, value, options);

const canEnter = (value: number, mediaType: 'movie' | 'tv', is4k = false) =>
  canUseInteractiveSearchEntry({
    hasPermission: permissions(value),
    mediaType,
    is4k,
  });

const canUseNew = (value: number, mediaType: 'movie' | 'tv', is4k = false) =>
  canUseNewInteractiveSearch({
    hasPermission: permissions(value),
    mediaType,
    is4k,
  });

describe('canUseInteractiveSearchEntry', () => {
  it('requires REQUEST_ADVANCED', () => {
    const allOtherPermissions =
      Permission.REQUEST |
      Permission.REQUEST_MOVIE |
      Permission.REQUEST_TV |
      Permission.REQUEST_4K |
      Permission.REQUEST_4K_MOVIE |
      Permission.REQUEST_4K_TV |
      Permission.MANAGE_REQUESTS |
      Permission.AUTO_APPROVE |
      Permission.AUTO_APPROVE_MOVIE |
      Permission.AUTO_APPROVE_TV |
      Permission.AUTO_APPROVE_4K |
      Permission.AUTO_APPROVE_4K_MOVIE |
      Permission.AUTO_APPROVE_4K_TV;

    assert.equal(canEnter(allOtherPermissions, 'movie'), false);
    assert.equal(canEnter(allOtherPermissions, 'tv'), false);
    assert.equal(canEnter(allOtherPermissions, 'movie', true), false);
    assert.equal(canEnter(allOtherPermissions, 'tv', true), false);
  });

  it('requires a matching request permission or MANAGE_REQUESTS', () => {
    const base = Permission.REQUEST_ADVANCED;

    assert.equal(canEnter(base, 'movie'), false);
    assert.equal(canEnter(base, 'tv'), false);

    assert.equal(canEnter(base | Permission.REQUEST_MOVIE, 'movie'), true);
    assert.equal(canEnter(base | Permission.REQUEST_MOVIE, 'tv'), false);
    assert.equal(
      canEnter(base | Permission.REQUEST_MOVIE, 'movie', true),
      false
    );

    assert.equal(canEnter(base | Permission.REQUEST_TV, 'tv'), true);
    assert.equal(canEnter(base | Permission.REQUEST_TV, 'movie'), false);
    assert.equal(canEnter(base | Permission.REQUEST_TV, 'tv', true), false);

    assert.equal(canEnter(base | Permission.REQUEST, 'movie'), true);
    assert.equal(canEnter(base | Permission.REQUEST, 'tv'), true);
    assert.equal(canEnter(base | Permission.REQUEST, 'movie', true), false);
    assert.equal(canEnter(base | Permission.REQUEST, 'tv', true), false);

    assert.equal(
      canEnter(base | Permission.REQUEST_4K_MOVIE, 'movie', true),
      true
    );
    assert.equal(
      canEnter(base | Permission.REQUEST_4K_MOVIE, 'tv', true),
      false
    );
    assert.equal(
      canEnter(base | Permission.REQUEST_4K_MOVIE, 'movie', false),
      false
    );

    assert.equal(canEnter(base | Permission.REQUEST_4K_TV, 'tv', true), true);
    assert.equal(
      canEnter(base | Permission.REQUEST_4K_TV, 'movie', true),
      false
    );
    assert.equal(canEnter(base | Permission.REQUEST_4K_TV, 'tv', false), false);

    assert.equal(canEnter(base | Permission.REQUEST_4K, 'movie', true), true);
    assert.equal(canEnter(base | Permission.REQUEST_4K, 'tv', true), true);
    assert.equal(canEnter(base | Permission.REQUEST_4K, 'movie', false), false);
    assert.equal(canEnter(base | Permission.REQUEST_4K, 'tv', false), false);

    assert.equal(canEnter(base | Permission.MANAGE_REQUESTS, 'movie'), true);
    assert.equal(canEnter(base | Permission.MANAGE_REQUESTS, 'tv'), true);
    assert.equal(
      canEnter(base | Permission.MANAGE_REQUESTS, 'movie', true),
      true
    );
    assert.equal(canEnter(base | Permission.MANAGE_REQUESTS, 'tv', true), true);
  });

  it('allows admins through hasPermission bypass', () => {
    assert.equal(canEnter(Permission.ADMIN, 'movie'), true);
    assert.equal(canEnter(Permission.ADMIN, 'tv'), true);
    assert.equal(canEnter(Permission.ADMIN, 'movie', true), true);
    assert.equal(canEnter(Permission.ADMIN, 'tv', true), true);
  });
});

describe('canUseNewInteractiveSearch', () => {
  it('requires REQUEST_ADVANCED and matching request permission', () => {
    assert.equal(canUseNew(Permission.AUTO_APPROVE_MOVIE, 'movie'), false);
    assert.equal(
      canUseNew(
        Permission.REQUEST_MOVIE | Permission.AUTO_APPROVE_MOVIE,
        'movie'
      ),
      false
    );
    assert.equal(
      canUseNew(Permission.REQUEST_ADVANCED | Permission.AUTO_APPROVE, 'movie'),
      false
    );
    assert.equal(
      canUseNew(Permission.REQUEST_ADVANCED | Permission.AUTO_APPROVE, 'tv'),
      false
    );
    assert.equal(
      canUseNew(
        Permission.REQUEST_ADVANCED | Permission.AUTO_APPROVE_MOVIE,
        'movie'
      ),
      false
    );
    assert.equal(
      canUseNew(Permission.REQUEST_ADVANCED | Permission.AUTO_APPROVE_TV, 'tv'),
      false
    );
    assert.equal(
      canUseNew(
        Permission.REQUEST_ADVANCED |
          Permission.REQUEST_MOVIE |
          Permission.AUTO_APPROVE_4K_MOVIE,
        'movie',
        true
      ),
      false
    );
  });

  it('requires auto-approve eligibility for non-4K', () => {
    const base = Permission.REQUEST_ADVANCED | Permission.REQUEST;

    assert.equal(canUseNew(base, 'movie'), false);
    assert.equal(canUseNew(base, 'tv'), false);
    assert.equal(canUseNew(base, 'movie', true), false);
    assert.equal(canUseNew(base, 'tv', true), false);

    assert.equal(canUseNew(base | Permission.AUTO_APPROVE, 'movie'), true);
    assert.equal(canUseNew(base | Permission.AUTO_APPROVE, 'tv'), true);
    assert.equal(
      canUseNew(base | Permission.AUTO_APPROVE, 'movie', true),
      false
    );
    assert.equal(canUseNew(base | Permission.AUTO_APPROVE, 'tv', true), false);

    assert.equal(
      canUseNew(base | Permission.AUTO_APPROVE_MOVIE, 'movie'),
      true
    );
    assert.equal(canUseNew(base | Permission.AUTO_APPROVE_MOVIE, 'tv'), false);
    assert.equal(
      canUseNew(base | Permission.AUTO_APPROVE_MOVIE, 'movie', true),
      false
    );

    assert.equal(canUseNew(base | Permission.AUTO_APPROVE_TV, 'tv'), true);
    assert.equal(canUseNew(base | Permission.AUTO_APPROVE_TV, 'movie'), false);
    assert.equal(
      canUseNew(base | Permission.AUTO_APPROVE_TV, 'tv', true),
      false
    );
  });

  it('requires auto-approve eligibility for 4K', () => {
    const base = Permission.REQUEST_ADVANCED | Permission.REQUEST_4K_MOVIE;

    assert.equal(canUseNew(base, 'movie', true), false);
    assert.equal(
      canUseNew(base | Permission.AUTO_APPROVE, 'movie', true),
      false
    );

    assert.equal(
      canUseNew(base | Permission.AUTO_APPROVE_4K, 'movie', true),
      true
    );
    assert.equal(
      canUseNew(base | Permission.AUTO_APPROVE_4K, 'tv', true),
      false
    );
    assert.equal(
      canUseNew(base | Permission.AUTO_APPROVE_4K_MOVIE, 'movie', true),
      true
    );
    assert.equal(
      canUseNew(base | Permission.AUTO_APPROVE_4K_MOVIE, 'tv', true),
      false
    );
    assert.equal(
      canUseNew(base | Permission.AUTO_APPROVE_4K_MOVIE, 'movie', false),
      false
    );

    const tvBase = Permission.REQUEST_ADVANCED | Permission.REQUEST_4K_TV;
    assert.equal(
      canUseNew(tvBase | Permission.AUTO_APPROVE_4K, 'tv', true),
      true
    );
    assert.equal(
      canUseNew(tvBase | Permission.AUTO_APPROVE_4K, 'movie', true),
      false
    );
    assert.equal(
      canUseNew(tvBase | Permission.AUTO_APPROVE_4K_TV, 'tv', true),
      true
    );
    assert.equal(
      canUseNew(tvBase | Permission.AUTO_APPROVE_4K_TV, 'movie', true),
      false
    );
    assert.equal(
      canUseNew(tvBase | Permission.AUTO_APPROVE_4K_TV, 'tv', false),
      false
    );
  });

  it('does not grant new-flow request permission through MANAGE_REQUESTS alone', () => {
    const manager = Permission.REQUEST_ADVANCED | Permission.MANAGE_REQUESTS;

    assert.equal(canEnter(manager, 'movie'), true);
    assert.equal(canEnter(manager, 'tv'), true);
    assert.equal(canUseNew(manager, 'movie'), false);
    assert.equal(canUseNew(manager, 'tv'), false);
    assert.equal(canUseNew(manager, 'movie', true), false);
    assert.equal(canUseNew(manager, 'tv', true), false);
  });

  it('uses MANAGE_REQUESTS for auto-approval when request permission matches', () => {
    const manager = Permission.REQUEST_ADVANCED | Permission.MANAGE_REQUESTS;

    assert.equal(canUseNew(manager | Permission.REQUEST_MOVIE, 'movie'), true);
    assert.equal(canUseNew(manager | Permission.REQUEST_MOVIE, 'tv'), false);
    assert.equal(canUseNew(manager | Permission.REQUEST_TV, 'tv'), true);
    assert.equal(canUseNew(manager | Permission.REQUEST_TV, 'movie'), false);
    assert.equal(canUseNew(manager | Permission.REQUEST, 'movie'), true);
    assert.equal(canUseNew(manager | Permission.REQUEST, 'tv'), true);
    assert.equal(canUseNew(manager | Permission.REQUEST, 'movie', true), false);
    assert.equal(
      canUseNew(manager | Permission.REQUEST_4K_MOVIE, 'movie', true),
      true
    );
    assert.equal(
      canUseNew(manager | Permission.REQUEST_4K_TV, 'tv', true),
      true
    );
    assert.equal(
      canUseNew(manager | Permission.REQUEST_4K, 'movie', true),
      true
    );
    assert.equal(canUseNew(manager | Permission.REQUEST_4K, 'tv', true), true);
  });

  it('allows admins to use the new flow', () => {
    assert.equal(canUseNew(Permission.ADMIN, 'movie'), true);
    assert.equal(canUseNew(Permission.ADMIN, 'tv'), true);
    assert.equal(canUseNew(Permission.ADMIN, 'movie', true), true);
    assert.equal(canUseNew(Permission.ADMIN, 'tv', true), true);
  });
});
