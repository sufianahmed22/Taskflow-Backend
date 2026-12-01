// Daily summary emails + safety net for instant emails.
// Runs every 15 minutes. A person gets their summary once per local day, at or after 08:00 in their own time zone.
// Idempotent: the "last summary date" is claimed with one atomic update before anything is sent.
import { User } from '../models/User.js';
import { Notification } from '../models/Notification.js';
import { Membership } from '../models/Membership.js';
import { buildAppUrl, renderEmail, sendEmail } from '../services/emailService.js';
import { flushAllInstant } from '../services/notificationEmails.js';
import { unsubscribePageUrl } from '../services/emailUnsubscribe.js';
import { categoryForNotification } from '../utils/notificationPrefs.js';
import { partsIn, resolveTimeZone } from '../utils/timeUtils.js';

export const DIGEST_HOUR = 8;
const MAX_ITEMS = 30;
const MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000; // older news is no longer worth an email

const localDate = (now, tz) => {
  const p = partsIn(now, tz);
  return { date: `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`, hour: p.h };
};

const plain = (t) => String(t || '').replace(/^[^\p{L}\p{N}"'(]+/u, '').trim() || 'News';

export const runEmailDigests = async (now = new Date()) => {
  const cutoff = new Date(now.getTime() - MAX_AGE_MS);
  // Forget very old waiting news
  await Notification.updateMany({ emailState: 'pending_digest', createdAt: { $lt: cutoff } }, { $set: { emailState: 'skipped' } });

  const userIds = await Notification.distinct('recipientId', { emailState: 'pending_digest' });
  let sent = 0;
  for (const id of userIds) {
    try {
      const user = await User.findById(id);
      if (!user || user.isSuperAdmin || !user.emailVerified || !user.email) continue;
      const tz = resolveTimeZone(user.timeZone);
      const { date, hour } = localDate(now, tz);
      if (hour < DIGEST_HOUR || user.lastDigestDate === date) continue;

      // Only news that is still unread and still about a workspace the person belongs to
      const memberships = await Membership.find({ userId: user._id });
      const allowed = new Set(memberships.map((m) => String(m.workspaceId)));
      const waiting = (await Notification.find({ recipientId: user._id, emailState: 'pending_digest' }).sort({ createdAt: 1 }))
        .filter((n) => allowed.has(String(n.workspaceId)));
      const items = waiting.filter((n) => !n.readAt);
      const stale = waiting.filter((n) => n.readAt);
      if (stale.length) await Notification.updateMany({ _id: { $in: stale.map((n) => n._id) } }, { $set: { emailState: 'skipped' } });
      if (!items.length) continue; // nothing to say -> no email

      // Claim today's summary. If another run got there first, stop.
      const claim = await User.updateOne({ _id: user._id, lastDigestDate: { $ne: date } }, { $set: { lastDigestDate: date } });
      if (!claim.modifiedCount) continue;
      // Claim each item too, so a second run can never include the same news again
      const mine = [];
      for (const n of items) {
        const r = await Notification.updateOne({ _id: n._id, emailState: 'pending_digest' }, { $set: { emailState: 'sent', emailedAt: now } });
        if (r.modifiedCount) mine.push(n);
      }
      if (!mine.length) continue;

      const shown = mine.slice(0, MAX_ITEMS);
      const firstCategory = categoryForNotification(mine[0]);
      const { html, text } = renderEmail({
        heading: `Your TaskFlow summary: ${mine.length} new ${mine.length === 1 ? 'thing' : 'things'}`,
        paragraphs: shown
          .map((n) => `${plain(n.title)} - ${n.message}`)
          .concat(mine.length > shown.length ? [`...and ${mine.length - shown.length} more. Open TaskFlow to see everything.`] : []),
        button: { label: 'Open TaskFlow', url: buildAppUrl('/dashboard') },
        footer: `You get one summary a day because of your email choices in TaskFlow (Settings > Emails). Stop these emails: ${unsubscribePageUrl(String(user._id), firstCategory)}`,
      });
      const r = await sendEmail({ to: user.email, subject: `Your TaskFlow summary (${mine.length} new)`, text, html });
      if (r.ok) sent += 1;
      else await Notification.updateMany({ _id: { $in: mine.map((n) => n._id) } }, { $set: { emailState: 'failed' } });
    } catch (err) {
      console.error('[email digest] failed for one person:', err.message);
    }
  }
  return sent;
};

let timer = null;
export const startEmailDigestJob = (intervalMs = 15 * 60 * 1000) => {
  if (timer) return timer;
  const tick = async () => {
    try {
      await flushAllInstant({ olderThanMs: 2 * 60 * 1000 });
      await runEmailDigests();
    } catch (e) {
      console.error('Email job failed:', e.message);
    }
  };
  timer = setInterval(tick, intervalMs);
  timer.unref?.();
  return timer;
};

export const stopEmailDigestJob = () => {
  if (timer) clearInterval(timer);
  timer = null;
};
