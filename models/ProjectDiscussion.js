import mongoose from 'mongoose';

const projectDiscussionSchema = new mongoose.Schema(
  {
    projectId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Project',
      required: [true, 'Project ID is required'],
      index: true,
    },
    workspaceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Workspace',
      required: [true, 'Workspace ID is required'],
      index: true,
    },
    authorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Author is required'],
    },
    mentions: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    content: {
      type: String,
      required: [true, 'Discussion message cannot be empty'],
      trim: true,
      maxlength: [3000, 'Message cannot exceed 3000 characters'],
    },
  },
  {
    timestamps: true,
  }
);

projectDiscussionSchema.index({ projectId: 1, createdAt: 1 });

export const ProjectDiscussion = mongoose.model(
  'ProjectDiscussion',
  projectDiscussionSchema
);
