import mongoose from 'mongoose';

// A note someone sent through the feedback button. Only what they typed is stored, plus the page path if they ticked the box.
const feedbackSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    workspaceId: { type: mongoose.Schema.Types.ObjectId, ref: 'Workspace', default: null },
    kind: { type: String, enum: ['idea', 'problem', 'other'], required: true },
    note: { type: String, required: true, trim: true, minlength: 10, maxlength: 2000 },
    pagePath: { type: String, default: '', maxlength: 200 },
  },
  { timestamps: true }
);
feedbackSchema.index({ createdAt: -1 });
feedbackSchema.index({ kind: 1, createdAt: -1 });

export const Feedback = mongoose.model('Feedback', feedbackSchema);
