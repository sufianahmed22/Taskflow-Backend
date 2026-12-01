import mongoose from 'mongoose';
import { z } from 'zod';
import { PointsEntry } from '../models/PointsEntry.js';
import { Membership } from '../models/Membership.js';
import { Task } from '../models/Task.js';
import { User } from '../models/User.js';
import { Workspace } from '../models/Workspace.js';
import { AppError } from '../utils/appError.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { getPointRules } from '../services/pointsLedger.js';
import { Activity } from '../models/Activity.js';
import { ACTIVITY_ACTIONS } from '../utils/constants.js';

const historyQuery = z.object({
  page: z.coerce.number().int().min(1).max(10000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  userId: z.string().regex(/^[a-fA-F0-9]{24}$/).optional(),
});

// A member sees only their own history. Owner/Admin may look at one person with ?userId=
export const getPointsHistory = async (req, res, next) => {
  try {
    const q = historyQuery.safeParse(req.query);
    if (!q.success) return next(new AppError('Please check the page and the person you picked.', 400));
    const { page, limit } = q.data;
    const workspaceId = req.workspace._id;
    const privileged = req.user.isSuperAdmin || ['owner', 'admin'].includes(req.membership?.role);

    let targetId = req.user._id;
    if (q.data.userId && String(q.data.userId) !== String(req.user._id)) {
      if (!privileged) return next(new AppError('You can only see your own points history.', 403));
      const member = await Membership.exists({ workspaceId, userId: q.data.userId });
      if (!member) return next(new AppError('That person is not in this workspace.', 404));
      targetId = q.data.userId;
    }
    if (req.user.isSuperAdmin && !q.data.userId) {
      return sendSuccess(res, 200, 'Points history', { entries: [], balance: 0, pagination: { page, limit, total: 0, totalPages: 1 } });
    }

    const filter = { workspaceId, userId: targetId };
    const [total, entries, person] = await Promise.all([
      PointsEntry.countDocuments(filter),
      PointsEntry.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      User.findById(targetId).select('name points').lean(),
    ]);
    const tasks = await Task.find({ _id: { $in: entries.map((e) => e.taskId).filter(Boolean) } }).select('title').lean();
    const titleOf = new Map(tasks.map((t) => [String(t._id), t.title]));

    return sendSuccess(res, 200, 'Points history', {
      person: { id: String(targetId), name: person?.name || '' },
      balance: person?.points ?? 0,
      entries: entries.map((e) => ({
        id: String(e._id),
        delta: e.delta,
        reason: e.reason,
        taskId: e.taskId ? String(e.taskId) : null,
        taskTitle: e.taskId ? titleOf.get(String(e.taskId)) || null : null,
        balanceAfter: e.balanceAfter,
        createdAt: e.createdAt,
      })),
      pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
    });
  } catch (error) {
    next(error);
  }
};

export const getRules = async (req, res, next) => {
  try {
    return sendSuccess(res, 200, 'Point rules', { rules: await getPointRules(req.workspace._id) });
  } catch (error) {
    next(error);
  }
};

// Owner only
export const updateRules = async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.workspace._id)) return next(new AppError('Workspace not found', 404));
    const set = {};
    for (const [k, v] of Object.entries(req.body)) set[`pointRules.${k}`] = v;
    await Workspace.updateOne({ _id: req.workspace._id }, { $set: set });
    await Activity.create({ workspaceId: req.workspace._id, actorId: req.user._id, action: ACTIVITY_ACTIONS.POINT_RULES_UPDATED, metadata: { changes: req.body } });
    return sendSuccess(res, 200, 'Point rules saved', { rules: await getPointRules(req.workspace._id) });
  } catch (error) {
    next(error);
  }
};
