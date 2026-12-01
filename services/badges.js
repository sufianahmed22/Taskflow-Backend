// Badges and streaks. Everything is worked out from the tasks themselves (approved, sent back, late),
// so it also works when a workspace gives 0 points.
import { Task } from '../models/Task.js';
import { UserBadge } from '../models/UserBadge.js';
import { User } from '../models/User.js';
import { Notification } from '../models/Notification.js';
import { NOTIFICATION_TYPES } from '../utils/constants.js';
import { resolveTimeZone } from '../utils/timeUtils.js';
import { dayNum, localYmd } from '../utils/recurrence.js';

export const BADGES = [
  { code: 'first_approved', name: 'First approved task', how: 'Get your first task approved.' },
  { code: 'ten_approved', name: '10 approved tasks', how: 'Get 10 tasks approved.' },
  { code: 'five_in_row', name: '5 approved in a row', how: 'Get 5 tasks approved with no task sent back and no late 24-hour task in between.' },
  { code: 'streak_7', name: '7-day streak', how: 'Have a task approved on 7 days in a row.' },
  { code: 'no_late_month', name: 'No late tasks for a month', how: 'Go 30 days without a late 24-hour task, with at least 3 tasks approved in that time.' },
];
export const BADGE_CODES = BADGES.map((b) => b.code);

const MAX_TASKS_SCANNED = 500;

// Numbers behind the badges. `now` and `timeZone` are passed in so tests can fix them.
export const computeProgress = async ({ userId, workspaceId, timeZone, now = new Date() }) => {
  const tz = resolveTimeZone(timeZone);
  const tasks = await Task.find({ workspaceId, assigneeIds: userId, $or: [{ reviewStatus: 'passed' }, { penalizedAt: { $ne: null } }, { 'rejectionHistory.0': { $exists: true } }] })
    .select('status reviewStatus completedAt updatedAt penalizedAt rejectionHistory')
    .sort({ updatedAt: -1 })
    .limit(MAX_TASKS_SCANNED)
    .lean();

  const events = []; // { at: ms, good: bool }
  const approvedDays = new Set();
  let approved = 0;
  let approvedLast30 = 0;
  let lateLast30 = 0;
  const since30 = now.getTime() - 30 * 86400000;
  for (const t of tasks) {
    if (t.reviewStatus === 'passed' && t.status === 'done') {
      const at = new Date(t.completedAt || t.updatedAt);
      approved += 1;
      events.push({ at: at.getTime(), good: true });
      approvedDays.add(dayNum(localYmd(at, tz)));
      if (at.getTime() >= since30) approvedLast30 += 1;
    }
    for (const r of t.rejectionHistory || []) events.push({ at: new Date(r.date).getTime(), good: false });
    if (t.penalizedAt) {
      events.push({ at: new Date(t.penalizedAt).getTime(), good: false });
      if (new Date(t.penalizedAt).getTime() >= since30) lateLast30 += 1;
    }
  }
  events.sort((a, b) => a.at - b.at);
  let run = 0;
  for (const e of events) run = e.good ? run + 1 : 0;

  // Day streak: consecutive local days with an approval, counted back from today (or yesterday)
  const today = dayNum(localYmd(now, tz));
  let n = approvedDays.has(today) ? today : today - 1;
  let streakDays = 0;
  while (approvedDays.has(n)) {
    streakDays += 1;
    n -= 1;
  }
  return { approved, run, streakDays, approvedLast30, lateLast30 };
};

const earnedCodes = (p) => {
  const out = [];
  if (p.approved >= 1) out.push('first_approved');
  if (p.approved >= 10) out.push('ten_approved');
  if (p.run >= 5) out.push('five_in_row');
  if (p.streakDays >= 7) out.push('streak_7');
  if (p.lateLast30 === 0 && p.approvedLast30 >= 3) out.push('no_late_month');
  return out;
};

// Called after an approval. Gives every badge that is now deserved (once) and tells the person.
export const awardBadges = async ({ userId, workspaceId, now = new Date() }) => {
  const user = await User.findById(userId).select('timeZone');
  if (!user) return [];
  const progress = await computeProgress({ userId, workspaceId, timeZone: user.timeZone, now });
  const newly = [];
  for (const code of earnedCodes(progress)) {
    try {
      await UserBadge.create({ userId, workspaceId, code, earnedAt: now });
      newly.push(code);
    } catch (err) {
      if (err.code !== 11000) throw err;
    }
  }
  for (const code of newly) {
    const badge = BADGES.find((b) => b.code === code);
    await Notification.create({
      recipientId: userId,
      workspaceId,
      type: NOTIFICATION_TYPES.TASK_STATUS_CHANGED,
      kind: 'points',
      title: `New badge: ${badge.name}`,
      message: `You earned the badge "${badge.name}". ${badge.how}`,
    });
  }
  return newly;
};
