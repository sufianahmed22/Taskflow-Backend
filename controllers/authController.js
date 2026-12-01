import jwt from 'jsonwebtoken';
import { OAuth2Client } from 'google-auth-library';
import { User } from '../models/User.js';
import { AppError } from '../utils/appError.js';
import { sendTokenResponse, clearTokenResponse } from '../utils/jwt.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { processPendingInvitations } from './invitationController.js';
import { createAuthToken, consumeAuthToken, revokeAuthTokens } from '../services/authTokens.js';
import { resolveTimeZone } from '../utils/timeUtils.js';
import { createLoginTicket } from '../services/twoFactor.js';
import { revokeOtherSessions, revokeSessionByJti } from '../services/sessions.js';
import { getJwtSecret } from '../utils/jwtSecret.js';
import { sendPasswordResetEmail, sendGoogleOnlyEmail, sendPasswordChangedEmail, sendVerifyEmail } from '../services/authEmails.js';

const googleClient = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);

// After the password (or Google) was right: sign in at once, or ask for the second step first.
const finishLogin = async (user, statusCode, res, message) => {
  if (user.twoFactorEnabled) {
    const ticket = await createLoginTicket(user._id);
    return sendSuccess(res, 200, 'Type the 6-digit code from your authenticator app to finish.', { twoFactorRequired: true, ticket });
  }
  return sendTokenResponse(user, statusCode, res, message);
};
export { finishLogin };

export const googleAuth = async (req, res, next) => {
  try {
    const { credential, accountType } = req.body;
    if (!credential) {
      return next(new AppError('Google credential token is required', 400));
    }

    let payload;
    try {
      const ticket = await googleClient.verifyIdToken({
        idToken: credential,
        audience: process.env.GOOGLE_CLIENT_ID,
      });
      payload = ticket.getPayload();
    } catch (verifyErr) {
      return next(new AppError('Invalid or expired Google authentication token', 401));
    }

    if (!payload || !payload.email) {
      return next(new AppError('Failed to retrieve user information from Google', 400));
    }

    // Only accept Google identities whose email Google itself has verified
    if (payload.email_verified !== true) {
      return next(new AppError('Your Google account email address is not verified.', 401));
    }

    const { email, name, picture, sub: googleId } = payload;
    const cleanEmail = email.toLowerCase();

    // 1) Returning Google user (matched by Google's immutable id)
    let user = await User.findOne({ googleId });

    // 2) Same email, not yet linked to Google
    if (!user) {
      const byEmail = await User.findOne({ email: cleanEmail }).select('+password');

      if (byEmail) {
        // Pre-hijacking protection: an UNVERIFIED password account may have been created by someone
        // who merely typed this email address. Never silently merge a Google identity into it.
        if (byEmail.password && !byEmail.emailVerified) {
          return next(
            new AppError(
              'An account with this email already exists. Please sign in with your email and password.',
              409
            )
          );
        }
        user = byEmail;
      }
    }

    if (user) {
      // Link googleId, mark email as verified, fill avatar if empty
      let needsSave = false;
      if (!user.googleId) {
        user.googleId = googleId;
        needsSave = true;
      }
      if (!user.emailVerified) {
        user.emailVerified = true;
        needsSave = true;
      }
      if (!user.avatar && picture) {
        user.avatar = picture;
        needsSave = true;
      }
      if (needsSave) {
        await user.save();
      }
      // Safe here: Google verified the email address
      await processPendingInvitations(user);
      return await finishLogin(user, 200, res, 'Logged in with Google successfully');
    }

    // Otherwise, create new user account
    user = await User.create({
      name: name || 'Google User',
      email: cleanEmail,
      avatar: picture || '',
      googleId,
      emailVerified: true,
      accountType: accountType === 'member' ? 'member' : 'owner',
      points: 100,
    });

    await processPendingInvitations(user);

    return await sendTokenResponse(user, 201, res, 'Account created with Google successfully');
  } catch (error) {
    next(error);
  }
};

export const register = async (req, res, next) => {
  try {
    const { name, email, password, accountType } = req.body;

    // Check if user already exists
    const existingUser = await User.findOne({ email });
    if (existingUser) {
      return next(new AppError('An account with this email address already exists', 409));
    }

    // Create user
    const user = await User.create({
      name,
      email,
      password,
      accountType: accountType === 'member' ? 'member' : 'owner',
    });

    // Ask the person to confirm their email (does not block anything; sent after the answer)
    setImmediate(async () => {
      try {
        sendVerifyEmail(user, await createAuthToken(user._id, 'email_verify'));
      } catch (err) {
        console.error('[auth] could not prepare the confirmation email:', err.message);
      }
    });

    // NOTE: no auto-enrolment here. The email is not verified, so pending invitations must be
    // accepted explicitly with their secret token (POST /api/invitations/:token/accept).
    return await sendTokenResponse(user, 201, res, 'Account created successfully');
  } catch (error) {
    next(error);
  }
};

export const login = async (req, res, next) => {
  try {
    const { email, password } = req.body;

    // Check if user exists & fetch password
    const user = await User.findOne({ email }).select('+password');
    if (!user) {
      return next(new AppError('Invalid email or password', 401));
    }

    // Verify password
    const isMatch = await user.comparePassword(password);
    if (!isMatch) {
      return next(new AppError('Invalid email or password', 401));
    }

    return await finishLogin(user, 200, res, 'Logged in successfully');
  } catch (error) {
    next(error);
  }
};

export const logout = async (req, res) => {
  // End this device's session too, so a copied cookie stops working
  try {
    const decoded = req.cookies?.token ? jwt.verify(req.cookies.token, getJwtSecret()) : null;
    if (decoded?.jti) await revokeSessionByJti(decoded.jti);
  } catch {
    /* an old or broken cookie: just clear it */
  }
  return clearTokenResponse(res, 'Successfully logged out');
};

export const getMe = async (req, res, next) => {
  try {
    // Learn the person's time zone from the browser (for the 08:00 daily summary)
    const tz = resolveTimeZone(req.headers['x-timezone']);
    if (req.headers['x-timezone'] && tz !== 'UTC' && tz !== req.user.timeZone) {
      await User.updateOne({ _id: req.user._id }, { $set: { timeZone: tz } });
      req.user.timeZone = tz;
    }
    return sendSuccess(res, 200, 'Current user profile retrieved', { user: req.user });
  } catch (error) {
    next(error);
  }
};

const FORGOT_ANSWER = 'If that email has an account, we have sent a message with the next steps.';

// Always the same quick answer. The lookup and the email happen AFTER the answer is sent,
// so neither the words nor the timing show whether an account exists.
export const forgotPassword = (req, res) => {
  const email = req.body.email;
  sendSuccess(res, 200, FORGOT_ANSWER, null);
  setImmediate(async () => {
    try {
      const user = await User.findOne({ email }).select('+password');
      if (!user || user.isSuperAdmin) return;
      if (!user.password) {
        sendGoogleOnlyEmail(user);
        return;
      }
      sendPasswordResetEmail(user, await createAuthToken(user._id, 'password_reset'));
    } catch (err) {
      console.error('[auth] forgot-password failed:', err.message);
    }
  });
};

export const resetPassword = async (req, res, next) => {
  try {
    const { token, password } = req.body;
    const record = await consumeAuthToken(token, 'password_reset');
    if (!record) {
      return next(new AppError('This link is not valid or has expired. Please ask for a new one.', 400));
    }
    const user = await User.findById(record.userId).select('+password');
    if (!user || user.isSuperAdmin) {
      return next(new AppError('This link is not valid or has expired. Please ask for a new one.', 400));
    }
    user.password = password; // hashed by the model; also ends every older login
    user.emailVerified = true; // the link came from their inbox, so the address is proven
    await user.save();
    await revokeAuthTokens(user._id); // no other secret link keeps working
    await revokeOtherSessions(user._id); // every device is signed out
    sendPasswordChangedEmail(user);
    return sendSuccess(res, 200, 'Your password was changed. Please log in with the new one.', null);
  } catch (error) {
    next(error);
  }
};

export const verifyEmail = async (req, res, next) => {
  try {
    const record = await consumeAuthToken(req.body.token, 'email_verify');
    if (!record) {
      return next(new AppError('This link is not valid or has expired. Please ask for a new one.', 400));
    }
    await User.updateOne({ _id: record.userId }, { $set: { emailVerified: true } });
    return sendSuccess(res, 200, 'Your email is confirmed. Thank you!', null);
  } catch (error) {
    next(error);
  }
};

export const resendVerification = async (req, res, next) => {
  try {
    if (req.user.emailVerified) {
      return sendSuccess(res, 200, 'Your email is already confirmed.', { alreadyVerified: true });
    }
    sendVerifyEmail(req.user, await createAuthToken(req.user._id, 'email_verify'));
    return sendSuccess(res, 200, 'We sent a new confirmation email. Please check your inbox.', { alreadyVerified: false });
  } catch (error) {
    next(error);
  }
};
