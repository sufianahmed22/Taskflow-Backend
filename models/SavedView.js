import mongoose from 'mongoose';

// A person's own saved filter on the Tasks page (private to them, inside one workspace)
const savedViewSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    workspaceId: { type: mongoose.Schema.Types.ObjectId, ref: 'Workspace', required: true },
    name: { type: String, required: true, trim: true, minlength: 1, maxlength: 60 },
    filters: { type: mongoose.Schema.Types.Mixed, default: {} },
  },
  { timestamps: true }
);
savedViewSchema.index({ workspaceId: 1, userId: 1, createdAt: 1 });

export const SavedView = mongoose.model('SavedView', savedViewSchema);
