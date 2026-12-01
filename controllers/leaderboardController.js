import { z } from 'zod';
import { PointsEntry } from '../models/PointsEntry.js';
import { Membership } from '../models/Membership.js';
import { User } from '../models/User.js';
import { UserBadge } from '../models/UserBadge.js';
import { AppError } from '../utils/appError.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { resolveTimeZone, zonedTimeToInstant } from '../utils/timeUtils.js';
import { dayNum, fromDayNum, localYmd } from '../utils/recurrence.js';
import { BADGES, computeProgress } from '../services/badges.js';

const periodQuery = z.object({ period: z.enum(['week', 'month', 'all']).default('week') });
const TOP = 20;
// Roles that see the full list and may hide themselves from it (the SuperAdmin sees it too)
const CAN_SEE_ALL = ['owner', 'admin'];

export const periodStart = (period, tz, now = new Date()) => {
  if (period === 'all') return null;
  const today = localYmd(now, tz);
  let d = today;
  if (period === 'week') {
    const dow = (new Date(Date.UTC(today.y, today.m - 1, today.d)).getUTCDay() + 6) % 7; // Monday = 0
    d = fromDayNum(dayNum(today) - dow);
  } else {
    d = { y: today.y, m: today.m, d: 1 };
  }
  return zonedTimeToInstant(d.y, d.m, d.d, 0, 0, tz);
};

export const getLeaderboard = async (req, res, next) => {
  try {
    const q = periodQuery.safeParse(req.query);
    if (!q.success) return next(new AppError('Choose week, month or all.', 400));
    const tz = resolveTimeZone(req.user.timeZone);
    const since = periodStart(q.data.period, tz);
    const workspaceId = req.workspace._id;

    const filter = { workspaceId };
    if (since) filter.createdAt = { $gte: since };
    const rows = await PointsEntry.find(filter).select('userId delta').lean();
    const sums = new Map();
    for (const r of rows) sums.set(String(r.userId), (sums.get(String(r.userId)) || 0) + r.delta);

    const members = await Membership.find({ workspaceId }).select('userId role').lean();
    const memberIds = members.map((m) => String(m.userId));
    const roleOf = new Map(members.map((m) => [String(m.userId), m.role]));
    const users = await User.find({ _id: { $in: memberIds }, isSuperAdmin: { $ne: true } }).select('name leaderboardOptOut').lean();
    const byId = new Map(users.map((u) => [String(u._id), u]));

    const ranked = [...sums.entries()]
      // Only an Owner or Admin can choose to hide, so an old "hide me" on a team member no longer hides them
      .filter(([id]) => byId.has(id) && !(byId.get(id).leaderboardOptOut && CAN_SEE_ALL.includes(roleOf.get(id))))
      .map(([id, points]) => ({ userId: id, name: byId.get(id).name, points }))
      .sort((a, b) => b.points - a.points || a.name.localeCompare(b.name));
    let lastPoints = null;
    let lastRank = 0;
    ranked.forEach((r, i) => {
      if (r.points !== lastPoints) { lastRank = i + 1; lastPoints = r.points; }
      r.rank = lastRank;
    });

    const myId = String(req.user._id);
    const myRole = req.membership?.role;
    // The full list is for the Owner, Admins and the SuperAdmin. Team members and supervisors see their own points.
    const canSeeAll = Boolean(req.user.isSuperAdmin || CAN_SEE_ALL.includes(myRole));
    const mine = ranked.find((r) => r.userId === myId);
    const progress = req.user.isSuperAdmin ? null : await computeProgress({ userId: req.user._id, workspaceId, timeZone: tz });
    return sendSuccess(res, 200, 'Leaderboard', {
      period: q.data.period,
      since,
      canSeeAll,
      entries: canSeeAll ? ranked.slice(0, TOP).map((r) => ({ ...r, isMe: r.userId === myId })) : [],
      me: req.user.isSuperAdmin ? null : {
        points: sums.get(myId) || 0,
        rank: canSeeAll && mine ? mine.rank : null,
        optedOut: CAN_SEE_ALL.includes(myRole) && Boolean(req.user.leaderboardOptOut),
        canHide: CAN_SEE_ALL.includes(myRole),
        streakDays: progress.streakDays,
      },
    });
  } catch (error) {
    next(error);
  }
};

export const getBadges = async (req, res, next) => {
  try {
    const workspaceId = req.workspace._id;
    const privileged = req.user.isSuperAdmin || ['owner', 'admin'].includes(req.membership?.role);
    let targetId = req.user._id;
    if (req.query.userId && String(req.query.userId) !== String(req.user._id)) {
      if (!/^[a-fA-F0-9]{24}$/.test(String(req.query.userId))) return next(new AppError('Please check the person you picked.', 400));
      if (!privileged) return next(new AppError('You can only see your own badges.', 403));
      if (!(await Membership.exists({ workspaceId, userId: req.query.userId }))) return next(new AppError('That person is not in this workspace.', 404));
      targetId = req.query.userId;
    }
    if (req.user.isSuperAdmin && !req.query.userId) return sendSuccess(res, 200, 'Badges', { badges: BADGES.map((b) => ({ ...b, earnedAt: null })), progress: null });
    const target = await User.findById(targetId).select('timeZone');
    const earned = await UserBadge.find({ userId: targetId, workspaceId }).lean();
    const at = new Map(earned.map((e) => [e.code, e.earnedAt]));
    const progress = await computeProgress({ userId: targetId, workspaceId, timeZone: target?.timeZone });
    return sendSuccess(res, 200, 'Badges', {
      badges: BADGES.map((b) => ({ ...b, earnedAt: at.get(b.code) || null })),
      progress: { approved: progress.approved, inARow: progress.run, streakDays: progress.streakDays },
    });
  } catch (error) {
    next(error);
  }
};

export const setLeaderboardOptOut = async (req, res, next) => {
  try {
    // Team members and supervisors cannot change this: the full list is not shown to them at all
    if (!(await Membership.exists({ userId: req.user._id, role: { $in: CAN_SEE_ALL } }))) {
      return next(new AppError('Only the workspace Owner or an Admin can change this.', 403));
    }
    await User.updateOne({ _id: req.user._id }, { $set: { leaderboardOptOut: req.body.optOut } });
    return sendSuccess(res, 200, req.body.optOut ? 'You are hidden from leaderboards' : 'You are shown on leaderboards', { optOut: req.body.optOut });
  } catch (error) {
    next(error);
  }
};
