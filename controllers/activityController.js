import { z } from 'zod';
import { Activity } from '../models/Activity.js';
import { Membership } from '../models/Membership.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { AppError } from '../utils/appError.js';
import { ACTIVITY_ACTIONS } from '../utils/constants.js';
import { ACTIVITY_WORDS, describeDetails } from '../utils/activityText.js';
import { toCsv } from '../utils/csv.js';
import { resolveTimeZone, zonedTimeToInstant } from '../utils/timeUtils.js';
import { parseYmd } from '../utils/recurrence.js';

const oid = z.string().regex(/^[a-fA-F0-9]{24}$/);
const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const query = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  userId: oid.optional(),
  projectId: oid.optional(),
  action: z.enum(Object.values(ACTIVITY_ACTIONS)).optional(),
  from: ymd.optional(),
  to: ymd.optional(),
});
export const MAX_EXPORT_ROWS = 5000;

// The workspace log shows who did what, so only Owners and Admins (and the read-only SuperAdmin) may open it.
const prepare = async (req) => {
  const privileged = req.user.isSuperAdmin || ['owner', 'admin'].includes(req.membership?.role);
  if (!privileged) throw new AppError('Only an Owner or an Admin can see the activity log.', 403);
  const q = query.safeParse(req.query);
  if (!q.success) throw new AppError('Please check the person, project, action and dates you picked.', 400);
  const v = q.data;
  const tz = resolveTimeZone(req.user.timeZone);
  const filter = { workspaceId: req.workspace._id };
  if (v.userId) {
    if (!(await Membership.exists({ workspaceId: req.workspace._id, userId: v.userId }))) throw new AppError('That person is not in this workspace.', 404);
    filter.actorId = v.userId;
  }
  if (v.projectId) filter.projectId = v.projectId;
  if (v.action) filter.action = v.action;
  if (v.from || v.to) {
    const f = v.from ? parseYmd(v.from) : null;
    const t = v.to ? parseYmd(v.to) : null;
    if ((v.from && !f) || (v.to && !t)) throw new AppError('Please use dates like 2026-03-31.', 400);
    if (f && t && v.from > v.to) throw new AppError('The "from" date must not be after the "to" date.', 400);
    filter.createdAt = {};
    if (f) filter.createdAt.$gte = zonedTimeToInstant(f.y, f.m, f.d, 0, 0, tz);
    if (t) filter.createdAt.$lt = zonedTimeToInstant(t.y, t.m, t.d + 1, 0, 0, tz);
  }
  return { filter, v };
};

// 1. Audit activities for a workspace (names only, no email addresses)
export const getWorkspaceActivities = async (req, res, next) => {
  try {
    const { filter, v } = await prepare(req);
    const [total, activities] = await Promise.all([
      Activity.countDocuments(filter),
      Activity.find(filter)
        .populate('actorId', 'name avatar')
        .populate('projectId', 'name color')
        .populate('taskId', 'title status priority')
        .sort({ createdAt: -1, _id: -1 })
        .skip((v.page - 1) * v.limit)
        .limit(v.limit),
    ]);
    return sendSuccess(res, 200, 'Workspace activities retrieved successfully', {
      activities,
      pagination: { page: v.page, limit: v.limit, total, totalPages: Math.ceil(total / v.limit) || 1 },
    });
  } catch (error) {
    next(error);
  }
};

export const exportWorkspaceActivitiesCsv = async (req, res, next) => {
  try {
    const { filter } = await prepare(req);
    const rows = await Activity.find(filter)
      .populate('actorId', 'name')
      .populate('projectId', 'name')
      .populate('taskId', 'title')
      .sort({ createdAt: -1, _id: -1 })
      .limit(MAX_EXPORT_ROWS);
    const body = toCsv(
      ['When (UTC)', 'Person', 'What happened', 'Project', 'Task', 'Details'],
      rows.map((a) => [
        a.createdAt,
        a.actorId?.name || '',
        ACTIVITY_WORDS[a.action] || a.action,
        a.projectId?.name || '',
        a.taskId?.title || a.metadata?.taskTitle || '',
        describeDetails(a),
      ])
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="taskflow-activity-log.csv"');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).send(body);
  } catch (error) {
    next(error);
  }
};

// 2. Activities for a specific task
export const getTaskActivities = async (req, res, next) => {
  try {
    const taskId = req.task._id;
    const activities = await Activity.find({ taskId })
      .populate('actorId', 'name email avatar')
      .sort({ createdAt: -1 })
      .limit(50);

    return sendSuccess(res, 200, 'Task activities retrieved successfully', {
      activities,
    });
  } catch (error) {
    next(error);
  }
};
