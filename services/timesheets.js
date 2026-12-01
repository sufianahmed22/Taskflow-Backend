// Hours per person and week, taken from the time logs of tasks. Weeks start on Monday in the PERSON'S time zone.
import { Task } from '../models/Task.js';
import { TimesheetApproval } from '../models/TimesheetApproval.js';
import { resolveTimeZone, zonedTimeToInstant } from '../utils/timeUtils.js';
import { dayNum, fromDayNum, localYmd, parseYmd, toYmd } from '../utils/recurrence.js';
import { mondayOf } from './reports.js';

export const weekRange = (anyDate, timeZone) => {
  const tz = resolveTimeZone(timeZone);
  const monday = mondayOf(anyDate);
  if (!monday) return null;
  const m = parseYmd(monday);
  return {
    tz,
    weekStart: monday,
    weekEnd: toYmd(fromDayNum(dayNum(m) + 6)),
    start: zonedTimeToInstant(m.y, m.m, m.d, 0, 0, tz),
    end: zonedTimeToInstant(m.y, m.m, m.d + 7, 0, 0, tz), // exclusive
  };
};

export const currentWeekStart = (now, timeZone) => mondayOf(toYmd(localYmd(now, resolveTimeZone(timeZone))));

// Rows (one per day and task) and totals for one person and one week
export const buildTimesheet = async ({ workspaceId, userId, range }) => {
  const tasks = await Task.find({ workspaceId, 'timeLogs.userId': userId }).select('title projectId timeLogs').populate('projectId', 'name').lean();
  const rows = new Map();
  let totalSeconds = 0;
  for (const t of tasks) {
    for (const l of t.timeLogs || []) {
      if (String(l.userId) !== String(userId)) continue;
      const ended = new Date(l.endedAt);
      if (ended < range.start || ended >= range.end) continue;
      const date = toYmd(localYmd(ended, range.tz));
      const key = `${date}|${t._id}`;
      const row = rows.get(key) || { date, taskId: String(t._id), title: t.title, project: t.projectId?.name || '', seconds: 0 };
      row.seconds += l.durationSeconds || 0;
      rows.set(key, row);
      totalSeconds += l.durationSeconds || 0;
    }
  }
  const list = [...rows.values()].sort((a, b) => (a.date === b.date ? a.title.localeCompare(b.title) : a.date < b.date ? -1 : 1)).map((r) => ({ ...r, hours: Math.round((r.seconds / 3600) * 100) / 100 }));
  return { rows: list, totalSeconds, totalHours: Math.round((totalSeconds / 3600) * 100) / 100 };
};

// Is this person's current week already approved? (Then no more time can be added to it.)
export const isWeekLocked = async ({ workspaceId, userId, timeZone, at = new Date() }) => {
  const weekStart = currentWeekStart(at, timeZone);
  return Boolean(await TimesheetApproval.exists({ workspaceId, userId, weekStart, status: 'approved' }));
};
