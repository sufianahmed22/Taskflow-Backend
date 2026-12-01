import crypto from 'crypto';
import mongoose from 'mongoose';
import { Invitation } from '../models/Invitation.js';
import { Workspace } from '../models/Workspace.js';
import { User } from '../models/User.js';
import { Membership } from '../models/Membership.js';
import { Notification } from '../models/Notification.js';
import { Activity } from '../models/Activity.js';
import { ROLES, NOTIFICATION_TYPES, ACTIVITY_ACTIONS } from '../utils/constants.js';
import { AppError } from '../utils/appError.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { canInviteRole, inviteRoleProblem } from '../utils/permissions.js';
import { sendInvitationEmail } from '../services/invitationEmails.js';

// A role stored on an invitation is only honoured if the inviter is *still* allowed to grant it
// (blocks old/forged admin-created `owner` invites).
const resolveInviteRole = async (invite) => {
  const wanted = invite.role || ROLES.MEMBER;
  if (wanted === ROLES.MEMBER) return wanted;
  const inviter = await Membership.findOne({ workspaceId: invite.workspaceId?._id || invite.workspaceId, userId: invite.invitedBy });
  return inviter && canInviteRole(inviter.role, wanted) ? wanted : ROLES.MEMBER;
};

const buildJoinUrl = (token) => {
  const base = (process.env.CLIENT_URL || 'http://localhost:5173').split(',')[0].trim().replace(/\/+$/, '');
  return `${base}/join?token=${token}`;
};

// Helper: Auto-enroll user into any workspace that has a pending invitation for their email.
// SECURITY: only call this when the user's email is PROVEN (e.g. a Google account with
// email_verified = true). Calling it after a plain password sign-up would let anyone claim
// somebody else's invitation just by typing their address.
export const processPendingInvitations = async (user) => {
  if (!user || !user.email) return [];

  const pendingInvites = await Invitation.find({
    email: user.email.toLowerCase().trim(),
    status: 'pending',
    expiresAt: { $gt: new Date() },
  });

  const enrolledWorkspaces = [];

  for (const invite of pendingInvites) {
    try {
      // Check if membership already exists
      const existing = await Membership.findOne({
        workspaceId: invite.workspaceId,
        userId: user._id,
      });

      if (!existing) {
        const grantedRole = await resolveInviteRole(invite);
        await Membership.create({
          workspaceId: invite.workspaceId,
          userId: user._id,
          role: grantedRole,
        });

        const workspace = await Workspace.findById(invite.workspaceId);

        // Notify user
        await Notification.create({
          recipientId: user._id,
          workspaceId: invite.workspaceId,
          type: NOTIFICATION_TYPES.WORKSPACE_MEMBER_ADDED,
          kind: 'self_action',
          title: 'Welcome to Workspace',
          message: `You were automatically added to "${workspace?.name || 'Workspace'}" based on your pending invitation.`,
          resourceType: 'workspace',
          resourceId: invite.workspaceId,
        });

        // Record Activity
        await Activity.create({
          workspaceId: invite.workspaceId,
          actorId: user._id,
          action: ACTIVITY_ACTIONS.MEMBER_ADDED,
          metadata: {
            memberName: user.name,
            memberEmail: user.email,
            role: grantedRole,
            autoEnrolled: true,
          },
        });

        enrolledWorkspaces.push(workspace);
      }

      invite.status = 'accepted';
      invite.acceptedBy = user._id;
      invite.acceptedAt = new Date();
      await invite.save();
    } catch (err) {
      console.error('Error processing pending invitation:', err);
    }
  }

  return enrolledWorkspaces;
};

// 1. Invite a member by email or add directly if they exist
export const inviteMember = async (req, res, next) => {
  try {
    if (req.user.isSuperAdmin) {
      return next(new AppError('Super Admin cannot invite workspace members.', 403));
    }

    const workspaceId = req.params.workspaceId || req.params.id;
    const { email, role = ROLES.MEMBER } = req.body;

    if (!email || !email.trim()) {
      return next(new AppError('Please provide a valid email address to invite.', 400));
    }

    const cleanEmail = email.trim().toLowerCase();

    // Verify workspace permissions (Only Workspace Owner or Admin)
    const membership = await Membership.findOne({
      workspaceId,
      userId: req.user._id,
    });

    if (!membership || ![ROLES.OWNER, ROLES.ADMIN].includes(membership.role)) {
      return next(new AppError('Only the Workspace Owner or Admin has permission to invite members.', 403));
    }

    // Nobody can be invited as Owner, and only the Owner can invite an Admin
    const roleProblem = inviteRoleProblem(membership.role, role);
    if (roleProblem) return next(new AppError(roleProblem.message, roleProblem.status));

    // Unverified accounts cannot invite people by email (stops the platform being used to send mail to strangers)
    if (!req.user.emailVerified) {
      return next(new AppError('Please confirm your own email address first. Check your inbox for our message, or ask for a new one in the banner at the top.', 403));
    }

    const workspace = await Workspace.findById(workspaceId);
    if (!workspace) {
      return next(new AppError('Workspace not found.', 404));
    }

    // Check if user already exists on platform
    const existingUser = await User.findOne({ email: cleanEmail });

    if (existingUser) {
      // Disallow adding Super Admin to workspaces
      if (existingUser.isSuperAdmin) {
        return next(
          new AppError('Cannot add Super Admin as a workspace member. Super Admin is an independent observer.', 400)
        );
      }

      // Check if already a member in this workspace
      const alreadyMember = await Membership.findOne({
        workspaceId,
        userId: existingUser._id,
      });

      if (alreadyMember) {
        return next(new AppError(`User ${cleanEmail} is already a member of this workspace.`, 409));
      }

      // Add user directly
      const newMembership = await Membership.create({
        workspaceId,
        userId: existingUser._id,
        role: role || ROLES.MEMBER,
      });

      // Notification
      await Notification.create({
        recipientId: existingUser._id,
        workspaceId,
        type: NOTIFICATION_TYPES.WORKSPACE_MEMBER_ADDED,
        kind: 'invitation',
        title: 'Added to Workspace',
        message: `You were added to "${workspace.name}" as ${newMembership.role}.`,
        resourceType: 'workspace',
        resourceId: workspaceId,
      });

      // Activity
      await Activity.create({
        workspaceId,
        actorId: req.user._id,
        action: ACTIVITY_ACTIONS.MEMBER_ADDED,
        metadata: {
          memberName: existingUser.name,
          memberEmail: existingUser.email,
          role: newMembership.role,
        },
      });

      return sendSuccess(res, 201, `Member ${existingUser.name} added to workspace successfully.`, {
        status: 'added',
        membership: {
          membershipId: newMembership._id,
          user: {
            _id: existingUser._id,
            name: existingUser.name,
            email: existingUser.email,
            avatar: existingUser.avatar,
          },
          role: newMembership.role,
          joinedAt: newMembership.joinedAt,
        },
      });
    }

    // User does not exist on platform yet -> Create secure pending invitation
    // Check if an active pending invite already exists for this email in this workspace
    let pendingInvite = await Invitation.findOne({
      workspaceId,
      email: cleanEmail,
      status: 'pending',
      expiresAt: { $gt: new Date() },
    });

    if (pendingInvite) {
      return sendSuccess(res, 200, `Invitation already pending for ${cleanEmail}. Share the invite link with them so they can join.`, {
        status: 'already_invited',
        invitation: pendingInvite,
        joinUrl: buildJoinUrl(pendingInvite.token),
      });
    }

    const token = crypto.randomBytes(24).toString('hex');
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000); // 30 days validity

    pendingInvite = await Invitation.create({
      workspaceId,
      invitedBy: req.user._id,
      email: cleanEmail,
      role: role || ROLES.MEMBER,
      token,
      type: 'email',
      status: 'pending',
      expiresAt,
    });

    sendInvitationEmail({ invitation: pendingInvite, inviter: req.user, workspace });

    // Record Activity
    await Activity.create({
      workspaceId,
      actorId: req.user._id,
      action: ACTIVITY_ACTIONS.MEMBER_ADDED,
      metadata: {
        memberEmail: cleanEmail,
        role: pendingInvite.role,
        isPendingInvitation: true,
      },
    });

    return sendSuccess(res, 201, `Invitation recorded for ${cleanEmail}. Share the invite link with them; they join by opening it while signed in with that email.`, {
      status: 'invited',
      invitation: pendingInvite,
      joinUrl: buildJoinUrl(pendingInvite.token),
    });
  } catch (error) {
    next(error);
  }
};

// 2. Get all pending invitations for a workspace
export const getWorkspaceInvitations = async (req, res, next) => {
  try {
    const workspaceId = req.params.workspaceId || req.params.id;

    const invitations = await Invitation.find({
      workspaceId,
      status: 'pending',
      expiresAt: { $gt: new Date() },
    })
      .populate('invitedBy', 'name email avatar')
      .sort({ createdAt: -1 });

    return sendSuccess(res, 200, 'Pending workspace invitations retrieved', {
      invitations,
    });
  } catch (error) {
    next(error);
  }
};

// 3. Revoke / cancel a pending invitation
export const revokeInvitation = async (req, res, next) => {
  try {
    if (req.user.isSuperAdmin) {
      return next(new AppError('Super Admin cannot revoke invitations.', 403));
    }

    const workspaceId = req.params.workspaceId || req.params.id;
    const invitationId = req.params.invitationId;

    const invitation = await Invitation.findOne({
      _id: invitationId,
      workspaceId,
    });

    if (!invitation) {
      return next(new AppError('Invitation not found in this workspace.', 404));
    }

    invitation.status = 'revoked';
    await invitation.save();

    return sendSuccess(res, 200, 'Invitation revoked successfully', {
      invitation,
    });
  } catch (error) {
    next(error);
  }
};

// 4. Get or create a shareable join link for a workspace
export const getOrCreateShareableInviteLink = async (req, res, next) => {
  try {
    if (req.user.isSuperAdmin) {
      return next(new AppError('Super Admin cannot generate workspace invite links.', 403));
    }

    const workspaceId = req.params.workspaceId || req.params.id;

    // Check membership role
    const membership = await Membership.findOne({
      workspaceId,
      userId: req.user._id,
    });

    if (!membership || ![ROLES.OWNER, ROLES.ADMIN].includes(membership.role)) {
      return next(new AppError('Only the Workspace Owner or Admin can generate invite links.', 403));
    }

    // Look for active existing link invitation
    let linkInvite = await Invitation.findOne({
      workspaceId,
      type: 'link',
      status: 'pending',
      expiresAt: { $gt: new Date() },
    });

    if (!linkInvite) {
      const token = crypto.randomBytes(24).toString('hex');
      const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000); // 30 days

      linkInvite = await Invitation.create({
        workspaceId,
        invitedBy: req.user._id,
        role: ROLES.MEMBER,
        token,
        type: 'link',
        status: 'pending',
        expiresAt,
      });
    }

    return sendSuccess(res, 200, 'Shareable invite link retrieved successfully', {
      token: linkInvite.token,
      expiresAt: linkInvite.expiresAt,
      role: linkInvite.role,
    });
  } catch (error) {
    next(error);
  }
};

// 5. Public: Inspect an invitation by its token (No login required)
export const getInvitationByToken = async (req, res, next) => {
  try {
    const { token } = req.params;

    if (!token) {
      return next(new AppError('Invitation token is required.', 400));
    }

    const invitation = await Invitation.findOne({
      token,
      status: 'pending',
      expiresAt: { $gt: new Date() },
    })
      .populate('workspaceId', 'name slug description')
      .populate('invitedBy', 'name avatar');

    if (!invitation || !invitation.workspaceId) {
      return next(new AppError('This invitation link is invalid, expired, or has been revoked.', 404));
    }

    return sendSuccess(res, 200, 'Invitation details retrieved', {
      invitation: {
        token: invitation.token,
        type: invitation.type,
        role: invitation.role,
        email: invitation.email,
        expiresAt: invitation.expiresAt,
        workspace: invitation.workspaceId,
        invitedBy: invitation.invitedBy,
      },
    });
  } catch (error) {
    next(error);
  }
};

// 6. Protected: Accept an invitation by token and join workspace
export const acceptInvitationByToken = async (req, res, next) => {
  try {
    if (req.user.isSuperAdmin) {
      return next(new AppError('Super Admin cannot join workspaces via invitation.', 403));
    }

    const { token } = req.params;

    const invitation = await Invitation.findOne({
      token,
      status: 'pending',
      expiresAt: { $gt: new Date() },
    }).populate('workspaceId');

    if (!invitation || !invitation.workspaceId) {
      return next(new AppError('This invitation is invalid or has expired.', 404));
    }

    const workspace = invitation.workspaceId;

    // Check if user is already a member
    const existingMembership = await Membership.findOne({
      workspaceId: workspace._id,
      userId: req.user._id,
    });

    if (existingMembership) {
      return sendSuccess(res, 200, `You are already a member of "${workspace.name}".`, {
        workspace,
        role: existingMembership.role,
      });
    }

    // If invitation was directed to a specific email, verify email match
    if (
      invitation.type === 'email' &&
      invitation.email &&
      invitation.email.toLowerCase() !== req.user.email.toLowerCase()
    ) {
      return next(
        new AppError(
          `This invitation was addressed specifically to ${invitation.email}. Please log in with that email to accept.`,
          403
        )
      );
    }

    // Create membership (role re-validated against the inviter's current rights)
    const membership = await Membership.create({
      workspaceId: workspace._id,
      userId: req.user._id,
      role: await resolveInviteRole(invitation),
    });

    // Mark email invitation accepted (link invitations remain active for multiple joins)
    if (invitation.type === 'email') {
      invitation.status = 'accepted';
      invitation.acceptedBy = req.user._id;
      invitation.acceptedAt = new Date();
      await invitation.save();
    }

    // Notification
    await Notification.create({
      recipientId: req.user._id,
      workspaceId: workspace._id,
      type: NOTIFICATION_TYPES.WORKSPACE_MEMBER_ADDED,
      kind: 'self_action',
      title: 'Joined Workspace',
      message: `You joined "${workspace.name}" via invitation.`,
      resourceType: 'workspace',
      resourceId: workspace._id,
    });

    // Activity
    await Activity.create({
      workspaceId: workspace._id,
      actorId: req.user._id,
      action: ACTIVITY_ACTIONS.MEMBER_ADDED,
      metadata: {
        memberName: req.user.name,
        memberEmail: req.user.email,
        role: membership.role,
        viaInviteToken: true,
      },
    });

    return sendSuccess(res, 200, `You have successfully joined "${workspace.name}"!`, {
      workspace,
      membership,
    });
  } catch (error) {
    next(error);
  }
};
