import { Project } from '../models/Project.js';
import { Membership } from '../models/Membership.js';
import { Activity } from '../models/Activity.js';
import { Notification } from '../models/Notification.js';
import { ROLES, PROJECT_STATUS, ACTIVITY_ACTIONS, NOTIFICATION_TYPES } from '../utils/constants.js';
import { emitToWorkspace } from '../socket.js';

// Status words: planning = "Not started", active = "In progress", completed = "Completed".

// Tell the people who lead the project: its supervisor and the workspace Owner and Admins (not the person who acted)
export const notifyLeads = async (project, actorId, title, message) => {
  const leads = await Membership.find({ workspaceId: project.workspaceId, role: { $in: [ROLES.OWNER, ROLES.ADMIN] } }).select('userId').lean();
  const ids = new Set(leads.map((m) => String(m.userId)));
  if (project.supervisorId) ids.add(String(project.supervisorId));
  ids.delete(String(actorId));
  await Promise.all([...ids].map((recipientId) =>
    Notification.create({
      recipientId,
      senderId: actorId,
      workspaceId: project.workspaceId,
      type: NOTIFICATION_TYPES.PROJECT_PROGRESS,
      kind: 'other',
      title,
      message,
      resourceType: 'project',
      resourceId: project._id,
    }).catch(() => {})
  ));
};

export const broadcastProject = (project, fields) =>
  emitToWorkspace(String(project.workspaceId), 'project:updated', { projectId: String(project._id), ...fields });

// A task was added (or a finished task was moved back) in a COMPLETED project: the project is in progress again.
// One atomic update, so two tasks at once reopen it only once. Safe to call every time; does nothing otherwise.
export const reopenProjectIfCompleted = async (projectId, actorId, reason = 'a task was added') => {
  const project = await Project.findOneAndUpdate(
    { _id: projectId, status: PROJECT_STATUS.COMPLETED, isArchived: { $ne: true } },
    { $set: { status: PROJECT_STATUS.ACTIVE, completedAt: null, completedBy: null } },
    { new: true }
  );
  if (!project) return false;
  await Activity.create({
    workspaceId: project.workspaceId,
    projectId: project._id,
    actorId,
    action: ACTIVITY_ACTIONS.PROJECT_REOPENED,
    metadata: { projectName: project.name, reason },
  }).catch(() => {});
  await notifyLeads(project, actorId, 'Project is in progress again', `"${project.name}" is in progress again because ${reason}.`);
  broadcastProject(project, { status: project.status, completedAt: null, completedBy: null });
  return true;
};
