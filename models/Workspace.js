import mongoose from 'mongoose';

const workspaceSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Please provide a workspace name'],
      trim: true,
      maxlength: [50, 'Workspace name cannot exceed 50 characters'],
    },
    slug: {
      type: String,
      required: [true, 'Workspace slug is required'],
      unique: true,
      lowercase: true,
      trim: true,
    },
    description: {
      type: String,
      default: '',
      maxlength: [500, 'Description cannot exceed 500 characters'],
    },
    // How many points the workspace gives and takes (Owner can change these)
    pointRules: {
      reviewPoints: { type: Number, default: 15, min: 0, max: 100 },
      penaltyPoints: { type: Number, default: 10, min: 0, max: 100 },
      penaltyEnabled: { type: Boolean, default: true },
    },
    // How many open tasks one person should have at most (Owner can change it)
    workloadLimit: { type: Number, default: 10, min: 1, max: 100 },
    // Week (Monday date) for which the Owner summary email was already claimed
    lastSummaryWeek: { type: String, default: '' },
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Workspace must have an owner'],
      index: true,
    },
  },
  {
    timestamps: true,
  }
);

export const Workspace = mongoose.model('Workspace', workspaceSchema);
