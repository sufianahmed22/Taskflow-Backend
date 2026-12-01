import { Task } from '../models/Task.js';
import { Project } from '../models/Project.js';
import { Membership } from '../models/Membership.js';
import { Activity } from '../models/Activity.js';
import { Notification } from '../models/Notification.js';
import { Comment } from '../models/Comment.js';
import { ProblemFlag } from '../models/ProblemFlag.js';
import { Invitation } from '../models/Invitation.js';
import { ProjectDiscussion } from '../models/ProjectDiscussion.js';
import { PointsEntry } from '../models/PointsEntry.js';
import { UserBadge } from '../models/UserBadge.js';
import { SavedView } from '../models/SavedView.js';
import { detachAttachments } from '../jobs/storageCleanupJob.js';

// Notifications about tasks/projects are linked either through `taskId` or through resourceType/resourceId
const notificationsFor = (taskIds = [], projectIds = []) => {
  const or = [];
  if (taskIds.length) {
    or.push({ taskId: { $in: taskIds } }, { resourceType: 'task', resourceId: { $in: taskIds } });
  }
  if (projectIds.length) {
    or.push({ resourceType: 'project', resourceId: { $in: projectIds } });
  }
  return or.length ? { $or: or } : null;
};

// Children are removed before parents, so a failure half-way never leaves records pointing at
// something that no longer exists in the other direction. (Standalone MongoDB has no transactions;
// every step is idempotent, so the call can simply be repeated.)
export const deleteTasksCascade = async (taskIds) => {
  const ids = [].concat(taskIds).filter(Boolean);
  if (!ids.length) return;
  const notif = notificationsFor(ids);
  await detachAttachments({ taskId: { $in: ids } }); // files are removed from storage (retried if storage is down)
  await Comment.deleteMany({ taskId: { $in: ids } });
  await ProblemFlag.deleteMany({ taskId: { $in: ids } });
  if (notif) await Notification.deleteMany(notif);
  await Activity.deleteMany({ taskId: { $in: ids } });
  await Task.deleteMany({ _id: { $in: ids } });
  // nobody keeps waiting for a task that no longer exists
  for (const id of ids) await Task.updateMany({ blockedBy: id }, { $pull: { blockedBy: id } });
};

export const deleteProjectCascade = async (projectId) => {
  const tasks = await Task.find({ projectId }).select('_id');
  await deleteTasksCascade(tasks.map((t) => t._id));
  const notif = notificationsFor([], [projectId]);
  await ProblemFlag.deleteMany({ projectId });
  await ProjectDiscussion.deleteMany({ projectId });
  if (notif) await Notification.deleteMany(notif);
  await Activity.deleteMany({ projectId });
  await Project.deleteOne({ _id: projectId });
};

export const deleteWorkspaceCascade = async (workspaceId) => {
  const w = { workspaceId };
  await detachAttachments(w);
  await Comment.deleteMany(w);
  await ProblemFlag.deleteMany(w);
  await ProjectDiscussion.deleteMany(w);
  await Invitation.deleteMany(w);
  await Notification.deleteMany(w);
  await Activity.deleteMany(w);
  await Task.deleteMany(w);
  await Project.deleteMany(w);
  await PointsEntry.deleteMany(w);
  await UserBadge.deleteMany(w);
  await SavedView.deleteMany(w);
  await Membership.deleteMany(w);
};
