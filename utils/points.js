import { User } from '../models/User.js';

// Atomically add/subtract points. The balance never drops below 0 and never "resets" to a default
// (the old `(user.points || 100)` treated a legitimate balance of 0 as "unset").
// Each write is a single atomic updateOne, so concurrent calls cannot lose updates.
// Returns the updated user document (re-read), or null if the user does not exist.
export const adjustPoints = async (userId, delta) => {
  if (delta > 0) {
    await User.updateOne({ _id: userId }, { $inc: { points: delta } });
  } else if (delta < 0) {
    const cost = -delta;
    // 1) Normal case: enough balance, subtract atomically.
    const res = await User.updateOne(
      { _id: userId, points: { $gte: cost } },
      { $inc: { points: delta } }
    );
    // 2) Not enough balance: clamp to 0 (only matches while the balance is still below the cost).
    if (!res.matchedCount) {
      await User.updateOne({ _id: userId, points: { $lt: cost } }, { $set: { points: 0 } });
    }
  }
  return User.findById(userId);
};
