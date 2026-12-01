import mongoose from 'mongoose';

const attachmentSchema = new mongoose.Schema(
  {
    workspaceId: { type: mongoose.Schema.Types.ObjectId, ref: 'Workspace', required: true, index: true },
    projectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
    taskId: { type: mongoose.Schema.Types.ObjectId, ref: 'Task', required: true, index: true },
    uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    originalName: { type: String, required: true, trim: true, maxlength: 120 },
    mimeType: { type: String, required: true },
    size: { type: Number, required: true, min: 1 },
    // Where the bytes live in the storage provider. Never sent to the browser.
    storageKey: { type: String, required: true, select: false },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

attachmentSchema.index({ taskId: 1, createdAt: 1 });

export const Attachment = mongoose.model('Attachment', attachmentSchema);
