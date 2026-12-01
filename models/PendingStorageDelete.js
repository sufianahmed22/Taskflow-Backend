import mongoose from 'mongoose';

// Files that must be removed from storage but could not be yet (storage was down, for example).
// The cleanup job keeps trying with growing waits, so nothing is left behind forever.
const schema = new mongoose.Schema(
  {
    storageKey: { type: String, required: true, unique: true },
    attempts: { type: Number, default: 0 },
    nextAttemptAt: { type: Date, default: () => new Date(), index: true },
    lastError: { type: String, default: '' },
    gaveUp: { type: Boolean, default: false },
  },
  { timestamps: true }
);

export const PendingStorageDelete = mongoose.model('PendingStorageDelete', schema);
