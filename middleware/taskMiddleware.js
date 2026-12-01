import mongoose from 'mongoose';
import { Task } from '../models/Task.js';
import { Project } from '../models/Project.js';
import { Membership } from '../models/Membership.js';
import { ROLES } from '../utils/constants.js';
import { AppError } from '../utils/appError.js';

export const requireTaskAccess = async (req, res, next) => {
  try {
    const { taskId } = req.params;

    if (!taskId || !mongoose.Types.ObjectId.isValid(taskId)) {
      return next(new AppError('A valid Task ID is required', 400));
    }

    const task = await Task.findById(taskId);
    if (!task) {
      return next(new AppError('Task not found', 404));
    }

    // Superadmin read-only observation mode
    if (req.user && req.user.isSuperAdmin) {
      if (req.method !== 'GET') {
        return next(
          new AppError(
            'Super Admin is in read-only observation mode and cannot modify tasks, review deliverables, or log time.',
            403
          )
        );
      }
      req.task = task;
      req.membership = { role: 'OBSERVER', isObserver: true, userId: req.user._id, workspaceId: task.workspaceId };
      return next();
    }

    // Check membership in task's workspace
    const membership = await Membership.findOne({
      workspaceId: task.workspaceId,
      userId: req.user._id,
    });

    if (!membership) {
      return next(
        new AppError('You do not have permission to access this task', 403)
      );
    }

    req.task = task;
    req.membership = membership;
    next();
  } catch (error) {
    next(error);
  }
};

// Only people who actually work on / own a task may change or delete it:
// workspace Owner/Admin, the task creator, an assignee, or the project supervisor.
// (Plain members can still read, comment, flag blockers and track time on tasks they can see.)
// Same rule as requireTaskEditor, as a plain yes/no (used by bulk changes)
export const canEditTask = ({ user, membership, task, project }) => {
  if (!membership || membership.isObserver) return false;
  if ([ROLES.OWNER, ROLES.ADMIN].includes(membership.role)) return true;
  const userId = String(user._id);
  if (task.createdBy && String(task.createdBy) === userId) return true;
  if ((task.assigneeIds || []).some((a) => String(a._id || a) === userId)) return true;
  return Boolean(project?.supervisorId && String(project.supervisorId) === userId);
};

export const requireTaskEditor = async (req, res, next) => {
  try {
    const task = req.task;
    const membership = req.membership;

    if (!task || !membership) {
      return next(new AppError('Task access context missing', 500));
    }

    if (membership.isObserver) {
      return next(new AppError('Super Admin is in read-only observation mode.', 403));
    }

    if ([ROLES.OWNER, ROLES.ADMIN].includes(membership.role)) return next();

    const userId = req.user._id.toString();
    const isCreator = task.createdBy && task.createdBy.toString() === userId;
    const isAssignee = (task.assigneeIds || []).some((a) => (a._id || a).toString() === userId);
    if (isCreator || isAssignee) return next();

    const project = await Project.findById(task.projectId).select('supervisorId');
    if (project?.supervisorId && project.supervisorId.toString() === userId) return next();

    return next(
      new AppError(
        'Only the task creator, its assignees, the project supervisor, or a workspace Owner/Admin can modify this task.',
        403
      )
    );
  } catch (error) {
    next(error);
  }
};
