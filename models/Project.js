import mongoose from 'mongoose';
import { PROJECT_STATUS } from '../utils/constants.js';

const projectSchema = new mongoose.Schema(
  {
    workspaceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Workspace',
      required: [true, 'Workspace ID is required'],
      index: true,
    },
    name: {
      type: String,
      required: [true, 'Please provide a project name'],
      trim: true,
      maxlength: [100, 'Project name cannot exceed 100 characters'],
    },
    description: {
      type: String,
      default: '',
      maxlength: [1000, 'Description cannot exceed 1000 characters'],
    },
    status: {
      type: String,
      enum: {
        values: Object.values(PROJECT_STATUS),
        message: '{VALUE} is not a valid project status',
      },
      default: PROJECT_STATUS.PLANNING,
      index: true,
    },
    color: {
      type: String,
      default: '#6366f1', // Indigo
      match: [/^#([0-9a-f]{3}|[0-9a-f]{6})$/i, 'Please provide a valid hex color code'],
    },
    startDate: {
      type: Date,
      default: null,
    },
    dueDate: {
      type: Date,
      default: null,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Project creator is required'],
    },
    supervisorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true,
    },
    // People added to the project team by the Owner, an Admin or the supervisor (the supervisor is always
    // shown as part of the team and is not stored here). Old projects simply have an empty list.
    memberIds: {
      type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
      default: [],
      validate: {
        validator: (v) => v.length <= 100,
        message: 'A project team can have at most 100 people',
      },
    },
    // Start / finish of the work. All optional: older projects simply do not have them.
    startedAt: { type: Date, default: null },
    startedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    completedAt: { type: Date, default: null },
    completedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    // What the status was before the project was archived, so bringing it back keeps it
    statusBeforeArchive: { type: String, default: null },
    isArchived: {
      type: Boolean,
      default: false,
      index: true,
    },
    archivedAt: {
      type: Date,
      default: null,
      index: true,
    },
  },
  {
    timestamps: true,
  }
);

// Compound index for querying active projects in a workspace
projectSchema.index({ workspaceId: 1, isArchived: 1, createdAt: -1 });

export const Project = mongoose.model('Project', projectSchema);
