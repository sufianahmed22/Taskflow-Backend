import mongoose from 'mongoose';

// Two-step sign-in settings, kept apart from User so they can never leak with a profile.
const twoFactorSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    secretEnc: { type: String, required: true }, // encrypted (AES-256-GCM), see utils/secretBox.js
    enabled: { type: Boolean, default: false },
    recoveryHashes: [{ type: String }], // SHA-256 of each unused one-time code
    lastStep: { type: Number, default: 0 }, // last 30-second step accepted, so a code works only once
    enabledAt: { type: Date, default: null },
  },
  { timestamps: true }
);

export const TwoFactor = mongoose.model('TwoFactor', twoFactorSchema);
