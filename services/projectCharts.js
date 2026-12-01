// Burndown (work left each day) and velocity (tasks finished each week) for one project.
// Worked out from creation and finish dates. A task that was reopened counts as open again today, so older
// days are approximate for reopened tasks (the page says so).
import { Task } from '../models/Task.js';
import { zonedTimeToInstant } from '../utils/timeUtils.js';
import { dayNum, fromDayNum, localYmd, parseYmd, toYmd } from '../utils/recurrence.js';
import { mondayOf } from './reports.js';

export const doneAtOf = (t) => (t.status === 'done' ? new Date(t.completedAt || t.updatedAt) : null);

// Pure: tasks = [{createdAt, status, completedAt, updatedAt}]
export const burndownFrom = ({ tasks, fromDay, toDay, tz }) => {
  const days = [];
  for (let n = fromDay; n <= toDay; n += 1) {
    const p = fromDayNum(n);
    const endOfDay = zonedTimeToInstant(p.y, p.m, p.d + 1, 0, 0, tz);
    const total = tasks.filter((t) => new Date(t.createdAt) < endOfDay).length;
    const done = tasks.filter((t) => { const d = doneAtOf(t); return d && d < endOfDay && new Date(t.createdAt) < endOfDay; }).length;
    days.push({ date: toYmd(p), total, done, remaining: total - done });
  }
  const first = days.length ? days[0].remaining : 0;
  const last = days.length - 1;
  return days.map((d, i) => ({ ...d, ideal: last <= 0 ? 0 : Math.round(first * (1 - i / last) * 10) / 10 }));
};

export const velocityFrom = ({ tasks, weeks, tz, now }) => {
  const thisMonday = mondayOf(toYmd(localYmd(now, tz)));
  const mondays = [];
  for (let i = weeks - 1; i >= 0; i -= 1) mondays.push(toYmd(fromDayNum(dayNum(parseYmd(thisMonday)) - 7 * i)));
  const counts = new Map(mondays.map((m) => [m, 0]));
  for (const t of tasks) {
    const d = doneAtOf(t);
    if (!d) continue;
    const m = mondayOf(toYmd(localYmd(d, tz)));
    if (counts.has(m)) counts.set(m, counts.get(m) + 1);
  }
  const list = mondays.map((weekStart) => ({ weekStart, completed: counts.get(weekStart) }));
  const average = list.length ? Math.round((list.reduce((s, w) => s + w.completed, 0) / list.length) * 10) / 10 : 0;
  return { weeks: list, average };
};

export const loadProjectTasks = (projectId) => Task.find({ projectId }).select('createdAt status completedAt updatedAt').limit(20000).lean();
