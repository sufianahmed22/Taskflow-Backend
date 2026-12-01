import mongoose from 'mongoose';

// One line in a person's points history: why the score went up or down.
const pointsEntrySchema = new mongoose.Schema(
  {
    workspaceId: { type: mongoose.Schema.Types.ObjectId, ref: 'Workspace', required: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    delta: { type: Number, required: true },
    reason: { type: String, required: true, enum: ['task_approved', 'late_24h'] },
    taskId: { type: mongoose.Schema.Types.ObjectId, ref: 'Task', default: null },
    actorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    balanceAfter: { type: Number, default: null },
    // Stops the same award being written twice for the same task and person
    dedupeKey: { type: String, default: undefined },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

pointsEntrySchema.index({ userId: 1, createdAt: -1 });
pointsEntrySchema.index({ workspaceId: 1, createdAt: -1 });
pointsEntrySchema.index({ dedupeKey: 1 }, { unique: true, sparse: true });

export const PointsEntry = mongoose.model('PointsEntry', pointsEntrySchema);
