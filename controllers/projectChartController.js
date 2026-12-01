import { z } from 'zod';
import { sendSuccess } from '../utils/apiResponse.js';
import { AppError } from '../utils/appError.js';
import { resolveTimeZone } from '../utils/timeUtils.js';
import { dayNum, fromDayNum, localYmd, parseYmd, toYmd } from '../utils/recurrence.js';
import { burndownFrom, velocityFrom, loadProjectTasks } from '../services/projectCharts.js';

const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const burnQuery = z.object({ from: ymd.optional(), to: ymd.optional() });
const velQuery = z.object({ weeks: z.coerce.number().int().min(2).max(26).default(8) });

export const getBurndown = async (req, res, next) => {
  try {
    const q = burnQuery.safeParse(req.query);
    if (!q.success) throw new AppError('Please use dates like 2026-03-31.', 400);
    const tz = resolveTimeZone(req.user.timeZone);
    const today = dayNum(localYmd(new Date(), tz));
    const toDay = q.data.to ? dayNum(parseYmd(q.data.to) || {}) : today;
    const fromDay = q.data.from ? dayNum(parseYmd(q.data.from) || {}) : toDay - 29;
    if (Number.isNaN(toDay) || Number.isNaN(fromDay)) throw new AppError('Please use dates like 2026-03-31.', 400);
    if (fromDay > toDay) throw new AppError('The "from" date must not be after the "to" date.', 400);
    if (toDay - fromDay + 1 > 366) throw new AppError('Please pick a period of at most one year.', 400);
    const tasks = await loadProjectTasks(req.project._id);
    const days = burndownFrom({ tasks, fromDay, toDay, tz });
    return sendSuccess(res, 200, 'Burndown ready', { project: { id: String(req.project._id), name: req.project.name }, range: { from: toYmd(fromDayNum(fromDay)), to: toYmd(fromDayNum(toDay)), timeZone: tz }, days });
  } catch (e) { next(e); }
};

export const getVelocity = async (req, res, next) => {
  try {
    const q = velQuery.safeParse(req.query);
    if (!q.success) throw new AppError('Please pick between 2 and 26 weeks.', 400);
    const tz = resolveTimeZone(req.user.timeZone);
    const tasks = await loadProjectTasks(req.project._id);
    return sendSuccess(res, 200, 'Velocity ready', { project: { id: String(req.project._id), name: req.project.name }, timeZone: tz, ...velocityFrom({ tasks, weeks: q.data.weeks, tz, now: new Date() }) });
  } catch (e) { next(e); }
};
