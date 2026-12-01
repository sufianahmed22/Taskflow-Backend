import mongoose from 'mongoose';

// One signed-in device. The login token carries the `jti`; "sign out" marks the session revoked.
const sessionSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    jti: { type: String, required: true, unique: true },
    deviceLabel: { type: String, default: 'Unknown device', maxlength: 80 },
    ipHint: { type: String, default: '', maxlength: 40 },
    lastSeenAt: { type: Date, default: Date.now },
    revokedAt: { type: Date, default: null },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);
// Old sessions disappear by themselves once the login would have expired anyway
sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const Session = mongoose.model('Session', sessionSchema);
