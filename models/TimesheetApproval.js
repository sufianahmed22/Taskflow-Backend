import mongoose from 'mongoose';

// One row per person, workspace and week (weekStart = the Monday, "YYYY-MM-DD").
// No row means the week was never sent in. Approved weeks are locked.
const timesheetApprovalSchema = new mongoose.Schema(
  {
    workspaceId: { type: mongoose.Schema.Types.ObjectId, ref: 'Workspace', required: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    weekStart: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    status: { type: String, enum: ['submitted', 'approved', 'rejected'], required: true },
    totalSeconds: { type: Number, default: 0, min: 0 },
    note: { type: String, default: '', maxlength: 500 },
    submittedAt: { type: Date, default: null },
    decidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    decidedAt: { type: Date, default: null },
  },
  { timestamps: true }
);
timesheetApprovalSchema.index({ workspaceId: 1, userId: 1, weekStart: 1 }, { unique: true });
timesheetApprovalSchema.index({ workspaceId: 1, status: 1, weekStart: -1 });

export const TimesheetApproval = mongoose.model('TimesheetApproval', timesheetApprovalSchema);
