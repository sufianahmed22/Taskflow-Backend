import { Task } from '../models/Task.js';
import { User } from '../models/User.js';
import { Membership } from '../models/Membership.js';
import { Activity } from '../models/Activity.js';
import { Notification } from '../models/Notification.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { AppError } from '../utils/appError.js';
import { ACTIVITY_ACTIONS, NOTIFICATION_TYPES, TASK_STATUS } from '../utils/constants.js';
import { deleteTasksCascade } from '../utils/cascade.js';
import { emitToWorkspace } from '../socket.js';
import { applyStatusChange } from './taskController.js';
import { canEditTask } from '../middleware/taskMiddleware.js';
import { notifyUnblocked } from '../services/dependencies.js';

const sid = (v) => String(v?._id || v);

// One task, one action. Throws AppError with a plain message when it is not allowed.
const applyOne = async ({ req, task, project, action, value, assignee }) => {
  const actor = req.user;
  const log = (act, metadata = {}) =>
    Activity.create({ workspaceId: task.workspaceId, projectId: task.projectId, taskId: task._id, actorId: actor._id, action: act, metadata: { taskTitle: task.title, bulk: true, ...metadata } });

  if (action === 'move') {
    const old = task.status;
    if (old === value) return 'Already there';
    task.position = (await Task.countDocuments({ projectId: task.projectId, status: value })) + 1000;
    await applyStatusChange(req, task, value);
    await task.save();
    await log(ACTIVITY_ACTIONS.TASK_STATUS_CHANGED, { oldStatus: old, newStatus: value });
    if (value === TASK_STATUS.DONE) await notifyUnblocked(task, actor).catch(() => {});
    if (value === TASK_STATUS.IN_REVIEW && project.supervisorId && sid(project.supervisorId) !== sid(actor._id)) {
      await Notification.create({ recipientId: project.supervisorId, senderId: actor._id, workspaceId: task.workspaceId, type: NOTIFICATION_TYPES.TASK_STATUS_CHANGED, kind: 'review_requested', taskId: task._id, title: 'Task waiting for review', message: `${actor.name} sent "${task.title}" for review.`, resourceType: 'task', resourceId: task._id });
    }
    return 'Moved';
  }
  if (action === 'assign') {
    if ((task.assigneeIds || []).some((a) => sid(a) === value)) return 'Already assigned';
    task.assigneeIds = [...(task.assigneeIds || []), value];
    await task.save();
    await log(ACTIVITY_ACTIONS.TASK_UPDATED, { assigned: assignee.name });
    if (value !== sid(actor._id)) {
      await Notification.create({ recipientId: value, senderId: actor._id, workspaceId: task.workspaceId, type: NOTIFICATION_TYPES.TASK_ASSIGNED, kind: 'assigned', taskId: task._id, title: 'Assigned to Task', message: `${actor.name} assigned you to "${task.title}".`, resourceType: 'task', resourceId: task._id });
    }
    return 'Assigned';
  }
  if (action === 'unassign') {
    if (!(task.assigneeIds || []).some((a) => sid(a) === value)) return 'Was not assigned';
    task.assigneeIds = task.assigneeIds.filter((a) => sid(a) !== value);
    await task.save();
    await log(ACTIVITY_ACTIONS.TASK_UPDATED, { unassigned: assignee?.name });
    return 'Unassigned';
  }
  if (action === 'priority') {
    if (task.priority === value) return 'Already that priority';
    const old = task.priority;
    task.priority = value;
    await task.save();
    await log(ACTIVITY_ACTIONS.TASK_UPDATED, { oldPriority: old, newPriority: value });
    return 'Priority changed';
  }
  if (action === 'archive') {
    if (task.status !== TASK_STATUS.DONE) throw new AppError('Only finished tasks can be archived.', 409);
    if (task.archivedAt) return 'Already archived';
    task.archivedAt = new Date();
    await task.save();
    await log(ACTIVITY_ACTIONS.TASK_UPDATED, { archived: true });
    return 'Archived';
  }
  if (action === 'unarchive') {
    if (!task.archivedAt) return 'Was not archived';
    task.archivedAt = null;
    await task.save();
    await log(ACTIVITY_ACTIONS.TASK_UPDATED, { archived: false });
    return 'Brought back';
  }
  if (action === 'delete') {
    const recipients = (task.assigneeIds || []).map(sid).filter((id) => id !== sid(actor._id));
    const info = { title: task.title, workspaceId: task.workspaceId, projectId: task.projectId };
    await deleteTasksCascade([task._id]);
    await Activity.create({ workspaceId: info.workspaceId, projectId: info.projectId, actorId: actor._id, action: ACTIVITY_ACTIONS.TASK_DELETED, metadata: { taskTitle: info.title, bulk: true } });
    for (const rid of recipients) {
      await Notification.create({ recipientId: rid, senderId: actor._id, workspaceId: info.workspaceId, type: NOTIFICATION_TYPES.TASK_STATUS_CHANGED, kind: 'other', title: 'A task was deleted', message: `${actor.name} deleted "${info.title}".` });
    }
    return 'Deleted';
  }
  throw new AppError('Unknown action', 400);
};

export const bulkChangeTasks = async (req, res, next) => {
  try {
    if (req.user.isSuperAdmin) throw new AppError('Super Admin is in read-only observation mode and cannot change tasks.', 403);
    const project = req.project;
    if (project.isArchived || project.status === 'archived') throw new AppError('This project is archived. Bring it back before changing its tasks.', 409);
    const { action, value } = req.body;
    const ids = [...new Set(req.body.taskIds)];

    let assignee = null;
    if (action === 'assign' || action === 'unassign') {
      assignee = await User.findById(value).select('name isSuperAdmin');
      if (action === 'assign') {
        const member = assignee && !assignee.isSuperAdmin && (await Membership.exists({ workspaceId: project.workspaceId, userId: value }));
        if (!member) throw new AppError('That person is not in this workspace.', 400);
      }
    }

    const tasks = await Task.find({ _id: { $in: ids }, projectId: project._id });
    const byId = new Map(tasks.map((t) => [sid(t), t]));
    const results = [];
    for (const id of ids) {
      const task = byId.get(id);
      if (!task) { results.push({ taskId: id, ok: false, message: 'Task not found in this project' }); continue; }
      try {
        if (!canEditTask({ user: req.user, membership: req.membership, task, project })) {
          throw new AppError('You cannot change this task. Only its creator, assignees, the supervisor, or an Owner/Admin can.', 403);
        }
        const message = await applyOne({ req, task, project, action, value, assignee });
        results.push({ taskId: id, title: task.title, ok: true, message });
      } catch (err) {
        if (!(err instanceof AppError)) console.error('[bulk]', err.message);
        results.push({ taskId: id, title: task.title, ok: false, message: err instanceof AppError ? err.message : 'Something went wrong with this task.' });
      }
    }
    const okCount = results.filter((r) => r.ok).length;
    emitToWorkspace(String(project.workspaceId), 'task:bulk_updated', { projectId: String(project._id), taskIds: ids });
    return sendSuccess(res, 200, okCount === results.length ? 'All tasks changed' : `${okCount} of ${results.length} tasks changed`, {
      results,
      summary: { ok: okCount, failed: results.length - okCount },
    });
  } catch (e) { next(e); }
};
