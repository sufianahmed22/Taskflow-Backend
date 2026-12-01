import { deleteWorkspaceCascade } from '../utils/cascade.js';
import mongoose from 'mongoose';
import { Workspace } from '../models/Workspace.js';
import { Membership } from '../models/Membership.js';
import { User } from '../models/User.js';
import { Project } from '../models/Project.js';
import { Task } from '../models/Task.js';
import { Activity } from '../models/Activity.js';
import { Notification } from '../models/Notification.js';
import { ROLES, NOTIFICATION_TYPES, ACTIVITY_ACTIONS } from '../utils/constants.js';
import { AppError } from '../utils/appError.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { emitToSuperAdmins } from '../socket.js';
import { canGrantRole, canModifyMember, inviteRoleProblem } from '../utils/permissions.js';
import { asSafeString, escapeRegex } from '../utils/safeInput.js';

// Helper to generate a unique URL-friendly slug
const generateSlug = async (name) => {
  let baseSlug = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)+/g, '');

  if (!baseSlug) baseSlug = 'workspace';

  let slug = baseSlug;
  let counter = 1;

  while (await Workspace.findOne({ slug })) {
    slug = `${baseSlug}-${Math.random().toString(36).substring(2, 6)}`;
    counter++;
    if (counter > 10) {
      slug = `${baseSlug}-${Date.now()}`;
      break;
    }
  }

  return slug;
};

// 1. Create Workspace
export const createWorkspace = async (req, res, next) => {
  try {
    const { name, description } = req.body;

    // SuperAdmin cannot create or own workspaces
    if (req.user.isSuperAdmin) {
      return next(
        new AppError(
          'Super Admin cannot create or own workspaces. Super Admin is in read-only observation mode.',
          403
        )
      );
    }

    // Role check: Only 'owner' accountType can create workspaces
    if (req.user.accountType === 'member') {
      return next(
        new AppError(
          'Team Member accounts cannot create workspaces. Please ask a Workspace Owner to invite you.',
          403
        )
      );
    }

    // Quota rule: Each user can create at most 1 workspace
    const ownedCount = await Workspace.countDocuments({ ownerId: req.user._id });
    if (ownedCount >= 1) {
      return next(
        new AppError('Workspace limit reached: You can create at most 1 workspace.', 400)
      );
    }

    const slug = await generateSlug(name);

    const workspace = await Workspace.create({
      name,
      slug,
      description: description || '',
      ownerId: req.user._id,
    });

    // Create owner membership
    await Membership.create({
      workspaceId: workspace._id,
      userId: req.user._id,
      role: ROLES.OWNER,
    });

    // Record activity
    await Activity.create({
      workspaceId: workspace._id,
      actorId: req.user._id,
      action: ACTIVITY_ACTIONS.MEMBER_ADDED,
      metadata: { role: ROLES.OWNER, workspaceName: workspace.name },
    });

    // Broadcast newly created workspace to SuperAdmin sockets ONLY (never to every connected user)
    try {
      emitToSuperAdmins('workspace:created', {
        _id: workspace._id,
        name: workspace.name,
        slug: workspace.slug,
        description: workspace.description,
        createdAt: workspace.createdAt,
        updatedAt: workspace.updatedAt,
        ownerId: {
          _id: req.user._id,
          name: req.user.name,
          email: req.user.email,
        },
        role: 'OBSERVER',
        isReadOnly: true,
        isSuperAdminObserver: true,
      });
    } catch (socketErr) {
      console.warn('Socket emit workspace:created skipped:', socketErr.message);
    }

    return sendSuccess(res, 201, 'Workspace created successfully', {
      workspace: {
        ...workspace.toObject(),
        role: ROLES.OWNER,
      },
    });
  } catch (error) {
    next(error);
  }
};

// 2. List user's workspaces
export const getWorkspaces = async (req, res, next) => {
  try {
    let memberships;

    if (req.user.isSuperAdmin) {
      // Superadmin sees all workspaces with Owner populated and read-only observer status
      const allWorkspaces = await Workspace.find()
        .populate('ownerId', 'name email avatar points')
        .sort({ createdAt: -1 });

      const workspacesWithRole = allWorkspaces.map((ws) => ({
        ...ws.toObject(),
        role: 'OBSERVER',
        isReadOnly: true,
        isSuperAdminObserver: true,
      }));

      return sendSuccess(res, 200, 'Workspaces retrieved successfully', {
        workspaces: workspacesWithRole,
      });
    }

    memberships = await Membership.find({ userId: req.user._id })
      .populate({
        path: 'workspaceId',
        select: 'name slug description ownerId createdAt updatedAt',
      })
      .sort({ createdAt: -1 });

    const workspaces = memberships
      .filter((m) => m.workspaceId !== null)
      .map((m) => ({
        ...m.workspaceId.toObject(),
        role: m.role,
        joinedAt: m.joinedAt,
      }));

    return sendSuccess(res, 200, 'Workspaces retrieved successfully', {
      workspaces,
    });
  } catch (error) {
    next(error);
  }
};

// 3. View specific workspace
export const getWorkspaceById = async (req, res, next) => {
  try {
    const memberCount = await Membership.countDocuments({
      workspaceId: req.workspace._id,
    });
    const projectCount = await Project.countDocuments({
      workspaceId: req.workspace._id,
      isArchived: false,
    });

    return sendSuccess(res, 200, 'Workspace details retrieved', {
      workspace: {
        ...req.workspace.toObject(),
        role: req.membership.role,
        isReadOnly: !!req.user.isSuperAdmin,
        stats: {
          memberCount,
          projectCount,
        },
      },
    });
  } catch (error) {
    next(error);
  }
};

// 4. Update workspace details
export const updateWorkspace = async (req, res, next) => {
  try {
    if (req.user.isSuperAdmin) {
      return next(
        new AppError('Super Admin cannot modify workspaces. Super Admin is in read-only observation mode.', 403)
      );
    }

    const { name, description } = req.body;

    if (name) req.workspace.name = name;
    if (description !== undefined) req.workspace.description = description;

    await req.workspace.save();

    return sendSuccess(res, 200, 'Workspace updated successfully', {
      workspace: {
        ...req.workspace.toObject(),
        role: req.membership.role,
      },
    });
  } catch (error) {
    next(error);
  }
};

// 5. Delete workspace (Cascades to related records)
export const deleteWorkspace = async (req, res, next) => {
  try {
    if (req.user.isSuperAdmin) {
      return next(
        new AppError('Super Admin cannot delete workspaces. Super Admin is in read-only observation mode.', 403)
      );
    }

    const workspaceId = req.workspace._id;

    // Remove all associated resources
    await deleteWorkspaceCascade(workspaceId);
    await Workspace.deleteOne({ _id: workspaceId });

    return sendSuccess(res, 200, 'Workspace and associated data deleted permanently', null);
  } catch (error) {
    next(error);
  }
};

// 6. List members of a workspace
export const getMembers = async (req, res, next) => {
  try {
    const members = await Membership.find({ workspaceId: req.workspace._id })
      .populate({
        path: 'userId',
        select: 'name email avatar bio isSuperAdmin points',
      })
      .sort({ createdAt: 1 });

    // SuperAdmin is strictly invisible: nobody can see that SuperAdmin has visibility
    const formattedMembers = members
      .filter((m) => m.userId !== null && !m.userId.isSuperAdmin)
      .map((m) => ({
        membershipId: m._id,
        user: m.userId,
        role: m.role,
        joinedAt: m.joinedAt,
      }));

    return sendSuccess(res, 200, 'Workspace members retrieved', {
      members: formattedMembers,
    });
  } catch (error) {
    next(error);
  }
};

// 7. Add member by email
export const addMember = async (req, res, next) => {
  try {
    if (req.user.isSuperAdmin) {
      return next(
        new AppError('Super Admin cannot add workspace members.', 403)
      );
    }

    const { email, role } = req.body;

    // Nobody can be added as Owner, and only the Owner can add an Admin
    const roleProblem = inviteRoleProblem(req.membership.role, role || ROLES.MEMBER);
    if (roleProblem) return next(new AppError(roleProblem.message, roleProblem.status));

    // Unverified accounts cannot invite people by email (stops the platform being used to send mail to strangers)
    if (!req.user.emailVerified) {
      return next(new AppError('Please confirm your own email address first. Check your inbox for our message, or ask for a new one in the banner at the top.', 403));
    }

    const userToAdd = await User.findOne({ email: email.toLowerCase() });
    if (!userToAdd) {
      return next(
        new AppError(
          `User with email "${email}" does not exist. They must register for an account first.`,
          404
        )
      );
    }

    // Disallow adding Super Admin to any workspace
    if (userToAdd.isSuperAdmin) {
      return next(
        new AppError(
          'Cannot add Super Admin as a workspace member. Super Admin is an independent platform observer.',
          400
        )
      );
    }

    // Check if already a member
    const existingMembership = await Membership.findOne({
      workspaceId: req.workspace._id,
      userId: userToAdd._id,
    });

    if (existingMembership) {
      return next(
        new AppError(`User ${email} is already a member of this workspace`, 409)
      );
    }

    const membership = await Membership.create({
      workspaceId: req.workspace._id,
      userId: userToAdd._id,
      role: role || ROLES.MEMBER,
    });

    // Create Notification
    await Notification.create({
      recipientId: userToAdd._id,
      workspaceId: req.workspace._id,
      type: NOTIFICATION_TYPES.WORKSPACE_MEMBER_ADDED,
      kind: 'invitation',
      title: 'Added to Workspace',
      message: `You were added to "${req.workspace.name}" as ${membership.role}.`,
      resourceType: 'workspace',
      resourceId: req.workspace._id,
    });

    // Record Activity
    await Activity.create({
      workspaceId: req.workspace._id,
      actorId: req.user._id,
      action: ACTIVITY_ACTIONS.MEMBER_ADDED,
      metadata: {
        memberName: userToAdd.name,
        memberEmail: userToAdd.email,
        role: membership.role,
      },
    });

    return sendSuccess(res, 201, 'Member added to workspace successfully', {
      membership: {
        membershipId: membership._id,
        user: {
          _id: userToAdd._id,
          name: userToAdd.name,
          email: userToAdd.email,
          avatar: userToAdd.avatar,
        },
        role: membership.role,
        joinedAt: membership.joinedAt,
      },
    });
  } catch (error) {
    next(error);
  }
};

// 8. Update member role
export const updateMemberRole = async (req, res, next) => {
  try {
    if (req.user.isSuperAdmin) {
      return next(
        new AppError('Super Admin cannot modify member roles. Super Admin is in read-only observation mode.', 403)
      );
    }

    const { userId } = req.params;
    const { role } = req.body;

    const membership = await Membership.findOne({
      workspaceId: req.workspace._id,
      userId,
    });

    if (!membership) {
      return next(new AppError('Membership record not found', 404));
    }

    // Privilege-escalation guards: admins cannot touch owners, and only owners can grant `owner`
    if (!canModifyMember(req.membership.role, membership.role)) {
      return next(new AppError('Only a Workspace Owner can change an Owner\'s role.', 403));
    }
    if (!canGrantRole(req.membership.role, role)) {
      return next(new AppError('Only the Workspace Owner can make someone an Admin or Owner. You can set the role to Member.', 403));
    }

    // Protection: Prevent demoting the last owner
    if (membership.role === ROLES.OWNER && role !== ROLES.OWNER) {
      const ownerCount = await Membership.countDocuments({
        workspaceId: req.workspace._id,
        role: ROLES.OWNER,
      });

      if (ownerCount <= 1) {
        return next(
          new AppError(
            'Cannot demote the last remaining owner. Promote another member to Owner first.',
            400
          )
        );
      }
    }

    membership.role = role;
    await membership.save();

    return sendSuccess(res, 200, 'Member role updated successfully', {
      membership,
    });
  } catch (error) {
    next(error);
  }
};

// 9. Remove member from workspace
export const removeMember = async (req, res, next) => {
  try {
    if (req.user.isSuperAdmin) {
      return next(
        new AppError('Super Admin cannot remove members. Super Admin is in read-only observation mode.', 403)
      );
    }

    const { userId } = req.params;
    const isSelfLeaving = req.user._id.toString() === userId;

    // Only Workspace Owner can remove members (or a user removing themselves)
    if (!isSelfLeaving && req.membership.role !== ROLES.OWNER) {
      return next(
        new AppError('Only the Workspace Owner has permission to remove team members from this workspace or project.', 403)
      );
    }

    const membership = await Membership.findOne({
      workspaceId: req.workspace._id,
      userId,
    });

    if (!membership) {
      return next(new AppError('User is not a member of this workspace', 404));
    }

    // Protection: Prevent removing the last owner
    if (membership.role === ROLES.OWNER) {
      const ownerCount = await Membership.countDocuments({
        workspaceId: req.workspace._id,
        role: ROLES.OWNER,
      });

      if (ownerCount <= 1) {
        return next(
          new AppError(
            'Cannot remove the last owner of the workspace. Assign another owner or delete the workspace.',
            400
          )
        );
      }
    }

    await Membership.deleteOne({ _id: membership._id });

    // Clean up everything that still ties the removed user to this workspace:
    //  - unassign from tasks and stop their running timers
    //  - hand over projects they supervised to the workspace owner
    await Task.updateMany(
      { workspaceId: req.workspace._id },
      { $pull: { assigneeIds: membership.userId, activeTimers: { userId: membership.userId } } }
    );
    await Project.updateMany(
      { workspaceId: req.workspace._id, supervisorId: membership.userId },
      { $set: { supervisorId: req.workspace.ownerId } }
    );
    // ... and take them off every project team of this workspace (their tasks were already handled above)
    await Project.updateMany(
      { workspaceId: req.workspace._id, memberIds: membership.userId },
      { $pull: { memberIds: membership.userId } }
    );

    return sendSuccess(
      res,
      200,
      isSelfLeaving
        ? 'You have successfully left the workspace'
        : 'Member removed from workspace successfully',
      null
    );
  } catch (error) {
    next(error);
  }
};

// 9. Search within a Workspace (Projects, Tasks, Members)
export const searchWorkspace = async (req, res, next) => {
  try {
    const workspaceId = req.workspace._id;
    const query = asSafeString(req.query.q, { field: 'search query' });
    if (!query) {
      return sendSuccess(res, 200, 'Search results', {
        query: '',
        projects: [],
        tasks: [],
        members: [],
      });
    }

    // User text is escaped: it is matched literally, never interpreted as a regular expression
    const regex = { $regex: escapeRegex(query), $options: 'i' };

    // Search Projects
    const projectsPromise = Project.find({
      workspaceId,
      $or: [{ name: regex }, { description: regex }],
    })
      .select('name description color status')
      .limit(10);

    // Search Tasks
    const tasksPromise = Task.find({
      workspaceId,
      $or: [{ title: regex }, { description: regex }, { labels: regex }],
    })
      .populate('projectId', 'name color')
      .populate('assigneeIds', 'name avatar')
      .select('title status priority dueDate projectId assigneeIds labels')
      .limit(15);

    // Search Workspace Members
    const memberships = await Membership.find({ workspaceId }).populate(
      'userId',
      'name email avatar'
    );
    const matchedMembers = memberships
      .filter(
        (m) =>
          m.userId &&
          (m.userId.name?.toLowerCase().includes(query.toLowerCase()) ||
            m.userId.email?.toLowerCase().includes(query.toLowerCase()))
      )
      .slice(0, 10)
      .map((m) => ({
        _id: m.userId._id,
        name: m.userId.name,
        email: m.userId.email,
        avatar: m.userId.avatar,
        role: m.role,
      }));

    const [projects, tasks] = await Promise.all([
      projectsPromise,
      tasksPromise,
    ]);

    return sendSuccess(res, 200, 'Search results', {
      query,
      projects,
      tasks,
      members: matchedMembers,
    });
  } catch (error) {
    next(error);
  }
};
