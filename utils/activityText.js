// Plain words for each kind of activity (used in the CSV file; the app has the same words in labels.js)
export const ACTIVITY_WORDS = {
  project_created: 'made a project',
  project_updated: 'changed a project',
  project_archived: 'archived a project',
  project_member_added: 'added a person to a project',
  project_member_removed: 'took a person off a project',
  project_started: 'started a project',
  project_completed: 'completed a project',
  project_reopened: 'reopened a project (a task was added)',
  task_created: 'made a task',
  task_updated: 'changed a task',
  task_status_changed: 'moved a task',
  task_deleted: 'deleted a task',
  comment_added: 'wrote a comment',
  member_added: 'added a person',
  member_removed: 'removed a person',
  role_updated: 'changed a role',
  attachment_added: 'added a file',
  attachment_removed: 'removed a file',
  point_rules_updated: 'changed the point rules',
  workspace_settings_updated: 'changed a workspace setting',
};

export const describeDetails = (a) => {
  const m = a.metadata || {};
  const parts = [];
  if (m.taskTitle) parts.push(`task "${m.taskTitle}"`);
  if (m.oldStatus && m.newStatus) parts.push(`${m.oldStatus} to ${m.newStatus}`);
  else if (m.status) parts.push(`status ${m.status}`);
  if (m.projectName) parts.push(`project "${m.projectName}"`);
  if (m.targetName) parts.push(`person ${m.targetName}`);
  if (m.role) parts.push(`role ${m.role}`);
  if (m.newRole) parts.push(`new role ${m.newRole}`);
  if (m.changes) parts.push(`changes ${JSON.stringify(m.changes).slice(0, 200)}`);
  return parts.join('; ');
};
