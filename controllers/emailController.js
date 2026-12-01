import { User } from '../models/User.js';
import { AppError } from '../utils/appError.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { verifyUnsubscribe } from '../services/emailUnsubscribe.js';

// POST /api/email/unsubscribe?u=..&c=..&sig=..   (also accepts the same three values in a JSON body)
// Works for mail programs' one-click button (form body, no login) and for our own page.
export const unsubscribe = async (req, res, next) => {
  try {
    const src = { ...(typeof req.body === 'object' && req.body ? req.body : {}), ...req.query };
    const { u, c, sig } = src;
    if (!verifyUnsubscribe(u, c, sig)) {
      return next(new AppError('This link is not valid. Use Settings > Emails inside TaskFlow instead.', 400));
    }
    if (c === 'weekly') await User.updateOne({ _id: u }, { $set: { weeklySummary: false } });
    else await User.updateOne({ _id: u }, { $set: { [`notificationPrefs.${c}`]: 'off' } });
    return sendSuccess(res, 200, 'Done. You will not get these emails any more.', { category: c });
  } catch (error) {
    next(error);
  }
};
