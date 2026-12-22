import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { MediaType } from '@server/constants/media';
import { User } from '@server/entity/User';
import { Permission } from '@server/lib/permissions';
import {
  canAccessSession,
  canAutoApproveInteractive,
  canRequestMediaType,
  hasInteractiveSearchAccess,
} from './access';

const userWith = (...permissions: Permission[]) =>
  new User({
    permissions: permissions.reduce(
      (total, permission) => total | permission,
      0
    ),
  });

describe('interactive search access helpers', () => {
  it('requires REQUEST_ADVANCED for interactive search access', () => {
    assert.equal(hasInteractiveSearchAccess(userWith()), false);
    assert.equal(
      hasInteractiveSearchAccess(userWith(Permission.REQUEST)),
      false
    );
    assert.equal(
      hasInteractiveSearchAccess(userWith(Permission.REQUEST_ADVANCED)),
      true
    );
    assert.equal(hasInteractiveSearchAccess(userWith(Permission.ADMIN)), true);
  });

  it('checks request permission matrix for media type and 4K', () => {
    assert.equal(
      canRequestMediaType(userWith(Permission.REQUEST), MediaType.MOVIE, false),
      true
    );
    assert.equal(
      canRequestMediaType(
        userWith(Permission.REQUEST_MOVIE),
        MediaType.MOVIE,
        false
      ),
      true
    );
    assert.equal(
      canRequestMediaType(userWith(Permission.REQUEST), MediaType.TV, false),
      true
    );
    assert.equal(
      canRequestMediaType(userWith(Permission.REQUEST), MediaType.MOVIE, false),
      true
    );
    assert.equal(
      canRequestMediaType(userWith(Permission.REQUEST_TV), MediaType.TV, false),
      true
    );
    assert.equal(
      canRequestMediaType(
        userWith(Permission.REQUEST_TV),
        MediaType.MOVIE,
        false
      ),
      false
    );
    assert.equal(
      canRequestMediaType(
        userWith(Permission.REQUEST_MOVIE),
        MediaType.MOVIE,
        false
      ),
      true
    );
    assert.equal(
      canRequestMediaType(
        userWith(Permission.REQUEST_MOVIE),
        MediaType.TV,
        false
      ),
      false
    );
    assert.equal(
      canRequestMediaType(
        userWith(Permission.REQUEST_4K_MOVIE),
        MediaType.MOVIE,
        true
      ),
      true
    );
    assert.equal(
      canRequestMediaType(
        userWith(Permission.REQUEST_4K_TV),
        MediaType.TV,
        true
      ),
      true
    );
    assert.equal(
      canRequestMediaType(userWith(Permission.REQUEST), MediaType.MOVIE, true),
      false
    );
    assert.equal(
      canRequestMediaType(
        userWith(Permission.MANAGE_REQUESTS),
        MediaType.MOVIE,
        true
      ),
      true
    );
    assert.equal(
      canRequestMediaType(userWith(Permission.ADMIN), MediaType.TV, true),
      true
    );
  });

  it('mirrors MediaRequest auto-approve semantics for movie and TV', () => {
    assert.equal(
      canAutoApproveInteractive(userWith(), MediaType.MOVIE, false),
      false
    );
    assert.equal(
      canAutoApproveInteractive(
        userWith(Permission.AUTO_APPROVE),
        MediaType.MOVIE,
        false
      ),
      true
    );
    assert.equal(
      canAutoApproveInteractive(
        userWith(Permission.AUTO_APPROVE_MOVIE),
        MediaType.MOVIE,
        false
      ),
      true
    );
    assert.equal(
      canAutoApproveInteractive(
        userWith(Permission.AUTO_APPROVE_MOVIE),
        MediaType.TV,
        false
      ),
      false
    );
    assert.equal(
      canAutoApproveInteractive(
        userWith(Permission.AUTO_APPROVE_TV),
        MediaType.TV,
        false
      ),
      true
    );
    assert.equal(
      canAutoApproveInteractive(
        userWith(Permission.AUTO_APPROVE),
        MediaType.TV,
        false
      ),
      true
    );
    assert.equal(
      canAutoApproveInteractive(
        userWith(Permission.AUTO_APPROVE_4K_MOVIE),
        MediaType.MOVIE,
        true
      ),
      true
    );
    assert.equal(
      canAutoApproveInteractive(
        userWith(Permission.AUTO_APPROVE_4K_MOVIE),
        MediaType.MOVIE,
        false
      ),
      false
    );
    assert.equal(
      canAutoApproveInteractive(
        userWith(Permission.AUTO_APPROVE_4K_TV),
        MediaType.TV,
        true
      ),
      true
    );
    assert.equal(
      canAutoApproveInteractive(
        userWith(Permission.AUTO_APPROVE_4K),
        MediaType.TV,
        true
      ),
      true
    );
    assert.equal(
      canAutoApproveInteractive(
        userWith(Permission.MANAGE_REQUESTS),
        MediaType.TV,
        true
      ),
      true
    );
    assert.equal(
      canAutoApproveInteractive(
        userWith(Permission.ADMIN),
        MediaType.MOVIE,
        true
      ),
      true
    );
  });

  it('allows session owners or manage requests users', () => {
    const owner = new User({ id: 5, permissions: 0 });
    const other = new User({ id: 6, permissions: 0 });
    const manager = new User({
      id: 7,
      permissions: Permission.MANAGE_REQUESTS,
    });
    const admin = new User({ id: 8, permissions: Permission.ADMIN });

    assert.equal(canAccessSession(owner, { userId: 5 }), true);
    assert.equal(canAccessSession(other, { userId: 5 }), false);
    assert.equal(canAccessSession(manager, { userId: 5 }), true);
    assert.equal(canAccessSession(admin, { userId: 5 }), true);
  });
});
