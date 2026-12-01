// Who has how much open work. Plain finds, counted in JavaScript.
import { Task } from '../models/Task.js';
import { Project } from '../models/Project.js';
import { Membership } from '../models/Membership.js';
import { User } from '../models/User.js';
import { reportScope } from './reports.js';
import { weekBounds } from '../utils/timeUtils.js';

export const DEFAULT_WORKLOAD_LIMIT = 10;
export const statusFor = (open, limit) => {
  if (open > limit) return { status: 'over', text: `Over the limit: ${open} open tasks, the limit is ${limit}.` };
  if (open >= Math.ceil(limit * 0.8)) return { status: 'near', text: `Close to the limit: ${open} of ${limit} open tasks.` };
  return { status: 'ok', text: `${open} of ${limit} open tasks.` };
};

export const buildWorkload = async ({ workspace, user, membership, timeZone, now = new Date() }) => {
  const limit = workspace.workloadLimit || DEFAULT_WORKLOAD_LIMIT;
  const scope = await reportScope({ user, membership, workspaceId: workspace._id });
  const filter = { workspaceId: workspace._id, status: { $ne: 'done' } };
  if (scope.kind === 'projects') filter.projectId = { $in: scope.projectIds };
  if (scope.kind === 'me') filter.assigneeIds = scope.userId;
  const tasks = await Task.find(filter).select('assigneeIds dueDate archivedAt').lean();
  const { start, end } = weekBounds(now, timeZone);

  const counts = new Map();
  for (const t of tasks) {
    if (t.archivedAt) continue;
    for (const a of t.assigneeIds || []) {
      const k = String(a);
      const c = counts.get(k) || { open: 0, overdue: 0, dueThisWeek: 0 };
      c.open += 1;
      if (t.dueDate && new Date(t.dueDate) < now) c.overdue += 1;
      if (t.dueDate && new Date(t.dueDate) >= start && new Date(t.dueDate) < end) c.dueThisWeek += 1;
      counts.set(k, c);
    }
  }
  const members = await Membership.find({ workspaceId: workspace._id }).select('userId').lean();
  const people = await User.find({ _id: { $in: members.map((m) => m.userId) }, isSuperAdmin: { $ne: true } }).select('name').lean();
  const rows = people
    .filter((p) => scope.kind !== 'me' || String(p._id) === String(scope.userId))
    .filter((p) => scope.kind !== 'projects' || counts.has(String(p._id)))
    .map((p) => {
      const c = counts.get(String(p._id)) || { open: 0, overdue: 0, dueThisWeek: 0 };
      const s = statusFor(c.open, limit);
      return { userId: String(p._id), name: p.name, ...c, status: s.status, statusText: s.text };
    })
    .sort((a, b) => b.open - a.open || a.name.localeCompare(b.name));
  return { limit, scope: scope.kind, people: rows, overCount: rows.filter((r) => r.status === 'over').length };
};
