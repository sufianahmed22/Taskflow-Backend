// Personal calendar link: a secret address that calendar apps (Google, Apple, Outlook) can subscribe to.
import crypto from 'crypto';
import { CalendarFeed } from '../models/CalendarFeed.js';
import { Task } from '../models/Task.js';
import { Project } from '../models/Project.js';
import { Membership } from '../models/Membership.js';
import { buildCalendar } from '../utils/ics.js';
import { buildAppUrl } from './emailService.js';

export const CACHE_MS = 5 * 60 * 1000;
export const MAX_EVENTS = 1000;
const SECRET_RE = /^[A-Za-z0-9_-]{43}$/;

const hashSecret = (secret) => crypto.createHash('sha256').update(secret).digest('hex');
const cache = new Map(); // userId -> { body, expires }
export const clearFeedCache = (userId = null) => (userId ? cache.delete(String(userId)) : cache.clear());

// Makes (or replaces) the person's link. The secret is returned ONCE and never stored.
export const createFeedSecret = async (userId) => {
  const secret = crypto.randomBytes(32).toString('base64url'); // 43 characters
  await CalendarFeed.findOneAndUpdate(
    { userId },
    { $set: { secretHash: hashSecret(secret), lastUsedAt: null } },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  clearFeedCache(userId);
  return secret;
};

export const removeFeed = async (userId) => {
  clearFeedCache(userId);
  const res = await CalendarFeed.deleteOne({ userId });
  return res.deletedCount > 0;
};

export const getFeedInfo = async (userId) => {
  const feed = await CalendarFeed.findOne({ userId });
  return feed ? { enabled: true, createdAt: feed.updatedAt, lastUsedAt: feed.lastUsedAt } : { enabled: false };
};

export const feedUrl = (secret, req) => {
  const base = String(process.env.API_URL || '').trim().replace(/\/+$/, '') || `${req.protocol}://${req.get('host')}`;
  return `${base}/api/calendar/${secret}.ics`;
};

// Finds the owner of a secret. Returns null for anything that is not a real, current secret.
export const findFeedBySecret = async (secret) => {
  if (!SECRET_RE.test(String(secret || ''))) return null;
  const hash = hashSecret(secret);
  const feed = await CalendarFeed.findOne({ secretHash: hash });
  if (!feed) return null;
  const a = Buffer.from(feed.secretHash);
  const b = Buffer.from(hash);
  return a.length === b.length && crypto.timingSafeEqual(a, b) ? feed : null;
};

export const renderFeed = async (feed, now = new Date()) => {
  const hit = cache.get(String(feed.userId));
  if (hit && hit.expires > now.getTime()) return hit.body;

  const memberships = await Membership.find({ userId: feed.userId }).select('workspaceId').lean();
  const tasks = await Task.find({
    workspaceId: { $in: memberships.map((m) => m.workspaceId) },
    assigneeIds: feed.userId,
    status: { $ne: 'done' },
    dueDate: { $gte: new Date(now.getTime() - 30 * 86400000) },
  })
    .select('title projectId status dueDate')
    .sort({ dueDate: 1 })
    .limit(MAX_EVENTS)
    .lean();
  const projects = await Project.find({ _id: { $in: [...new Set(tasks.map((t) => String(t.projectId)))] } }).select('name status').lean();
  const projectName = new Map(projects.map((p) => [String(p._id), p.name]));

  const events = tasks.map((t) => ({
    uid: `task-${t._id}@taskflow`,
    start: t.dueDate,
    end: new Date(new Date(t.dueDate).getTime() + 30 * 60 * 1000),
    summary: t.title,
    description: `Project: ${projectName.get(String(t.projectId)) || ''}. Open the task: ${buildAppUrl(`/tasks?taskId=${t._id}`)}`,
    url: buildAppUrl(`/tasks?taskId=${t._id}`),
  }));
  const body = buildCalendar({ name: 'TaskFlow tasks', events, now });
  cache.set(String(feed.userId), { body, expires: now.getTime() + CACHE_MS });
  return body;
};
