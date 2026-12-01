import { z } from 'zod';
import { TimesheetApproval } from '../models/TimesheetApproval.js';
import { Membership } from '../models/Membership.js';
import { User } from '../models/User.js';
import { Notification } from '../models/Notification.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { AppError } from '../utils/appError.js';
import { NOTIFICATION_TYPES } from '../utils/constants.js';
import { toCsv } from '../utils/csv.js';
import { buildTimesheet, currentWeekStart, weekRange } from '../services/timesheets.js';
import { resolveTimeZone } from '../utils/timeUtils.js';

const oid = z.string().regex(/^[a-fA-F0-9]{24}$/);
const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const readQuery = z.object({ week: ymd.optional(), userId: z.union([oid, z.literal('all')]).optional() });
const submitBody = z.object({ week: ymd }).strict();
const decideBody = z.object({ note: z.string().trim().max(500).optional() }).strict();

const isApprover = (req) => req.user.isSuperAdmin || ['owner', 'admin'].includes(req.membership?.role);
const noObserver = (req) => {
  if (req.user.isSuperAdmin) throw new AppError('Super Admin is in read-only observation mode and cannot change timesheets.', 403);
};
const tzOf = (user) => resolveTimeZone(user?.timeZone);

// Who is the timesheet about? Yourself, or (for Owners and Admins) someone in the workspace.
const subjectOf = async (req, userId) => {
  if (!userId || userId === String(req.user._id)) return req.user;
  if (!isApprover(req)) throw new AppError('You can only see your own timesheet.', 403);
  const member = await Membership.exists({ workspaceId: req.workspace._id, userId });
  if (!member) throw new AppError('That person is not in this workspace.', 404);
  return User.findById(userId).select('name timeZone');
};

const view = (a) => a && { id: String(a._id), status: a.status, note: a.note || '', submittedAt: a.submittedAt, decidedAt: a.decidedAt };

export const getTimesheet = async (req, res, next) => {
  try {
    const q = readQuery.safeParse(req.query);
    if (!q.success) throw new AppError('Please check the week and the person you picked.', 400);
    const subject = await subjectOf(req, q.data.userId);
    const range = weekRange(q.data.week || currentWeekStart(new Date(), tzOf(subject)), tzOf(subject));
    if (!range) throw new AppError('Please use dates like 2026-03-31.', 400);
    const sheet = await buildTimesheet({ workspaceId: req.workspace._id, userId: subject._id, range });
    const approval = await TimesheetApproval.findOne({ workspaceId: req.workspace._id, userId: subject._id, weekStart: range.weekStart });
    return sendSuccess(res, 200, 'Timesheet retrieved successfully', {
      person: { id: String(subject._id), name: subject.name },
      week: { start: range.weekStart, end: range.weekEnd, timeZone: range.tz },
      ...sheet,
      approval: view(approval),
      locked: approval?.status === 'approved',
    });
  } catch (e) { next(e); }
};

export const submitTimesheet = async (req, res, next) => {
  try {
    noObserver(req);
    const range = weekRange(req.body.week, tzOf(req.user));
    if (!range) throw new AppError('Please use dates like 2026-03-31.', 400);
    if (range.weekStart > currentWeekStart(new Date(), tzOf(req.user))) throw new AppError('You cannot send in a week that has not started yet.', 400);
    const sheet = await buildTimesheet({ workspaceId: req.workspace._id, userId: req.user._id, range });
    if (sheet.totalSeconds === 0) throw new AppError('There is no time in this week yet, so there is nothing to send in.', 409);
    const filter = { workspaceId: req.workspace._id, userId: req.user._id, weekStart: range.weekStart };
    const existing = await TimesheetApproval.findOne(filter);
    if (existing?.status === 'approved') throw new AppError('This week is already approved and locked.', 409);
    if (existing?.status === 'submitted') throw new AppError('This week was already sent in. Wait for an answer.', 409);
    const set = { status: 'submitted', totalSeconds: sheet.totalSeconds, note: '', submittedAt: new Date(), decidedBy: null, decidedAt: null };
    let approval;
    if (existing) {
      // only a rejected week can go back to "submitted"
      const r = await TimesheetApproval.updateOne({ _id: existing._id, status: 'rejected' }, { $set: set });
      if (!r.matchedCount) throw new AppError('This week was already sent in. Wait for an answer.', 409);
      approval = await TimesheetApproval.findById(existing._id);
    } else {
      try { approval = await TimesheetApproval.create({ ...filter, ...set }); }
      catch (err) { if (err.code === 11000) throw new AppError('This week was already sent in. Wait for an answer.', 409); throw err; }
    }
    const approvers = await Membership.find({ workspaceId: req.workspace._id, role: { $in: ['owner', 'admin'] } }).select('userId');
    for (const m of approvers) {
      if (String(m.userId) === String(req.user._id)) continue;
      await Notification.create({
        recipientId: m.userId, senderId: req.user._id, workspaceId: req.workspace._id, type: NOTIFICATION_TYPES.TASK_STATUS_CHANGED, kind: 'review_requested',
        title: 'Timesheet to check', message: `${req.user.name} sent in the week of ${range.weekStart} (${sheet.totalHours} hours).`,
      });
    }
    return sendSuccess(res, 200, 'Timesheet sent in', { approval: view(approval) });
  } catch (e) { next(e); }
};

const decide = (status) => async (req, res, next) => {
  try {
    if (!isApprover(req) || req.user.isSuperAdmin) throw new AppError('Only an Owner or an Admin can answer a timesheet.', 403);
    const parsed = decideBody.safeParse(req.body || {});
    if (!parsed.success) throw new AppError('Please check the note.', 400);
    const note = parsed.data.note || '';
    if (status === 'rejected' && !note) throw new AppError('Please write a short note so the person knows what to fix.', 400);
    if (!/^[a-fA-F0-9]{24}$/.test(String(req.params.approvalId))) throw new AppError('Timesheet not found', 404);
    const a = await TimesheetApproval.findOne({ _id: req.params.approvalId, workspaceId: req.workspace._id });
    if (!a) throw new AppError('Timesheet not found', 404);
    if (String(a.userId) === String(req.user._id) && req.membership.role !== 'owner') throw new AppError('You cannot answer your own timesheet.', 403);
    const subject = await User.findById(a.userId).select('timeZone');
    const total = (await buildTimesheet({ workspaceId: req.workspace._id, userId: a.userId, range: weekRange(a.weekStart, tzOf(subject)) })).totalSeconds;
    // Only a waiting timesheet can be answered, and only once
    const r = await TimesheetApproval.updateOne({ _id: a._id, status: 'submitted' }, { $set: { status, note, totalSeconds: total, decidedBy: req.user._id, decidedAt: new Date() } });
    if (!r.matchedCount) throw new AppError('This timesheet was already answered.', 409);
    if (String(a.userId) !== String(req.user._id)) {
      await Notification.create({
        recipientId: a.userId, senderId: req.user._id, workspaceId: req.workspace._id, type: NOTIFICATION_TYPES.TASK_STATUS_CHANGED, kind: 'review_result',
        title: status === 'approved' ? 'Timesheet approved' : 'Timesheet needs changes',
        message: status === 'approved' ? `${req.user.name} approved your week of ${a.weekStart}.` : `${req.user.name} sent your week of ${a.weekStart} back: ${note}`,
      });
    }
    return sendSuccess(res, 200, status === 'approved' ? 'Timesheet approved' : 'Timesheet sent back', { approval: view(await TimesheetApproval.findById(a._id)) });
  } catch (e) { next(e); }
};
export const approveTimesheet = decide('approved');
export const rejectTimesheet = decide('rejected');

export const listSubmissions = async (req, res, next) => {
  try {
    if (!isApprover(req)) throw new AppError('Only an Owner or an Admin can see sent-in timesheets.', 403);
    const status = z.enum(['submitted', 'approved', 'rejected']).safeParse(req.query.status || 'submitted');
    if (!status.success) throw new AppError('Please check the status you picked.', 400);
    const list = await TimesheetApproval.find({ workspaceId: req.workspace._id, status: status.data }).sort({ weekStart: -1 }).limit(100);
    const users = await User.find({ _id: { $in: list.map((a) => a.userId) } }).select('name');
    const names = new Map(users.map((u) => [String(u._id), u.name]));
    return sendSuccess(res, 200, 'Timesheets retrieved successfully', {
      submissions: list.map((a) => ({ ...view(a), userId: String(a.userId), name: names.get(String(a.userId)) || 'Former member', weekStart: a.weekStart, hours: Math.round((a.totalSeconds / 3600) * 100) / 100 })),
    });
  } catch (e) { next(e); }
};

export const exportTimesheetCsv = async (req, res, next) => {
  try {
    const q = readQuery.safeParse(req.query);
    if (!q.success) throw new AppError('Please check the week and the person you picked.', 400);
    let subjects;
    if (q.data.userId === 'all') {
      if (!isApprover(req)) throw new AppError('Only an Owner or an Admin can download everyone\'s timesheet.', 403);
      const members = await Membership.find({ workspaceId: req.workspace._id }).select('userId');
      subjects = await User.find({ _id: { $in: members.map((m) => m.userId) }, isSuperAdmin: { $ne: true } }).select('name timeZone');
    } else {
      subjects = [await subjectOf(req, q.data.userId)];
    }
    const rows = [];
    let weekStart = '';
    for (const s of subjects) {
      const range = weekRange(q.data.week || currentWeekStart(new Date(), tzOf(s)), tzOf(s));
      if (!range) throw new AppError('Please use dates like 2026-03-31.', 400);
      weekStart = range.weekStart;
      const sheet = await buildTimesheet({ workspaceId: req.workspace._id, userId: s._id, range });
      const approval = await TimesheetApproval.findOne({ workspaceId: req.workspace._id, userId: s._id, weekStart: range.weekStart });
      for (const r of sheet.rows) rows.push([s.name, r.date, r.project, r.title, r.hours, approval?.status || 'not sent in']);
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="taskflow-timesheet-${weekStart || 'week'}.csv"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).send(toCsv(['Person', 'Date', 'Project', 'Task', 'Hours', 'Week status'], rows));
  } catch (e) { next(e); }
};

export { submitBody };
