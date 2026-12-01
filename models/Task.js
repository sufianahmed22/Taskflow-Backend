import mongoose from 'mongoose';
import { TASK_STATUS, TASK_PRIORITY } from '../utils/constants.js';

const subtaskSchema = new mongoose.Schema({
  title: {
    type: String,
    required: true,
    trim: true,
    maxlength: 200,
  },
  completed: {
    type: Boolean,
    default: false,
  },
});

const taskSchema = new mongoose.Schema(
  {
    workspaceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Workspace',
      required: [true, 'Workspace ID is required'],
      index: true,
    },
    projectId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Project',
      required: [true, 'Project ID is required'],
      index: true,
    },
    title: {
      type: String,
      required: [true, 'Please provide a task title'],
      trim: true,
      maxlength: [200, 'Title cannot exceed 200 characters'],
    },
    description: {
      type: String,
      default: '',
    },
    status: {
      type: String,
      enum: {
        values: Object.values(TASK_STATUS),
        message: '{VALUE} is not a valid task status',
      },
      default: TASK_STATUS.TODO,
      index: true,
    },
    priority: {
      type: String,
      enum: {
        values: Object.values(TASK_PRIORITY),
        message: '{VALUE} is not a valid task priority',
      },
      default: TASK_PRIORITY.MEDIUM,
      index: true,
    },
    assigneeIds: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
      },
    ],
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Task creator is required'],
    },
    dueDate: {
      type: Date,
      default: null,
      index: true,
    },
    position: {
      type: Number,
      default: 0,
    },
    labels: [
      {
        type: String,
        trim: true,
        lowercase: true,
      },
    ],
    subtasks: [subtaskSchema],
    // How many files are attached (kept in step by the attachment endpoints; lets cards show a paperclip)
    attachmentCount: { type: Number, default: 0, min: 0 },
    // Tasks that must be done first (same project, at most 10, never itself, never a circle)
    blockedBy: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Task' }], default: [] },
    // Finished tasks can be put away from the board (they stay in reports)
    archivedAt: { type: Date, default: null },
    // Repeating tasks. The first task of a series holds `recurrence`; its copies hold the other two fields.
    recurrence: {
      type: new mongoose.Schema(
        {
          frequency: { type: String, enum: ['daily', 'weekly', 'monthly', 'yearly'], required: true },
          interval: { type: Number, default: 1, min: 1, max: 30 },
          weekdays: [{ type: Number, min: 0, max: 6 }],
          dayOfMonth: { type: Number, min: 1, max: 31 },
          startDate: { type: String, required: true }, // local calendar date "YYYY-MM-DD"
          endDate: { type: String },
          time: { type: String, default: '08:00' },
          dueInDays: { type: Number, min: 0, max: 60 },
          timeZone: { type: String, default: 'UTC' },
          active: { type: Boolean, default: true },
          nextRunAt: { type: Date, default: null },
        },
        { _id: false }
      ),
      default: undefined,
    },
    recurrenceParentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Task', default: undefined },
    occurrenceDate: { type: String, default: undefined },
    // 24-Hour Daily Task & Points System
    isDailyTask: {
      type: Boolean,
      default: false,
      index: true,
    },
    dailyDeadline: {
      type: Date,
      default: null,
    },
    penalizedAt: {
      type: Date,
      default: null,
    },
    // Time Tracking Engine
    totalDurationSeconds: {
      type: Number,
      default: 0,
    },
    activeTimers: [
      {
        userId: {
          type: mongoose.Schema.Types.ObjectId,
          ref: 'User',
        },
        startedAt: {
          type: Date,
          default: Date.now,
        },
      },
    ],
    timeLogs: [
      {
        userId: {
          type: mongoose.Schema.Types.ObjectId,
          ref: 'User',
        },
        startedAt: {
          type: Date,
          default: Date.now,
        },
        endedAt: {
          type: Date,
          default: Date.now,
        },
        durationSeconds: {
          type: Number,
          default: 0,
        },
      },
    ],
    // Project Supervisor Review Workflow
    reviewStatus: {
      type: String,
      enum: ['none', 'pending_review', 'passed', 'rejected'],
      default: 'none',
      index: true,
    },
    supervisorNote: {
      type: String,
      default: '',
    },
    // Set the first time a review pass awards points, so a task can never pay out twice
    // When the task was last finished (set automatically when it enters "done")
    completedAt: { type: Date, default: null },
    pointsAwardedAt: {
      type: Date,
      default: null,
    },
    rejectionHistory: [
      {
        supervisorId: {
          type: mongoose.Schema.Types.ObjectId,
          ref: 'User',
        },
        note: {
          type: String,
          required: true,
        },
        date: {
          type: Date,
          default: Date.now,
        },
      },
    ],
    // Problem Flagging & Escalation System
    isFlagged: {
      type: Boolean,
      default: false,
      index: true,
    },
    activeProblemFlagId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ProblemFlag',
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

// Compound indexes for the board, Search, Filtering, and Sorting (Milestone 9)
taskSchema.index({ projectId: 1, status: 1, position: 1 });
taskSchema.index({ workspaceId: 1, dueDate: 1 });
taskSchema.index({ workspaceId: 1, status: 1, priority: 1, createdAt: -1 });
taskSchema.index({ workspaceId: 1, labels: 1 });
taskSchema.index({ blockedBy: 1 }, { sparse: true });
// One copy per series and date, ever (sparse: ordinary tasks are not in this index)
taskSchema.index({ recurrenceParentId: 1, occurrenceDate: 1 }, { unique: true, sparse: true });
taskSchema.index({ 'recurrence.active': 1, 'recurrence.nextRunAt': 1 }, { sparse: true });

// Remember when a task was finished (and forget it when the task is opened again)
taskSchema.pre('save', function setCompletedAt() {
  if (this.isNew || this.isModified('status')) {
    if (this.status === 'done') {
      if (!this.completedAt) this.completedAt = new Date();
    } else {
      this.completedAt = null;
    }
  }
});

export const Task = mongoose.model('Task', taskSchema);
