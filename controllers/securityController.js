// Sessions list and two-step sign-in
import { z } from 'zod';
import { User } from '../models/User.js';
import { TwoFactor } from '../models/TwoFactor.js';
import { AppError } from '../utils/appError.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { sendTokenResponse } from '../utils/jwt.js';
import { Session } from '../models/Session.js';
import { listSessions, revokeOtherSessions } from '../services/sessions.js';
import {
  startSetup, enableWithCode, checkAnyCode, regenerateRecoveryCodes, turnOff, getActiveRecord, redeemLoginTicket,
} from '../services/twoFactor.js';
import { hasEncryptionKey } from '../utils/secretBox.js';
import { sendTwoFactorChangedEmail } from '../services/authEmails.js';

/* ---------------- sessions ---------------- */

export const getSessions = async (req, res, next) => {
  try {
    return sendSuccess(res, 200, 'Your devices', { sessions: await listSessions(req.user._id, req.sessionJti) });
  } catch (e) {
    next(e);
  }
};

export const deleteSession = async (req, res, next) => {
  try {
    if (!/^[a-fA-F0-9]{24}$/.test(req.params.id)) return next(new AppError('Device not found', 404));
    const s = await Session.findOne({ _id: req.params.id, userId: req.user._id, revokedAt: null });
    if (!s) return next(new AppError('Device not found', 404));
    await Session.updateOne({ _id: s._id }, { $set: { revokedAt: new Date() } });
    if (req.sessionJti && s.jti === req.sessionJti) res.cookie('token', '', { httpOnly: true, expires: new Date(0), path: '/' });
    return sendSuccess(res, 200, 'That device was signed out', { wasCurrent: s.jti === req.sessionJti });
  } catch (e) {
    next(e);
  }
};

export const revokeOthers = async (req, res, next) => {
  try {
    const count = await revokeOtherSessions(req.user._id, req.sessionJti);
    return sendSuccess(res, 200, count ? `Signed out ${count} other device${count === 1 ? '' : 's'}` : 'There were no other devices', { count });
  } catch (e) {
    next(e);
  }
};

/* ---------------- two-step sign-in ---------------- */

const codeBody = z.strictObject({ code: z.string().trim().min(6).max(20) });
export const codeSchema = codeBody;
export const disableSchema = z.strictObject({ code: z.string().trim().min(6).max(20), password: z.string().max(200).optional() });
export const verifySchema = z.strictObject({ ticket: z.string().min(20).max(100), code: z.string().trim().min(6).max(20) });

export const getTwoFactor = async (req, res, next) => {
  try {
    const rec = await getActiveRecord(req.user._id);
    return sendSuccess(res, 200, 'Two-step sign-in', {
      enabled: Boolean(rec),
      recoveryCodesLeft: rec ? rec.recoveryHashes.length : 0,
      available: hasEncryptionKey(),
    });
  } catch (e) {
    next(e);
  }
};

export const setupTwoFactor = async (req, res, next) => {
  try {
    if (!hasEncryptionKey()) return next(new AppError('Two-step sign-in is not turned on for this site yet. Ask the person who runs the site.', 503));
    if (await getActiveRecord(req.user._id)) return next(new AppError('Two-step sign-in is already on. Turn it off first if you want to set it up again.', 409));
    const setup = await startSetup(req.user);
    res.setHeader('Cache-Control', 'no-store');
    return sendSuccess(res, 200, 'Scan the picture with your authenticator app, then type the code it shows.', setup);
  } catch (e) {
    next(e);
  }
};

export const enableTwoFactor = async (req, res, next) => {
  try {
    const codes = await enableWithCode(req.user, req.body.code);
    if (!codes) return next(new AppError('That code is not right. Check the code in your app and try again.', 400));
    sendTwoFactorChangedEmail(req.user, true);
    res.setHeader('Cache-Control', 'no-store');
    return sendSuccess(res, 200, 'Two-step sign-in is on. Save your recovery codes now: they are shown only once.', { recoveryCodes: codes });
  } catch (e) {
    next(e);
  }
};

// Needs the password (when the account has one) AND a code or a recovery code
const proveItIsYou = async (req, { needPassword }) => {
  const rec = await getActiveRecord(req.user._id);
  if (!rec) throw new AppError('Two-step sign-in is not on.', 409);
  if (needPassword) {
    const full = await User.findById(req.user._id).select('+password');
    if (full.password) {
      if (!req.body.password || !(await full.comparePassword(req.body.password))) throw new AppError('Your password is not right.', 400);
    }
  }
  if (!(await checkAnyCode(rec, req.body.code))) throw new AppError('That code is not right. Check the code in your app and try again.', 400);
  return rec;
};

export const disableTwoFactor = async (req, res, next) => {
  try {
    await proveItIsYou(req, { needPassword: true });
    await turnOff(req.user._id);
    sendTwoFactorChangedEmail(req.user, false);
    return sendSuccess(res, 200, 'Two-step sign-in is off.', { enabled: false });
  } catch (e) {
    next(e);
  }
};

export const newRecoveryCodes = async (req, res, next) => {
  try {
    const rec = await proveItIsYou(req, { needPassword: false });
    res.setHeader('Cache-Control', 'no-store');
    return sendSuccess(res, 200, 'New recovery codes. The old ones no longer work.', { recoveryCodes: await regenerateRecoveryCodes(rec) });
  } catch (e) {
    next(e);
  }
};

// Second step of a login
export const verifyLogin = async (req, res, next) => {
  try {
    const out = await redeemLoginTicket(req.body.ticket, req.body.code);
    if (out.error === 'invalid') return next(new AppError('This sign-in step has expired. Please log in again.', 401));
    if (out.error === 'locked') return next(new AppError('Too many wrong codes. Please log in again.', 429));
    if (out.error === 'wrong') return next(new AppError(`That code is not right. You can try ${out.left} more time${out.left === 1 ? '' : 's'}.`, 401));
    return await sendTokenResponse(out.user, 200, res, 'Logged in successfully');
  } catch (e) {
    next(e);
  }
};
