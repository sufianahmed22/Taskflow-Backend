import { Project } from '../models/Project.js';
import { Task } from '../models/Task.js';
import { Activity } from '../models/Activity.js';
import { AppError } from '../utils/appError.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { ROLES, PROJECT_STATUS, ACTIVITY_ACTIONS, TASK_STATUS } from '../utils/constants.js';
import { notifyLeads, broadcastProject } from '../services/projectProgress.js';

const isOnTeam = (project, userId) => (project.memberIds || []).some((id) => String(id) === String(userId));
const isSupervisor = (project, userId) => project.supervisorId && String(project.supervisorId) === String(userId);

const common = (req) => {
  if (req.user.isSuperAdmin) {
    return new AppError('Super Admin cannot start or complete projects. Super Admin is in read-only observation mode.', 403);
  }
  if (req.project.isArchived || req.project.status === PROJECT_STATUS.ARCHIVED) {
    return new AppError('This project is archived. Bring it back first.', 409);
  }
  return null;
};

// POST /api/projects/:projectId/start  (people on the project team)
export const startProject = async (req, res, next) => {
  try {
    const problem = common(req);
    if (problem) return next(problem);
    const project = req.project;
    if (!isOnTeam(project, req.user._id)) {
      return next(new AppError('Only the people on this project\'s team can start it.', 403));
    }
    if (project.status === PROJECT_STATUS.COMPLETED) {
      return next(new AppError('This project is already completed.', 409));
    }
    if (project.status !== PROJECT_STATUS.PLANNING) {
      return next(new AppError(project.status === PROJECT_STATUS.ACTIVE ? 'This project has already been started.' : 'This project is on hold, so it cannot be started.', 409));
    }

    // Conditional update: if two people press Start at once, only the first one wins
    const startedAt = new Date();
    const done = await Project.updateOne(
      { _id: project._id, status: PROJECT_STATUS.PLANNING, isArchived: { $ne: true } },
      { $set: { status: PROJECT_STATUS.ACTIVE, startedAt, startedBy: req.user._id, completedAt: null, completedBy: null } }
    );
    if (!done.modifiedCount) return next(new AppError('This project has already been started.', 409));

    await Activity.create({
      workspaceId: project.workspaceId, projectId: project._id, actorId: req.user._id,
      action: ACTIVITY_ACTIONS.PROJECT_STARTED, metadata: { projectName: project.name },
    });
    await notifyLeads(project, req.user._id, 'Project started', `${req.user.name} started the project "${project.name}".`);
    const fields = { status: PROJECT_STATUS.ACTIVE, startedAt, startedBy: { _id: String(req.user._id), name: req.user.name } };
    broadcastProject(project, fields);
    return sendSuccess(res, 200, 'Project started', { project: fields });
  } catch (error) { next(error); }
};

// POST /api/projects/:projectId/complete  (team, supervisor, Owner, Admins)
export const completeProject = async (req, res, next) => {
  try {
    const problem = common(req);
    if (problem) return next(problem);
    const project = req.project;
    const allowed = [ROLES.OWNER, ROLES.ADMIN].includes(req.membership?.role) || isSupervisor(project, req.user._id) || isOnTeam(project, req.user._id);
    if (!allowed) return next(new AppError('Only the people on this project\'s team, its supervisor, an Admin or the Owner can complete it.', 403));
    if (project.status === PROJECT_STATUS.COMPLETED) return next(new AppError('This project is already completed.', 409));
    if (project.status !== PROJECT_STATUS.ACTIVE) return next(new AppError('Start the project before you complete it.', 409));

    const [total, notDone] = await Promise.all([
      Task.countDocuments({ projectId: project._id, archivedAt: null }),
      Task.countDocuments({ projectId: project._id, archivedAt: null, status: { $ne: TASK_STATUS.DONE } }),
    ]);
    if (total === 0) return next(new AppError('Add at least one task before you complete the project.', 409));
    if (notDone > 0) return next(new AppError(`${notDone} ${notDone === 1 ? 'task is' : 'tasks are'} still not done.`, 409));

    const completedAt = new Date();
    const done = await Project.updateOne(
      { _id: project._id, status: PROJECT_STATUS.ACTIVE, isArchived: { $ne: true } },
      { $set: { status: PROJECT_STATUS.COMPLETED, completedAt, completedBy: req.user._id } }
    );
    if (!done.modifiedCount) return next(new AppError('This project is already completed.', 409));

    await Activity.create({
      workspaceId: project.workspaceId, projectId: project._id, actorId: req.user._id,
      action: ACTIVITY_ACTIONS.PROJECT_COMPLETED, metadata: { projectName: project.name },
    });
    await notifyLeads(project, req.user._id, 'Project completed', `${req.user.name} completed the project "${project.name}".`);
    const fields = { status: PROJECT_STATUS.COMPLETED, completedAt, completedBy: { _id: String(req.user._id), name: req.user.name } };
    broadcastProject(project, fields);
    return sendSuccess(res, 200, 'Project completed', { project: fields });
  } catch (error) { next(error); }
};
