import mongoose from 'mongoose';

// One personal calendar link per person. Only a SHA-256 fingerprint of the secret is stored.
const calendarFeedSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    secretHash: { type: String, required: true, unique: true },
    lastUsedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

export const CalendarFeed = mongoose.model('CalendarFeed', calendarFeedSchema);
