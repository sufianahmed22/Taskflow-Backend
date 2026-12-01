import { User } from '../models/User.js';
import { Workspace } from '../models/Workspace.js';
import { AppError } from '../utils/appError.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { sendTokenResponse } from '../utils/jwt.js';
import { resolveEmailPrefs, PREF_CATEGORIES } from '../utils/notificationPrefs.js';
import { sendPasswordChangedEmail } from '../services/authEmails.js';
import { isEmailConfigured } from '../services/emailService.js';

export const updateProfile = async (req, res, next) => {
  try {
    const { name, bio, avatar } = req.body;

    const filteredUpdates = {};
    if (name !== undefined) filteredUpdates.name = name;
    if (bio !== undefined) filteredUpdates.bio = bio;
    if (avatar !== undefined) filteredUpdates.avatar = avatar;

    const updatedUser = await User.findByIdAndUpdate(
      req.user._id,
      filteredUpdates,
      { new: true, runValidators: true }
    );

    return sendSuccess(res, 200, 'Profile updated successfully', { user: updatedUser });
  } catch (error) {
    next(error);
  }
};

export const updatePassword = async (req, res, next) => {
  try {
    const { currentPassword, newPassword } = req.body;

    // Get user with password field
    const user = await User.findById(req.user._id).select('+password');

    // Google-only accounts have no password to change
    if (!user.password) {
      return next(
        new AppError(
          'This account signs in with Google and has no password. Use "Continue with Google" to log in.',
          400
        )
      );
    }

    // Verify current password
    const isMatch = await user.comparePassword(currentPassword);
    if (!isMatch) {
      return next(new AppError('Your current password does not match', 400));
    }

    // Assign new password (triggers pre-save bcrypt hash)
    user.password = newPassword;
    await user.save();

    sendPasswordChangedEmail(user);
    return await sendTokenResponse(user, 200, res, 'Password updated successfully', { revokeOthers: true });
  } catch (error) {
    next(error);
  }
};

// Monday summary for Owners (on unless the Owner switched it off)
export const getWeeklySummary = async (req, res, next) => {
  try {
    const user = await User.findById(req.user._id).select('weeklySummary');
    const ownsWorkspace = Boolean(await Workspace.exists({ ownerId: req.user._id }));
    return sendSuccess(res, 200, 'Weekly summary choice retrieved', { enabled: user.weeklySummary !== false, ownsWorkspace, emailAvailable: isEmailConfigured() });
  } catch (error) { next(error); }
};

export const setWeeklySummary = async (req, res, next) => {
  try {
    await User.updateOne({ _id: req.user._id }, { $set: { weeklySummary: req.body.enabled } });
    return sendSuccess(res, 200, 'Weekly summary choice saved', { enabled: req.body.enabled });
  } catch (error) { next(error); }
};

export const getNotificationPreferences = async (req, res, next) => {
  try {
    const user = await User.findById(req.user._id);
    return sendSuccess(res, 200, 'Notification preferences retrieved', {
      preferences: resolveEmailPrefs(user),
      emailAvailable: isEmailConfigured(),
    });
  } catch (error) {
    next(error);
  }
};

export const updateNotificationPreferences = async (req, res, next) => {
  try {
    const updates = {};
    for (const key of PREF_CATEGORIES) {
      if (req.body[key] !== undefined) updates[`notificationPrefs.${key}`] = req.body[key];
    }
    await User.updateOne({ _id: req.user._id }, { $set: updates }, { runValidators: true });
    const user = await User.findById(req.user._id);
    return sendSuccess(res, 200, 'Notification preferences saved', {
      preferences: resolveEmailPrefs(user),
      emailAvailable: isEmailConfigured(),
    });
  } catch (error) {
    next(error);
  }
};
