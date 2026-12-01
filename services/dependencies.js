import { Task } from '../models/Task.js';
import { Notification } from '../models/Notification.js';
import { AppError } from '../utils/appError.js';
import { NOTIFICATION_TYPES, TASK_STATUS } from '../utils/constants.js';
import { emitToUser } from '../socket.js';

export const MAX_BLOCKERS = 10;
// A task that waits for others cannot reach any of these until its blockers are done.
export const LOCKED_STATUSES = [TASK_STATUS.IN_PROGRESS, TASK_STATUS.IN_REVIEW, TASK_STATUS.DONE];

const sid = (v) => String(v?._id || v);

// Pure: would adding `blockerIds` to `taskId` close a loop? graph = Map(taskId -> [blockerId])
export const wouldCreateCycle = (graph, taskId, blockerIds) => {
  const target = sid(taskId);
  const seen = new Set();
  const stack = blockerIds.map(sid);
  while (stack.length) {
    const cur = stack.pop();
    if (cur === target) return true;
    if (seen.has(cur)) continue;
    seen.add(cur);
    for (const next of graph.get(cur) || []) stack.push(sid(next));
  }
  return false;
};

// Checks a new list of blockers; returns the clean list of ids.
export const validateBlockers = async ({ projectId, taskId = null, blockerIds }) => {
  const ids = [...new Set((blockerIds || []).map(sid))];
  if (ids.length > MAX_BLOCKERS) throw new AppError(`A task can wait for at most ${MAX_BLOCKERS} other tasks.`, 400);
  if (taskId && ids.includes(sid(taskId))) throw new AppError('A task cannot wait for itself.', 400);
  if (!ids.length) return [];
  const found = await Task.find({ _id: { $in: ids }, projectId }).select('_id');
  if (found.length !== ids.length) throw new AppError('A task can only wait for tasks in the same project.', 400);
  if (taskId) {
    const all = await Task.find({ projectId }).select('_id blockedBy');
    const graph = new Map(all.map((t) => [sid(t._id), (t.blockedBy || []).map(sid)]));
    if (wouldCreateCycle(graph, taskId, ids)) throw new AppError('Those tasks would wait for each other in a circle. Remove one of them.', 400);
  }
  return ids;
};

export const openBlockersOf = async (task) => {
  const ids = (task.blockedBy || []).map(sid);
  if (!ids.length) return [];
  return Task.find({ _id: { $in: ids }, status: { $ne: TASK_STATUS.DONE } }).select('title status');
};

// Throws a plain 409 when the task may not move into `newStatus` yet.
export const assertNotBlocked = async (task, newStatus) => {
  if (!LOCKED_STATUSES.includes(newStatus)) return;
  const open = await openBlockersOf(task);
  if (open.length) {
    const names = open.slice(0, 3).map((t) => `"${t.title}"`).join(', ');
    throw new AppError(`This task is waiting for ${names}${open.length > 3 ? ` and ${open.length - 3} more` : ''}. Finish ${open.length === 1 ? 'it' : 'them'} first.`, 409);
  }
};

// After a task becomes done: tell the people waiting on it.
export const notifyUnblocked = async (finished, actor) => {
  const waiting = await Task.find({ blockedBy: finished._id, status: { $ne: TASK_STATUS.DONE } }).select('title assigneeIds blockedBy workspaceId');
  for (const t of waiting) {
    const open = await openBlockersOf(t);
    const ready = open.length === 0;
    for (const rid of (t.assigneeIds || []).map(sid)) {
      if (actor && rid === sid(actor._id)) continue;
      await Notification.create({
        recipientId: rid, workspaceId: t.workspaceId, type: NOTIFICATION_TYPES.TASK_STATUS_CHANGED, kind: 'unblocked',
        title: ready ? 'You can start a task' : 'A task you wait for is done',
        message: ready ? `"${finished.title}" is done. "${t.title}" is ready to start.` : `"${finished.title}" is done. "${t.title}" still waits for ${open.length} more.`,
        resourceType: 'task', resourceId: t._id, taskId: t._id,
      });
      emitToUser(rid, 'notification:new', { title: 'A task you wait for is done' });
    }
  }
};
