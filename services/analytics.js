import { User } from '../models/User.js';
import { Activity } from '../models/Activity.js';
import { ACTIVITY_ACTIONS } from '../utils/constants.js';
import { parseYmd, toYmd, dayNum, fromDayNum } from '../utils/recurrence.js';

const DAY = 86400000;
export const MAX_RANGE_DAYS = 366;
// "Active" means someone made a task, wrote a comment or moved a task.
export const ACTIVE_ACTIONS = [ACTIVITY_ACTIONS.TASK_CREATED, ACTIVITY_ACTIONS.COMMENT_ADDED, ACTIVITY_ACTIONS.TASK_STATUS_CHANGED];
export const ACTIVE_DEFINITION = 'A workspace or person counts as active when a task is made, a comment is written or a task is moved. All dates use UTC. Weeks start on Monday.';

const ymdOf = (d) => toYmd({ y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() });
export const mondayYmd = (date) => {
  const n = Math.floor(date.getTime() / DAY);
  const dow = (n + 3) % 7; // 0 = Monday (1970-01-01 was a Thursday)
  return toYmd(fromDayNum(n - dow));
};
const addDaysYmd = (ymd, k) => toYmd(fromDayNum(dayNum(parseYmd(ymd)) + k));

export const parseRange = (fromStr, toStr, now = new Date()) => {
  const f = fromStr ? parseYmd(fromStr) : null;
  const t = toStr ? parseYmd(toStr) : null;
  if ((fromStr && !f) || (toStr && !t)) return { error: 'Please use dates like 2026-03-31.' };
  const toDay = t ? dayNum(t) : dayNum(parseYmd(ymdOf(now)));
  const fromDay = f ? dayNum(f) : toDay - 29;
  if (fromDay > toDay) return { error: 'The "from" date must not be after the "to" date.' };
  if (toDay - fromDay + 1 > MAX_RANGE_DAYS) return { error: 'Please pick a range of one year or less.' };
  return { fromDay, toDay };
};

// Pure maths on plain arrays so it can be tested with fixed dates.
export const computeAnalytics = ({ users, events, fromDay, toDay, now }) => {
  const fromYmd = toYmd(fromDay_(fromDay));
  const toYmdStr = toYmd(fromDay_(toDay));
  const days = [];
  for (let n = fromDay; n <= toDay; n++) days.push(toYmd(fromDay_(n)));
  const perDay = Object.fromEntries(days.map((d) => [d, 0]));
  const perWeek = {};
  for (const u of users) {
    const d = ymdOf(u.createdAt);
    if (d in perDay) {
      perDay[d] += 1;
      const w = mondayYmd(u.createdAt);
      perWeek[w] = (perWeek[w] || 0) + 1;
    }
  }
  const signupsPerDay = days.map((date) => ({ date, count: perDay[date] }));
  const signupsPerWeek = Object.keys(perWeek).sort().map((weekStart) => ({ weekStart, count: perWeek[weekStart] }));

  const nowMs = now.getTime();
  const countActive = (d) => {
    const set = new Set();
    for (const e of events) if (e.workspaceId && nowMs - e.createdAt.getTime() <= d * DAY && e.createdAt.getTime() <= nowMs) set.add(String(e.workspaceId));
    return set.size;
  };
  const activeWorkspaces = { last7Days: countActive(7), last30Days: countActive(30) };

  // Retention: of the people who signed up in week W, how many were active in week W+1 / W+4.
  const activeByUserWeek = new Map();
  for (const e of events) {
    if (!e.actorId) continue;
    const k = String(e.actorId);
    if (!activeByUserWeek.has(k)) activeByUserWeek.set(k, new Set());
    activeByUserWeek.get(k).add(mondayYmd(e.createdAt));
  }
  const cohorts = {};
  for (const u of users) {
    const w = mondayYmd(u.createdAt);
    if (w < mondayYmd(new Date(fromDay * DAY)) || w > toYmdStr) continue;
    (cohorts[w] ||= []).push(String(u._id));
  }
  const thisWeek = mondayYmd(now);
  const retention = Object.keys(cohorts).sort().map((weekStart) => {
    const ids = cohorts[weekStart];
    const calc = (k) => {
      const target = addDaysYmd(weekStart, 7 * k);
      if (target > thisWeek) return { percent: null, people: null }; // that week has not started yet
      const people = ids.filter((id) => activeByUserWeek.get(id)?.has(target)).length;
      return { percent: ids.length ? Math.round((people / ids.length) * 100) : null, people };
    };
    return { weekStart, signedUp: ids.length, week1: calc(1), week4: calc(4) };
  });
  return { range: { from: fromYmd, to: toYmdStr }, definition: ACTIVE_DEFINITION, signupsPerDay, signupsPerWeek, activeWorkspaces, retention };
};
const fromDay_ = (n) => fromDayNum(n);

export const buildAnalytics = async (fromDay, toDay, now = new Date()) => {
  const start = new Date(fromDay * DAY);
  const end = new Date((toDay + 1) * DAY);
  const users = await User.find({ createdAt: { $gte: new Date(start.getTime() - 7 * DAY), $lt: end } }).select('createdAt');
  const earliest = new Date(start.getTime() - 7 * DAY);
  const since = new Date(Math.min(earliest.getTime(), now.getTime() - 30 * DAY));
  const events = await Activity.find({ action: { $in: ACTIVE_ACTIONS }, createdAt: { $gte: since } }).select('workspaceId actorId createdAt').limit(200000);
  return computeAnalytics({ users, events, fromDay, toDay, now });
};
