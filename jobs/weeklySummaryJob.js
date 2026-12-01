// Monday summary email for Workspace Owners. Runs every 15 minutes and is safe to run any number of times:
//  - only on Monday, from 08:00 in the OWNER's own time zone
//  - the week is claimed with one atomic update before anything is sent, so nobody gets it twice
//  - only to confirmed email addresses, only if the Owner has not switched it off
import { Workspace } from '../models/Workspace.js';
import { User } from '../models/User.js';
import { buildReport, mondayOf, parseRange } from '../services/reports.js';
import { buildAppUrl, renderEmail, sendEmail } from '../services/emailService.js';
import { unsubscribeHeaders, unsubscribePageUrl } from '../services/emailUnsubscribe.js';
import { partsIn, resolveTimeZone } from '../utils/timeUtils.js';
import { dayNum, fromDayNum, parseYmd, toYmd } from '../utils/recurrence.js';

export const SUMMARY_HOUR = 8;

// Last week's Monday..Sunday for the report
export const previousWeek = (mondayYmd) => {
  const m = parseYmd(mondayYmd);
  return { from: toYmd(fromDayNum(dayNum(m) - 7)), to: toYmd(fromDayNum(dayNum(m) - 1)) };
};

export const runWeeklySummaries = async (now = new Date()) => {
  const workspaces = await Workspace.find({}).select('name ownerId lastSummaryWeek').limit(5000);
  let sent = 0;
  for (const ws of workspaces) {
    try {
      const owner = await User.findById(ws.ownerId).select('name email emailVerified isSuperAdmin timeZone weeklySummary');
      if (!owner || owner.isSuperAdmin || !owner.emailVerified || !owner.email || owner.weeklySummary === false) continue;
      const tz = resolveTimeZone(owner.timeZone);
      const p = partsIn(now, tz);
      const today = toYmd({ y: p.y, m: p.m, d: p.d });
      const monday = mondayOf(today);
      if (today !== monday || p.h < SUMMARY_HOUR || ws.lastSummaryWeek === monday) continue;

      const claim = await Workspace.updateOne({ _id: ws._id, lastSummaryWeek: { $ne: monday } }, { $set: { lastSummaryWeek: monday } });
      if (!claim.modifiedCount) continue;

      const week = previousWeek(monday);
      const report = await buildReport({ workspaceId: ws._id, scope: { kind: 'workspace' }, range: parseRange(week, tz, now), now });
      const s = report.summary;
      const late = report.overdueByProject.slice(0, 3).map((x) => `${x.name} (${x.overdue})`).join(', ');
      const { html, text } = renderEmail({
        heading: `Your week in ${ws.name}`,
        paragraphs: [
          `${week.from} to ${week.to}`,
          `Finished: ${s.completed} tasks. New: ${s.created} tasks.`,
          `Open now: ${s.open} tasks. Late: ${s.overdue}. Waiting for review: ${s.inReview}.`,
          s.onTimeRate === null ? '' : `Finished on time: ${s.onTimeRate}%.`,
          `Hours worked: ${s.hoursWorked}.`,
          late ? `Most late tasks: ${late}.` : 'No late tasks. Nice.',
        ],
        button: { label: 'Open the reports', url: buildAppUrl('/reports') },
        footer: `You get this once a week because you own this workspace. Stop these emails: ${unsubscribePageUrl(String(owner._id), 'weekly')}`,
      });
      const r = await sendEmail({ to: owner.email, subject: `Your week in ${ws.name}`, text, html, headers: unsubscribeHeaders(String(owner._id), 'weekly') });
      if (r.ok) sent += 1;
      else await Workspace.updateOne({ _id: ws._id, lastSummaryWeek: monday }, { $set: { lastSummaryWeek: '' } }); // try again on the next run
    } catch (err) {
      console.error('[weekly summary] failed for one workspace:', err.message);
    }
  }
  return sent;
};

let timer = null;
export const startWeeklySummaryJob = (intervalMs = 15 * 60 * 1000) => {
  if (timer) return timer;
  timer = setInterval(() => runWeeklySummaries().catch((e) => console.error('Weekly summary job failed:', e.message)), intervalMs);
  timer.unref?.();
  return timer;
};
export const stopWeeklySummaryJob = () => {
  if (timer) clearInterval(timer);
  timer = null;
};
