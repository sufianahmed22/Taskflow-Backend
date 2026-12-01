// Secret links for "forgot password" and "confirm email".
// 32 random bytes, only the SHA-256 hash is stored, compared in constant time, single use, expiring.
import crypto from 'crypto';
import { AuthToken } from '../models/AuthToken.js';

export const TOKEN_TTL_MS = {
  password_reset: 60 * 60 * 1000, // 60 minutes
  email_verify: 24 * 60 * 60 * 1000, // 24 hours
};

export const hashToken = (raw) => crypto.createHash('sha256').update(String(raw)).digest('hex');

// Makes a new secret. Older unused secrets of the same kind stop working (only the latest counts).
export const createAuthToken = async (userId, type) => {
  if (!TOKEN_TTL_MS[type]) throw new Error('Unknown token type');
  await AuthToken.deleteMany({ userId, type });
  const raw = crypto.randomBytes(32).toString('base64url');
  await AuthToken.create({
    userId,
    type,
    tokenHash: hashToken(raw),
    expiresAt: new Date(Date.now() + TOKEN_TTL_MS[type]),
  });
  return raw;
};

const sameHash = (a, b) => {
  const x = Buffer.from(String(a), 'utf8');
  const y = Buffer.from(String(b), 'utf8');
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

// Uses the secret exactly once. Returns the token record, or null if wrong / used / expired.
export const consumeAuthToken = async (raw, type) => {
  if (typeof raw !== 'string' || raw.length < 20 || raw.length > 200) return null;
  const tokenHash = hashToken(raw);
  const doc = await AuthToken.findOneAndUpdate(
    { tokenHash, type, usedAt: null, expiresAt: { $gt: new Date() } },
    { $set: { usedAt: new Date() } },
    { returnDocument: 'after' }
  );
  if (!doc || !sameHash(doc.tokenHash, tokenHash)) return null;
  return doc;
};

export const revokeAuthTokens = (userId, type) => AuthToken.deleteMany({ userId, ...(type ? { type } : {}) });
