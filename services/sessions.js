import { Session } from '../models/Session.js';
import { deviceLabel, ipHint } from '../utils/deviceLabel.js';

const TOUCH_EVERY_MS = 60 * 1000;

export const createSession = async ({ userId, jti, req, expiresAt }) =>
  Session.create({
    userId,
    jti,
    deviceLabel: deviceLabel(req?.headers?.['user-agent']),
    ipHint: ipHint(req?.ip),
    expiresAt,
  });

// Used by `protect` and by the live connection: is this login still allowed?
export const checkSession = async (jti, now = new Date()) => {
  const s = await Session.findOne({ jti });
  if (!s || s.revokedAt) return false;
  if (!s.lastSeenAt || now.getTime() - s.lastSeenAt.getTime() > TOUCH_EVERY_MS) {
    await Session.updateOne({ _id: s._id }, { $set: { lastSeenAt: now } });
  }
  return true;
};

export const revokeSessionByJti = (jti) => (jti ? Session.updateOne({ jti, revokedAt: null }, { $set: { revokedAt: new Date() } }) : null);

export const revokeOtherSessions = async (userId, keepJti = null) => {
  const filter = { userId, revokedAt: null };
  if (keepJti) filter.jti = { $ne: keepJti };
  const res = await Session.updateMany(filter, { $set: { revokedAt: new Date() } });
  return res.modifiedCount || 0;
};

export const listSessions = async (userId, currentJti) => {
  const rows = await Session.find({ userId, revokedAt: null, expiresAt: { $gt: new Date() } }).sort({ lastSeenAt: -1 }).lean();
  return rows.map((s) => ({
    id: String(s._id),
    deviceLabel: s.deviceLabel,
    ipHint: s.ipHint,
    createdAt: s.createdAt,
    lastSeenAt: s.lastSeenAt,
    current: Boolean(currentJti) && s.jti === currentJti,
  }));
};
