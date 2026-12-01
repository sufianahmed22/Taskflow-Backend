// Turns notifications into emails. Hooked into the Notification model, so every place that creates a
// notification is covered. Rules:
//  - only to confirmed email addresses, never to the SuperAdmin
//  - never to the person who did the action, never to someone who is no longer in the workspace
//  - each person's own choice per group: instant / daily / off
//  - instant emails that arrive close together are merged into one; at most 30 per hour per person
//    (the rest wait for the daily summary)
import { Notification } from '../models/Notification.js';
import { User } from '../models/User.js';
import { Membership } from '../models/Membership.js';
import { setNotificationCreatedHandler } from '../utils/notificationHooks.js';
import { categoryForNotification, resolveEmailPrefs } from '../utils/notificationPrefs.js';
import { buildAppUrl, renderEmail, sendEmail } from './emailService.js';
import { unsubscribeHeaders, unsubscribePageUrl } from './emailUnsubscribe.js';
import { EMAIL_GROUP_NAMES } from './emailText.js';

let burstWindowMs = Number(process.env.EMAIL_BURST_WINDOW_MS) || 30 * 1000;
let hourlyCap = Number(process.env.EMAIL_HOURLY_CAP) || 30;
export const configureNotificationEmails = ({ burstMs, cap } = {}) => {
  if (burstMs !== undefined) burstWindowMs = burstMs;
  if (cap !== undefined) hourlyCap = cap;
};

// "🚨 Blocker Flagged" -> "Blocker Flagged"
const plainTitle = (title) => String(title || '').replace(/^[^\p{L}\p{N}"'(]+/u, '').trim() || 'News from TaskFlow';

const linkFor = (n) => {
  if (n.taskId) return buildAppUrl(`/tasks?taskId=${n.taskId}`);
  if (n.resourceType === 'task' && n.resourceId) return buildAppUrl(`/tasks?taskId=${n.resourceId}`);
  if (n.resourceType === 'project' && n.resourceId) return buildAppUrl(`/projects/${n.resourceId}`);
  return buildAppUrl('/dashboard');
};

// Is this person allowed to get email about this notification right now?
export const recipientCheck = async (n) => {
  if (n.kind === 'self_action') return null;
  if (n.senderId && String(n.senderId) === String(n.recipientId)) return null; // the actor
  const user = await User.findById(n.recipientId);
  if (!user || user.isSuperAdmin || !user.emailVerified || !user.email) return null;
  if (n.workspaceId) {
    const member = await Membership.findOne({ workspaceId: n.workspaceId, userId: user._id });
    if (!member) return null; // removed (or never joined)
  }
  return user;
};

const setState = (id, state) => Notification.updateOne({ _id: id }, { $set: { emailState: state } });

// Called for every new notification
export const onNotificationCreated = async (n) => {
  const user = await recipientCheck(n);
  if (!user) return setState(n._id, 'skipped');
  const choice = resolveEmailPrefs(user)[categoryForNotification(n)];
  if (choice === 'off') return setState(n._id, 'skipped');
  if (choice === 'daily') return setState(n._id, 'pending_digest');
  await setState(n._id, 'pending_instant');
  scheduleFlush(String(n.recipientId));
};

const timers = new Map();
const scheduleFlush = (userId) => {
  if (timers.has(userId)) return;
  const t = setTimeout(() => {
    timers.delete(userId);
    flushInstantForUser(userId).catch((e) => console.error('[email] flush failed:', e.message));
  }, burstWindowMs);
  t.unref?.();
  timers.set(userId, t);
};

const footerFor = (userId, category) =>
  `You get this because of your email choices in TaskFlow (Settings > Emails). Stop "${EMAIL_GROUP_NAMES[category]}" emails: ${unsubscribePageUrl(userId, category)}`;

const itemLine = (n) => `${plainTitle(n.title)} - ${n.message}`;

// Sends the waiting instant emails of one person (merged per group)
export const flushInstantForUser = async (userId) => {
  const waiting = await Notification.find({ recipientId: userId, emailState: 'pending_instant' }).sort({ createdAt: 1 });
  if (!waiting.length) return 0;
  const hourAgo = new Date(Date.now() - 60 * 60 * 1000);
  let used = await Notification.countDocuments({ recipientId: userId, emailState: 'sent', emailedAt: { $gte: hourAgo } });
  const byCategory = new Map();
  for (const n of waiting) {
    const c = categoryForNotification(n);
    if (!byCategory.has(c)) byCategory.set(c, []);
    byCategory.get(c).push(n);
  }
  let sent = 0;
  for (const [category, items] of byCategory) {
    // Claim each one so two flushes can never send the same news twice
    const claimed = [];
    for (const n of items) {
      if (used >= hourlyCap) {
        await Notification.updateOne({ _id: n._id, emailState: 'pending_instant' }, { $set: { emailState: 'pending_digest' } });
        continue;
      }
      const r = await Notification.updateOne({ _id: n._id, emailState: 'pending_instant' }, { $set: { emailState: 'sent', emailedAt: new Date() } });
      if (r.modifiedCount) {
        claimed.push(n);
        used += 1;
      }
    }
    if (!claimed.length) continue;
    // Check again right before sending: the person may have left the workspace in the meantime
    const user = await recipientCheck(claimed[0]);
    if (!user) {
      await Notification.updateMany({ _id: { $in: claimed.map((c) => c._id) } }, { $set: { emailState: 'skipped', emailedAt: null } });
      continue;
    }
    const first = claimed[0];
    const many = claimed.length > 1;
    const { html, text } = renderEmail({
      heading: many ? `${claimed.length} new things in TaskFlow` : plainTitle(first.title),
      paragraphs: many ? claimed.slice(0, 20).map(itemLine).concat(claimed.length > 20 ? [`...and ${claimed.length - 20} more.`] : []) : [first.message],
      button: { label: many ? 'Open TaskFlow' : 'Open in TaskFlow', url: many ? buildAppUrl('/dashboard') : linkFor(first) },
      footer: footerFor(String(user._id), category),
    });
    const result = await sendEmail({
      to: user.email,
      subject: many ? `${claimed.length} new things in TaskFlow` : plainTitle(first.title),
      text,
      html,
      headers: unsubscribeHeaders(String(user._id), category),
    });
    if (result.ok) sent += 1;
    else await Notification.updateMany({ _id: { $in: claimed.map((c) => c._id) } }, { $set: { emailState: 'failed' } });
  }
  return sent;
};

// Sends everything that is waiting (used by the job as a safety net after a restart, and by tests)
export const flushAllInstant = async ({ olderThanMs = 0 } = {}) => {
  const before = new Date(Date.now() - olderThanMs);
  const ids = await Notification.distinct('recipientId', { emailState: 'pending_instant', createdAt: { $lte: before } });
  let sent = 0;
  for (const id of ids) sent += await flushInstantForUser(String(id));
  return sent;
};

export const registerNotificationEmails = () => setNotificationCreatedHandler(onNotificationCreated);
registerNotificationEmails();
