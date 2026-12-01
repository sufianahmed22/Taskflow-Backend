import { z } from 'zod';
import { sendSuccess } from '../utils/apiResponse.js';
import { AppError } from '../utils/appError.js';
import { buildReport, csvTables, parseRange, reportScope } from '../services/reports.js';
import { toCsv } from '../utils/csv.js';
import { resolveTimeZone } from '../utils/timeUtils.js';

const querySchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  projectId: z.string().regex(/^[a-fA-F0-9]{24}$/).optional(),
  report: z.enum(['tasks', 'people', 'projects']).optional(),
  group: z.enum(['day', 'week']).optional(),
});

const prepare = async (req) => {
  const parsed = querySchema.safeParse(req.query);
  if (!parsed.success) throw new AppError('Please check the dates and the project you picked.', 400);
  const range = parseRange(parsed.data, resolveTimeZone(req.user.timeZone));
  const scope = await reportScope({ user: req.user, membership: req.membership, workspaceId: req.workspace._id });
  const report = await buildReport({ workspaceId: req.workspace._id, scope, range, projectId: parsed.data.projectId || null, group: parsed.data.group || 'day' });
  return { report, query: parsed.data };
};

export const getReport = async (req, res, next) => {
  try {
    const { report } = await prepare(req);
    const { _tasks, ...clean } = report;
    return sendSuccess(res, 200, 'Report ready', clean);
  } catch (e) {
    next(e);
  }
};

export const exportReportCsv = async (req, res, next) => {
  try {
    const { report, query } = await prepare(req);
    const name = query.report || 'tasks';
    // People and project tables are for people who may see them (a member only has their own row)
    const table = csvTables(report)[name];
    const filename = `taskflow-${name}-${report.range.from}-to-${report.range.to}.csv`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).send(toCsv(table.headers, table.rows));
  } catch (e) {
    next(e);
  }
};
