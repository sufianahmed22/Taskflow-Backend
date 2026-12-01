import mongoose from 'mongoose';

const problemFlagSchema = new mongoose.Schema(
  {
    taskId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Task',
      required: [true, 'Task ID is required'],
      index: true,
    },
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
    flaggedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'User who flagged the problem is required'],
    },
    reason: {
      type: String,
      required: [true, 'A reason for flagging the problem is required'],
      trim: true,
      maxlength: [2000, 'Reason cannot exceed 2000 characters'],
    },
    status: {
      type: String,
      enum: [
        'open',
        'supervisor_answered',
        'escalated_to_owner',
        'owner_answered',
        'resolved',
      ],
      default: 'open',
      index: true,
    },
    // Supervisor Guidance
    supervisorResponse: {
      type: String,
      default: '',
      trim: true,
      maxlength: [2000, 'Supervisor response cannot exceed 2000 characters'],
    },
    supervisorAnsweredBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    supervisorAnsweredAt: {
      type: Date,
      default: null,
    },
    isSupervisorVerified: {
      type: Boolean,
      default: false,
    },
    // Escalation to Workspace Owner
    escalatedToOwner: {
      type: Boolean,
      default: false,
      index: true,
    },
    escalationNote: {
      type: String,
      default: '',
      trim: true,
      maxlength: [2000, 'Escalation note cannot exceed 2000 characters'],
    },
    escalatedAt: {
      type: Date,
      default: null,
    },
    // Workspace Owner Resolution
    ownerResponse: {
      type: String,
      default: '',
      trim: true,
      maxlength: [2000, 'Owner response cannot exceed 2000 characters'],
    },
    ownerAnsweredBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    ownerAnsweredAt: {
      type: Date,
      default: null,
    },
    // Final Resolution
    resolvedAt: {
      type: Date,
      default: null,
    },
    resolvedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

problemFlagSchema.index({ taskId: 1, status: 1 });
problemFlagSchema.index({ projectId: 1, status: 1 });
problemFlagSchema.index({ workspaceId: 1, status: 1 });

export const ProblemFlag = mongoose.model('ProblemFlag', problemFlagSchema);
