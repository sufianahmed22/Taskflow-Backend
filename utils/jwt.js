import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { createSession, revokeOtherSessions } from '../services/sessions.js';
import { sendSuccess } from './apiResponse.js';
import { getJwtSecret } from './jwtSecret.js';
import { parseDurationMs } from './timeUtils.js';

// One source of truth for how long a login lasts: used for BOTH the JWT and the cookie
export const getTokenLifetimeMs = () => parseDurationMs(process.env.JWT_EXPIRES_IN);

export const generateToken = (userId, jti = undefined) => {
  return jwt.sign(
    jti ? { id: userId, jti } : { id: userId },
    getJwtSecret(),
    {
      expiresIn: Math.floor(getTokenLifetimeMs() / 1000),
    }
  );
};

export const getCookieOptions = () => {
  const isProduction = process.env.NODE_ENV === 'production';
  return {
    maxAge: getTokenLifetimeMs(),
    httpOnly: true,
    secure: isProduction,
    sameSite: isProduction ? 'none' : 'lax',
    path: '/',
  };
};

// Every login is a "session" (one per device) so people can see them and sign other devices out.
// options.revokeOthers: also sign out every other device (used after a password change)
export const sendTokenResponse = async (user, statusCode, res, message = 'Success', options = {}) => {
  const jti = crypto.randomBytes(16).toString('hex');
  const token = generateToken(user._id, jti);
  const cookieOptions = getCookieOptions();
  await createSession({ userId: user._id, jti, req: res.req, expiresAt: new Date(Date.now() + getTokenLifetimeMs()) });
  if (options.revokeOthers) await revokeOtherSessions(user._id, jti);

  res.cookie('token', token, cookieOptions);

  // Exclude password from output
  const userObj = user.toObject ? user.toObject() : { ...user };
  delete userObj.password;

  return sendSuccess(res, statusCode, message, { user: userObj, token });
};

export const clearTokenResponse = (res, message = 'Logged out successfully') => {
  res.cookie('token', '', {
    httpOnly: true,
    expires: new Date(0),
    path: '/',
  });

  return sendSuccess(res, 200, message, null);
};
