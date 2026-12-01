import { Task } from '../models/Task.js';
import { Notification } from '../models/Notification.js';
import { Activity } from '../models/Activity.js';
import { NOTIFICATION_TYPES, ACTIVITY_ACTIONS } from '../utils/constants.js';
import { emitToUser } from '../socket.js';
import { sendPushNotification } from '../services/pushService.js';
import { getPointRules, recordPoints } from '../services/pointsLedger.js';

export const DAILY_PENALTY_POINTS = 10; // the default; each workspace can change it

// Deducts points for overdue 24h tasks. Idempotent: a task is "claimed" with an atomic update
// (penalizedAt: null -> now) and points are only deducted by whoever won that claim.
// Tasks that are done or waiting for review are never penalized.
export const runDailyTaskPenalties = async (now = new Date()) => {
  const due = await Task.find({
    isDailyTask: true,
    penalizedAt: null,
    status: { $nin: ['done', 'in-review'] },
    dailyDeadline: { $lt: now },
  });

  let penalized = 0;
  const rulesCache = new Map();
  for (const candidate of due) {
    const claim = await Task.updateOne(
      { _id: candidate._id, penalizedAt: null, status: { $nin: ['done', 'in-review'] } },
      { $set: { penalizedAt: now } }
    );
    if (!claim.modifiedCount) continue;
    penalized += 1;

    const wsKey = String(candidate.workspaceId);
    if (!rulesCache.has(wsKey)) rulesCache.set(wsKey, await getPointRules(candidate.workspaceId));
    const rules = rulesCache.get(wsKey);
    // The Owner can switch the penalty off or change its size. The task is still marked as handled.
    const cost = rules.penaltyEnabled ? rules.penaltyPoints : 0;

    for (const assignee of cost > 0 ? candidate.assigneeIds || [] : []) {
      const given = await recordPoints({ userId: assignee, workspaceId: candidate.workspaceId, delta: -cost, reason: 'late_24h', taskId: candidate._id, actorId: candidate.createdBy });
      const user = given?.user;
      if (!user) continue;
      await Notification.create({
        recipientId: user._id,
        senderId: candidate.createdBy,
        type: NOTIFICATION_TYPES.TASK_STATUS_CHANGED,
        kind: 'points',
        taskId: candidate._id,
        workspaceId: candidate.workspaceId,
        title: 'Points Deducted: Overdue 24h Task',
        message: `${cost} points were deducted because 24-hour task "${candidate.title}" was not completed on time. Current balance: ${user.points} points.`,
      });
      emitToUser(user._id, 'notification:new', { title: 'Points Deducted', points: user.points });
      sendPushNotification(user._id, {
        title: '⚠️ Points Deducted: Overdue 24h Task',
        body: `${cost} points were deducted because task "${candidate.title}" was not completed in 24 hours.`,
        url: `/tasks?taskId=${candidate._id}`,
      }).catch(() => {});
    }

    await Activity.create({
      workspaceId: candidate.workspaceId,
      projectId: candidate.projectId,
      taskId: candidate._id,
      actorId: candidate.createdBy,
      action: ACTIVITY_ACTIONS.TASK_UPDATED,
      metadata: {
        taskTitle: candidate.title,
        penalty: `24-hour deadline expired: -${cost} points deducted from assignees`,
      },
    });
  }
  return penalized;
};

let timer = null;
export const startDailyPenaltyJob = (intervalMs = 5 * 60 * 1000) => {
  if (timer) return timer;
  const tick = () => runDailyTaskPenalties().catch((e) => console.error('Daily penalty job failed:', e.message));
  timer = setInterval(tick, intervalMs);
  timer.unref?.();
  tick();
  return timer;
};

export const stopDailyPenaltyJob = () => {
  if (timer) clearInterval(timer);
  timer = null;
};
