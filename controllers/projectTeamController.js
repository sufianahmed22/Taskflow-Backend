import { Project } from '../models/Project.js';
import { Membership } from '../models/Membership.js';
import { User } from '../models/User.js';
import { Activity } from '../models/Activity.js';
import { Notification } from '../models/Notification.js';
import { AppError } from '../utils/appError.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { ROLES, ACTIVITY_ACTIONS, NOTIFICATION_TYPES } from '../utils/constants.js';

const MAX_TEAM = 100;

// Who may change a project's team: the Owner, the Admins, and the supervisor of THIS project
export const canManageProjectTeam = (project, membership, userId) =>
  [ROLES.OWNER, ROLES.ADMIN].includes(membership?.role) ||
  (project.supervisorId && String(project.supervisorId) === String(userId));

// The team as shown to everyone who can open the project: supervisor first, then the added people.
// Names, pictures and roles only, never email addresses.
export const buildProjectTeam = async (project) => {
  const memberIds = (project.memberIds || []).map(String);
  const supervisorId = project.supervisorId ? String(project.supervisorId._id || project.supervisorId) : null;
  const ids = [...new Set([...(supervisorId ? [supervisorId] : []), ...memberIds])];
  if (!ids.length) return [];
  const [users, memberships] = await Promise.all([
    User.find({ _id: { $in: ids }, isSuperAdmin: { $ne: true } }).select('name avatar').lean(),
    Membership.find({ workspaceId: project.workspaceId, userId: { $in: ids } }).select('userId role').lean(),
  ]);
  const userById = new Map(users.map((u) => [String(u._id), u]));
  const roleById = new Map(memberships.map((m) => [String(m.userId), m.role]));
  return ids
    .filter((id) => userById.has(id) && roleById.has(id)) // anyone who left the workspace drops out
    .map((id) => ({
      _id: id,
      name: userById.get(id).name,
      avatar: userById.get(id).avatar || '',
      role: roleById.get(id),
      isSupervisor: id === supervisorId,
    }));
};

const guard = (req) => {
  if (req.user.isSuperAdmin) {
    return new AppError('Super Admin cannot change project teams. Super Admin is in read-only observation mode.', 403);
  }
  if (!canManageProjectTeam(req.project, req.membership, req.user._id)) {
    return new AppError('Only the Owner, an Admin or the supervisor of this project can change the project team.', 403);
  }
  if (req.project.isArchived) {
    return new AppError('This project is archived. Bring it back before you change its team.', 409);
  }
  return null;
};

// POST /api/projects/:projectId/members { userId }
export const addProjectMember = async (req, res, next) => {
  try {
    const problem = guard(req);
    if (problem) return next(problem);

    const { userId } = req.body;
    const project = req.project;

    const person = await User.findById(userId).select('name avatar isSuperAdmin');
    if (!person || person.isSuperAdmin) {
      return next(new AppError('That person is not a member of this workspace.', 404));
    }
    const membership = await Membership.findOne({ workspaceId: project.workspaceId, userId });
    if (!membership) {
      return next(new AppError('That person is not a member of this workspace. Invite them to the workspace first.', 404));
    }
    if (project.supervisorId && String(project.supervisorId) === String(userId)) {
      return next(new AppError('This person supervises the project, so they are already on the team.', 409));
    }
    if ((project.memberIds || []).some((id) => String(id) === String(userId))) {
      return next(new AppError('This person is already on the project team.', 409));
    }
    if ((project.memberIds || []).length >= MAX_TEAM) {
      return next(new AppError(`A project team can have at most ${MAX_TEAM} people.`, 409));
    }

    // $addToSet with a "not in the list yet" filter keeps two quick clicks from adding someone twice
    const res1 = await Project.updateOne(
      { _id: project._id, memberIds: { $ne: person._id } },
      { $addToSet: { memberIds: person._id } }
    );
    if (!res1.modifiedCount) {
      return next(new AppError('This person is already on the project team.', 409));
    }

    await Activity.create({
      workspaceId: project.workspaceId,
      projectId: project._id,
      actorId: req.user._id,
      action: ACTIVITY_ACTIONS.PROJECT_MEMBER_ADDED,
      metadata: { projectName: project.name, targetName: person.name },
    });
    if (String(person._id) !== String(req.user._id)) {
      await Notification.create({
        recipientId: person._id,
        senderId: req.user._id,
        workspaceId: project.workspaceId,
        type: NOTIFICATION_TYPES.PROJECT_MEMBER_ADDED,
        kind: 'assigned',
        title: 'Added to a project',
        message: `You were added to the project "${project.name}".`,
        resourceType: 'project',
        resourceId: project._id,
      });
    }

    const fresh = await Project.findById(project._id).select('workspaceId supervisorId memberIds');
    return sendSuccess(res, 201, 'Person added to the project team', { team: await buildProjectTeam(fresh) });
  } catch (error) {
    next(error);
  }
};

// DELETE /api/projects/:projectId/members/:userId  (their tasks stay as they are)
export const removeProjectMember = async (req, res, next) => {
  try {
    const problem = guard(req);
    if (problem) return next(problem);

    const { userId } = req.params;
    const project = req.project;
    if (!/^[a-fA-F0-9]{24}$/.test(String(userId))) {
      return next(new AppError('Please check the person you picked.', 400));
    }
    if (project.supervisorId && String(project.supervisorId) === String(userId)) {
      return next(new AppError('This person supervises the project. Change the supervisor first.', 409));
    }
    if (!(project.memberIds || []).some((id) => String(id) === String(userId))) {
      return next(new AppError('That person is not on the project team.', 404));
    }

    await Project.updateOne({ _id: project._id }, { $pull: { memberIds: userId } });

    const person = await User.findById(userId).select('name');
    await Activity.create({
      workspaceId: project.workspaceId,
      projectId: project._id,
      actorId: req.user._id,
      action: ACTIVITY_ACTIONS.PROJECT_MEMBER_REMOVED,
      metadata: { projectName: project.name, targetName: person?.name || 'a person' },
    });

    const fresh = await Project.findById(project._id).select('workspaceId supervisorId memberIds');
    return sendSuccess(res, 200, 'Person taken off the project team', { team: await buildProjectTeam(fresh) });
  } catch (error) {
    next(error);
  }
};
