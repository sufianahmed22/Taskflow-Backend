// Every change of a person's points goes through here, so there is always a history line that says why.
import { PointsEntry } from '../models/PointsEntry.js';
import { Workspace } from '../models/Workspace.js';
import { adjustPoints } from '../utils/points.js';

export const DEFAULT_POINT_RULES = { reviewPoints: 15, penaltyPoints: 10, penaltyEnabled: true };

export const getPointRules = async (workspaceId) => {
  const ws = await Workspace.findById(workspaceId).select('pointRules').lean();
  const r = ws?.pointRules || {};
  return {
    reviewPoints: Number.isInteger(r.reviewPoints) ? r.reviewPoints : DEFAULT_POINT_RULES.reviewPoints,
    penaltyPoints: Number.isInteger(r.penaltyPoints) ? r.penaltyPoints : DEFAULT_POINT_RULES.penaltyPoints,
    penaltyEnabled: typeof r.penaltyEnabled === 'boolean' ? r.penaltyEnabled : DEFAULT_POINT_RULES.penaltyEnabled,
  };
};

// Writes the history line FIRST (its unique key refuses a second award for the same task and person),
// then changes the balance. Returns { user, entry } or null when nothing was changed.
export const recordPoints = async ({ userId, workspaceId, delta, reason, taskId = null, actorId = null }) => {
  if (!delta) return null;
  let entry;
  try {
    entry = await PointsEntry.create({
      userId,
      workspaceId,
      delta,
      reason,
      taskId,
      actorId,
      ...(taskId ? { dedupeKey: `${reason}:${taskId}:${userId}` } : {}),
    });
  } catch (err) {
    if (err.code === 11000) return null;
    throw err;
  }
  const user = await adjustPoints(userId, delta);
  if (!user) {
    await PointsEntry.deleteOne({ _id: entry._id });
    return null;
  }
  await PointsEntry.updateOne({ _id: entry._id }, { $set: { balanceAfter: user.points } });
  return { user, entry };
};
