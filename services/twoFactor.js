// Two-step sign-in (authenticator app codes, RFC 6238: 6 digits, 30 seconds) and one-time recovery codes.
import crypto from 'crypto';
import * as OTPAuth from 'otpauth';
import { TwoFactor } from '../models/TwoFactor.js';
import { LoginTicket } from '../models/LoginTicket.js';
import { User } from '../models/User.js';
import { encryptSecret, decryptSecret } from '../utils/secretBox.js';

export const TICKET_MINUTES = 5;
export const MAX_TICKET_TRIES = 5;
const RECOVERY_COUNT = 10;
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

const totpFor = (secretBase32, label) =>
  new OTPAuth.TOTP({ issuer: 'TaskFlow', label: label || 'account', algorithm: 'SHA1', digits: 6, period: 30, secret: OTPAuth.Secret.fromBase32(secretBase32) });

// Creates (or restarts) the setup. Nothing is on until a good code is typed.
export const startSetup = async (user) => {
  const secret = new OTPAuth.Secret({ size: 20 });
  const base32 = secret.base32;
  await TwoFactor.findOneAndUpdate(
    { userId: user._id },
    { $set: { secretEnc: encryptSecret(base32), enabled: false, recoveryHashes: [], lastStep: 0, enabledAt: null } },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  return { secret: base32, otpauthUrl: totpFor(base32, user.email).toString() };
};

const cleanCode = (c) => String(c || '').replace(/[\s-]/g, '');

// Checks an authenticator code and claims its 30-second step, so the same code cannot be used twice.
export const checkTotp = async (record, code, now = Date.now()) => {
  const token = cleanCode(code);
  if (!/^\d{6}$/.test(token)) return false;
  const totp = totpFor(decryptSecret(record.secretEnc), 'x');
  const delta = totp.validate({ token, timestamp: now, window: 1 });
  if (delta === null) return false;
  const step = Math.floor(now / 1000 / 30) + delta;
  const claim = await TwoFactor.updateOne({ _id: record._id, lastStep: { $lt: step } }, { $set: { lastStep: step } });
  return claim.modifiedCount > 0 || claim.matchedCount > 0;
};

// A recovery code works once: removing it from the list is the claim.
export const useRecoveryCode = async (record, code) => {
  const raw = String(code || '').trim().toLowerCase();
  if (!/^[a-f0-9]{5}-?[a-f0-9]{5}$/.test(raw)) return false;
  const normal = `${raw.replace('-', '').slice(0, 5)}-${raw.replace('-', '').slice(5)}`;
  const res = await TwoFactor.updateOne({ _id: record._id, recoveryHashes: sha(normal) }, { $pull: { recoveryHashes: sha(normal) } });
  return res.modifiedCount > 0;
};

export const checkAnyCode = async (record, code) => (await checkTotp(record, code)) || (await useRecoveryCode(record, code));

export const makeRecoveryCodes = () =>
  Array.from({ length: RECOVERY_COUNT }, () => {
    const h = crypto.randomBytes(5).toString('hex');
    return `${h.slice(0, 5)}-${h.slice(5)}`;
  });

export const enableWithCode = async (user, code) => {
  const record = await TwoFactor.findOne({ userId: user._id });
  if (!record || record.enabled) return null;
  if (!(await checkTotp(record, code))) return null;
  const codes = makeRecoveryCodes();
  await TwoFactor.updateOne({ _id: record._id }, { $set: { enabled: true, enabledAt: new Date(), recoveryHashes: codes.map(sha) } });
  await User.updateOne({ _id: user._id }, { $set: { twoFactorEnabled: true } });
  return codes;
};

export const regenerateRecoveryCodes = async (record) => {
  const codes = makeRecoveryCodes();
  await TwoFactor.updateOne({ _id: record._id }, { $set: { recoveryHashes: codes.map(sha) } });
  return codes;
};

export const turnOff = async (userId) => {
  await TwoFactor.deleteOne({ userId });
  await User.updateOne({ _id: userId }, { $set: { twoFactorEnabled: false } });
};

export const getActiveRecord = (userId) => TwoFactor.findOne({ userId, enabled: true });

/* ---- the second step at login ---- */

export const createLoginTicket = async (userId) => {
  const raw = crypto.randomBytes(32).toString('base64url');
  await LoginTicket.create({ userId, ticketHash: sha(raw), expiresAt: new Date(Date.now() + TICKET_MINUTES * 60 * 1000) });
  return raw;
};

// Returns { user } on success, or { error: 'invalid' | 'locked' | 'wrong' }.
export const redeemLoginTicket = async (rawTicket, code) => {
  const ticket = await LoginTicket.findOne({ ticketHash: sha(String(rawTicket || '')) });
  if (!ticket || ticket.usedAt || ticket.expiresAt < new Date()) return { error: 'invalid' };
  if (ticket.attempts >= MAX_TICKET_TRIES) return { error: 'locked' };
  // count the try first, so parallel guesses cannot beat the limit
  const counted = await LoginTicket.updateOne({ _id: ticket._id, attempts: { $lt: MAX_TICKET_TRIES } }, { $inc: { attempts: 1 } });
  if (!counted.modifiedCount) return { error: 'locked' };
  const record = await getActiveRecord(ticket.userId);
  if (!record || !(await checkAnyCode(record, code))) return { error: 'wrong', left: Math.max(0, MAX_TICKET_TRIES - ticket.attempts - 1) };
  const claim = await LoginTicket.updateOne({ _id: ticket._id, usedAt: null }, { $set: { usedAt: new Date() } });
  if (!claim.modifiedCount) return { error: 'invalid' };
  const user = await User.findById(ticket.userId);
  return user ? { user } : { error: 'invalid' };
};
