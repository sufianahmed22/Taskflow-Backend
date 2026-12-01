import { ROLES } from './constants.js';

// Role-management rules (single source of truth):
//  - OWNER   may invite as `member` / `admin` (never `owner`: a workspace has one Owner) and may change
//            any role of an existing member (this keeps handing over ownership possible).
//  - ADMIN   may only invite / change people to `member` and may NOT modify an owner.
//  - MEMBER  may not manage roles at all.
export const canGrantRole = (actorRole, roleToGrant) => {
  if (actorRole === ROLES.OWNER) return true;
  if (actorRole === ROLES.ADMIN) return roleToGrant === ROLES.MEMBER;
  return false;
};

// Roles a person may give when INVITING or ADDING someone new
export const canInviteRole = (actorRole, roleToGive) => {
  if (actorRole === ROLES.OWNER) return [ROLES.MEMBER, ROLES.ADMIN].includes(roleToGive);
  if (actorRole === ROLES.ADMIN) return roleToGive === ROLES.MEMBER;
  return false;
};

// The plain sentence and status for a refused invite role, or null when it is allowed
export const inviteRoleProblem = (actorRole, roleToGive) => {
  if (roleToGive === ROLES.OWNER) {
    return { status: 400, message: 'A workspace has one Owner, so nobody can be invited as Owner. Choose Member or Admin.' };
  }
  if (!canInviteRole(actorRole, roleToGive)) {
    return { status: 403, message: 'Only the Workspace Owner can invite someone as Admin. You can invite people as Member.' };
  }
  return null;
};

export const canModifyMember = (actorRole, targetCurrentRole) => {
  if (actorRole === ROLES.OWNER) return true;
  if (actorRole === ROLES.ADMIN) return targetCurrentRole !== ROLES.OWNER;
  return false;
};

export const isOwnerOrAdmin = (role) => [ROLES.OWNER, ROLES.ADMIN].includes(role);
