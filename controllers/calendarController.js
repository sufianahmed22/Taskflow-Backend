import { sendSuccess } from '../utils/apiResponse.js';
import { AppError } from '../utils/appError.js';
import { createFeedSecret, feedUrl, findFeedBySecret, getFeedInfo, removeFeed, renderFeed } from '../services/calendarFeed.js';

const noSuperAdmin = (req) => {
  if (req.user.isSuperAdmin) throw new AppError('The SuperAdmin has no tasks, so there is no calendar link.', 403);
};

export const getMyCalendar = async (req, res, next) => {
  try {
    noSuperAdmin(req);
    return sendSuccess(res, 200, 'Calendar link status', await getFeedInfo(req.user._id));
  } catch (e) {
    next(e);
  }
};

// Make a new link (turns it on, or replaces the old one — the old one stops working at once)
export const createMyCalendar = async (req, res, next) => {
  try {
    noSuperAdmin(req);
    const secret = await createFeedSecret(req.user._id);
    res.setHeader('Cache-Control', 'no-store');
    return sendSuccess(res, 201, 'Calendar link ready. Copy it now: it is shown only once.', { enabled: true, url: feedUrl(secret, req) });
  } catch (e) {
    next(e);
  }
};

export const deleteMyCalendar = async (req, res, next) => {
  try {
    noSuperAdmin(req);
    await removeFeed(req.user._id);
    return sendSuccess(res, 200, 'Calendar link turned off', { enabled: false });
  } catch (e) {
    next(e);
  }
};

// Public: the address carries the secret. Anything wrong looks exactly like "not found".
export const serveCalendar = async (req, res, next) => {
  try {
    const secret = String(req.params.secret || '').replace(/\.ics$/i, '');
    const feed = await findFeedBySecret(secret);
    if (!feed) return res.status(404).type('text/plain').send('Not found');
    const body = await renderFeed(feed);
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', 'inline; filename="taskflow.ics"');
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    return res.status(200).send(body);
  } catch (e) {
    next(e);
  }
};
