import mongoose from 'mongoose';

const userBadgeSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    workspaceId: { type: mongoose.Schema.Types.ObjectId, ref: 'Workspace', required: true },
    code: { type: String, required: true },
    earnedAt: { type: Date, default: Date.now },
  },
  { timestamps: false }
);
// A badge is earned once per person and workspace
userBadgeSchema.index({ userId: 1, workspaceId: 1, code: 1 }, { unique: true });
userBadgeSchema.index({ workspaceId: 1 });

export const UserBadge = mongoose.model('UserBadge', userBadgeSchema);
