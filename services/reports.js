// Numbers for the Reports page. Everything is worked out in JavaScript from plain finds so it behaves
// the same on real MongoDB and on emulators.
import { Task } from '../models/Task.js';
import { Project } from '../models/Project.js';
import { Membership } from '../models/Membership.js';
import { User } from '../models/User.js';
import { ProblemFlag } from '../models/ProblemFlag.js';
import { AppError } from '../utils/appError.js';
import { resolveTimeZone, zonedTimeToInstant } from '../utils/timeUtils.js';
import { dayNum, fromDayNum, localYmd, parseYmd, toYmd, weekdayOf } from '../utils/recurrence.js';

export const MAX_RANGE_DAYS = 366;
export const MAX_TASKS = 20000;

// Who sees what: Owner/Admin (and the read-only SuperAdmin) the whole workspace,
// a project supervisor their own projects, everyone else only their own tasks.
export const reportScope = async ({ user, membership, workspaceId }) => {
  if (user.isSuperAdmin || ['owner', 'admin'].includes(membership?.role)) return { kind: 'workspace' };
  const supervised = await Project.find({ workspaceId, supervisorId: user._id }).select('_id');
  if (supervised.length) return { kind: 'projects', projectIds: supervised.map((p) => p._id), userId: user._id };
  return { kind: 'me', userId: user._id };
};

export const parseRange = ({ from, to }, timeZone, now = new Date()) => {
  const tz = resolveTimeZone(timeZone);
  const today = localYmd(now, tz);
  const toYmdStr = to || toYmd(today);
  const toP = parseYmd(toYmdStr);
  const fromStr = from || toYmd(fromDayNum(dayNum(toP || today) - 29));
  const fromP = parseYmd(fromStr);
  if (!fromP || !toP) throw new AppError('Please use dates like 2026-03-31.', 400);
  const days = dayNum(toP) - dayNum(fromP) + 1;
  if (days < 1) throw new AppError('The "from" date must not be after the "to" date.', 400);
  if (days > MAX_RANGE_DAYS) throw new AppError('Please pick a period of at most one year.', 400);
  return {
    tz,
    from: fromStr,
    to: toYmdStr,
    days,
    start: zonedTimeToInstant(fromP.y, fromP.m, fromP.d, 0, 0, tz),
    end: zonedTimeToInstant(toP.y, toP.m, toP.d + 1, 0, 0, tz), // exclusive
  };
};

const round1 = (n) => Math.round(n * 10) / 10;

// Monday of the week that holds a calendar date "YYYY-MM-DD" (weeks start on Monday)
export const mondayOf = (ymd) => {
  const p = parseYmd(ymd);
  if (!p) return null;
  return toYmd(fromDayNum(dayNum(p) - ((weekdayOf(p) + 6) % 7)));
};

// Day rows -> week rows (each row is labelled with its Monday; only days inside the period count)
export const groupByWeek = (perDay) => {
  const weeks = new Map();
  for (const d of perDay) {
    const k = mondayOf(d.date);
    const w = weeks.get(k) || { date: k, created: 0, completed: 0 };
    w.created += d.created;
    w.completed += d.completed;
    weeks.set(k, w);
  }
  return [...weeks.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
};

export const buildReport = async ({ workspaceId, scope, range, projectId = null, group = 'day', now = new Date() }) => {
  const filter = { workspaceId };
  if (scope.kind === 'projects') filter.projectId = { $in: scope.projectIds };
  if (scope.kind === 'me') filter.assigneeIds = scope.userId;
  if (projectId) {
    if (scope.kind === 'projects' && !scope.projectIds.some((p) => String(p) === String(projectId))) {
      throw new AppError('You can only see reports for your own projects.', 403);
    }
    filter.projectId = projectId;
  }

  const tasks = await Task.find(filter)
    .select('title projectId status priority assigneeIds dueDate createdAt updatedAt completedAt reviewStatus timeLogs totalDurationSeconds')
    .limit(MAX_TASKS + 1)
    .lean();
  if (tasks.length > MAX_TASKS) throw new AppError('This report is too big. Please pick a smaller period or one project.', 400);

  const [projects, memberships] = await Promise.all([
    Project.find({ workspaceId }).select('name').lean(),
    Membership.find({ workspaceId }).select('userId').lean(),
  ]);
  const users = await User.find({ _id: { $in: memberships.map((m) => m.userId) }, isSuperAdmin: { $ne: true } }).select('name').lean();
  const nameOf = new Map(users.map((u) => [String(u._id), u.name]));
  const projectName = new Map(projects.map((p) => [String(p._id), p.name]));

  const inRange = (d) => d && d >= range.start && d < range.end;
  const doneAt = (t) => (t.status === 'done' ? new Date(t.completedAt || t.updatedAt) : null);
  const isOpen = (t) => t.status !== 'done';
  const overdue = (t) => isOpen(t) && t.dueDate && new Date(t.dueDate) < now;

  const secondsIn = (t, userId = null) =>
    (t.timeLogs || []).reduce((sum, l) => {
      if (userId && String(l.userId) !== String(userId)) return sum;
      return inRange(new Date(l.endedAt)) ? sum + (l.durationSeconds || 0) : sum;
    }, 0);

  const completed = tasks.filter((t) => inRange(doneAt(t)));
  const created = tasks.filter((t) => inRange(new Date(t.createdAt)));
  const open = tasks.filter(isOpen);
  const late = completed.filter((t) => t.dueDate && doneAt(t) > new Date(t.dueDate));
  const withDue = completed.filter((t) => t.dueDate);
  const avgMs = completed.length ? completed.reduce((s, t) => s + (doneAt(t) - new Date(t.createdAt)), 0) / completed.length : null;

  const summary = {
    created: created.length,
    completed: completed.length,
    open: open.length,
    overdue: open.filter(overdue).length,
    inReview: tasks.filter((t) => t.status === 'in-review').length,
    onTimeRate: withDue.length ? Math.round(((withDue.length - late.length) / withDue.length) * 100) : null,
    averageDaysToFinish: avgMs === null ? null : round1(avgMs / 86400000),
    hoursWorked: round1(tasks.reduce((s, t) => s + secondsIn(t), 0) / 3600),
  };

  const countBy = (list, key) => list.reduce((o, t) => ({ ...o, [t[key]]: (o[t[key]] || 0) + 1 }), {});
  const byStatus = countBy(tasks, 'status');
  const byPriority = countBy(open, 'priority');

  // Finished tasks per day (every day of the period appears, also with 0)
  const perDay = new Map();
  for (let n = dayNum(parseYmd(range.from)); n <= dayNum(parseYmd(range.to)); n += 1) perDay.set(toYmd(fromDayNum(n)), { date: toYmd(fromDayNum(n)), created: 0, completed: 0 });
  for (const t of created) { const k = toYmd(localYmd(new Date(t.createdAt), range.tz)); if (perDay.has(k)) perDay.get(k).created += 1; }
  for (const t of completed) { const k = toYmd(localYmd(doneAt(t), range.tz)); if (perDay.has(k)) perDay.get(k).completed += 1; }

  const perDayRows = [...perDay.values()];

  const byProject = [...new Set(tasks.map((t) => String(t.projectId)))].map((pid) => {
    const mine = tasks.filter((t) => String(t.projectId) === pid);
    return {
      projectId: pid,
      name: projectName.get(pid) || 'Project',
      open: mine.filter(isOpen).length,
      completed: mine.filter((t) => inRange(doneAt(t))).length,
      overdue: mine.filter(overdue).length,
    };
  }).sort((a, b) => a.name.localeCompare(b.name));

  // Late work per project: how many open tasks are past due and how long the oldest has been late
  const overdueByProject = byProject
    .filter((p) => p.overdue > 0)
    .map((p) => {
      const late = tasks.filter((t) => String(t.projectId) === p.projectId && overdue(t));
      const oldest = Math.max(...late.map((t) => Math.floor((now - new Date(t.dueDate)) / 86400000)));
      return { projectId: p.projectId, name: p.name, overdue: p.overdue, open: p.open, oldestDaysLate: Math.max(oldest, 0) };
    })
    .sort((a, b) => b.overdue - a.overdue || a.name.localeCompare(b.name));

  // People: only for workspace / supervisor views; a member sees just their own numbers
  const peopleIds = scope.kind === 'me' ? [String(scope.userId)] : [...new Set(tasks.flatMap((t) => (t.assigneeIds || []).map(String)))];
  const people = peopleIds.filter((id) => nameOf.has(id)).map((id) => {
    const mine = tasks.filter((t) => (t.assigneeIds || []).some((a) => String(a) === id));
    return {
      userId: id,
      name: nameOf.get(id),
      open: mine.filter(isOpen).length,
      completed: mine.filter((t) => inRange(doneAt(t))).length,
      overdue: mine.filter(overdue).length,
      hoursWorked: round1(mine.reduce((s, t) => s + secondsIn(t, id), 0) / 3600),
    };
  }).sort((a, b) => a.name.localeCompare(b.name));

  const flagFilter = { workspaceId, createdAt: { $gte: range.start, $lt: range.end } };
  if (scope.kind !== 'workspace') flagFilter.taskId = { $in: tasks.map((t) => t._id) };
  const flagList = await ProblemFlag.find(flagFilter).select('status').lean();
  const flags = { raised: flagList.length, stillOpen: flagList.filter((f) => f.status === 'open').length };

  return {
    scope: scope.kind,
    range: { from: range.from, to: range.to, timeZone: range.tz },
    summary,
    byStatus,
    byPriority,
    group,
    perDay: perDayRows,
    series: group === 'week' ? groupByWeek(perDayRows) : perDayRows,
    byProject,
    overdueByProject,
    people,
    flags,
    _tasks: { tasks, doneAt, nameOf, projectName, secondsIn, inRange, completed },
  };
};

// Rows for the CSV files
export const csvTables = (report, now = new Date()) => {
  const { tasks, doneAt, nameOf, projectName, secondsIn } = report._tasks;
  const day = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');
  return {
    tasks: {
      headers: ['Title', 'Project', 'Status', 'Priority', 'Assigned to', 'Due date', 'Created', 'Finished', 'Hours worked in period'],
      rows: tasks.map((t) => [
        t.title,
        projectName.get(String(t.projectId)) || '',
        t.status,
        t.priority,
        (t.assigneeIds || []).map((a) => nameOf.get(String(a))).filter(Boolean).join('; '),
        day(t.dueDate),
        day(t.createdAt),
        day(doneAt(t)),
        Math.round((secondsIn(t) / 3600) * 10) / 10,
      ]),
    },
    people: {
      headers: ['Person', 'Open tasks', 'Finished in period', 'Late', 'Hours worked'],
      rows: report.people.map((p) => [p.name, p.open, p.completed, p.overdue, p.hoursWorked]),
    },
    projects: {
      headers: ['Project', 'Open tasks', 'Finished in period', 'Late'],
      rows: report.byProject.map((p) => [p.name, p.open, p.completed, p.overdue]),
    },
  };
};
