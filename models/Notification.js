import mongoose from 'mongoose';
import { NOTIFICATION_TYPES } from '../utils/constants.js';
import { fireNotificationCreated } from '../utils/notificationHooks.js';

// What the notification is about (decides which email choice applies). `type` stays as before.
export const NOTIFICATION_KINDS = [
  'assigned', 'review_requested', 'review_result', 'flag_raised', 'flag_answered', 'flag_escalated',
  'comment', 'mention', 'invitation', 'points', 'self_action', 'unblocked', 'other',
];

const notificationSchema = new mongoose.Schema(
  {
    recipientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Recipient ID is required'],
      index: true,
    },
    senderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    taskId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Task',
      default: null,
    },
    workspaceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Workspace',
      required: [true, 'Workspace ID is required'],
      index: true,
    },
    type: {
      type: String,
      required: [true, 'Notification type is required'],
      enum: {
        values: Object.values(NOTIFICATION_TYPES),
        message: '{VALUE} is not a valid notification type',
      },
    },
    title: {
      type: String,
      required: [true, 'Title is required'],
      trim: true,
    },
    message: {
      type: String,
      required: [true, 'Message is required'],
      trim: true,
    },
    resourceType: {
      type: String,
      enum: ['task', 'project', 'workspace', 'comment'],
      default: 'task',
    },
    resourceId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
    },
    kind: { type: String, enum: NOTIFICATION_KINDS, default: undefined },
    // Email progress: none -> pending_instant | pending_digest -> sent | skipped | failed
    emailState: {
      type: String,
      enum: ['none', 'pending_instant', 'pending_digest', 'sent', 'skipped', 'failed'],
      default: 'none',
    },
    emailedAt: { type: Date, default: null },
    readAt: {
      type: Date,
      default: null,
      index: true,
    },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
  }
);

notificationSchema.index({ recipientId: 1, readAt: 1, createdAt: -1 });
notificationSchema.index({ emailState: 1, createdAt: 1 });

// ONE place that sees every new notification, so email never depends on which controller made it
notificationSchema.pre('save', function () {
  this.$locals.wasNew = this.isNew;
});
notificationSchema.post('save', function (doc) {
  if (doc.$locals?.wasNew) fireNotificationCreated(doc);
});

// Notifications created with only a taskId (reviews, penalties, blockers) still get a usable
// resourceType/resourceId so the client can deep-link to the task.
notificationSchema.pre('validate', function () {
  if (this.taskId && !this.resourceId) {
    this.resourceType = 'task';
    this.resourceId = this.taskId;
  }
});

export const Notification = mongoose.model('Notification', notificationSchema);
