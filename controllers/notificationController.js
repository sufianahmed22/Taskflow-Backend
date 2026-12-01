import mongoose from 'mongoose';
import { Notification } from '../models/Notification.js';
import { PushSubscription } from '../models/PushSubscription.js';
import { AppError } from '../utils/appError.js';
import { sendSuccess } from '../utils/apiResponse.js';

// 1. Get user notifications (scoped to authenticated recipient)
export const getNotifications = async (req, res, next) => {
  try {
    const recipientId = req.user._id;
    const { workspaceId, unreadOnly } = req.query;

    const filter = { recipientId };
    if (workspaceId && mongoose.Types.ObjectId.isValid(workspaceId)) {
      filter.workspaceId = workspaceId;
    }
    if (unreadOnly === 'true') {
      filter.readAt = null;
    }

    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20));
    const skip = (page - 1) * limit;

    const total = await Notification.countDocuments(filter);
    const notifications = await Notification.find(filter)
      .populate('workspaceId', 'name slug')
      .sort({ readAt: 1, createdAt: -1 })
      .skip(skip)
      .limit(limit);

    const unreadCount = await Notification.countDocuments({
      recipientId,
      readAt: null,
      ...(filter.workspaceId ? { workspaceId: filter.workspaceId } : {}),
    });

    return sendSuccess(res, 200, 'Notifications retrieved successfully', {
      notifications,
      unreadCount,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1,
      },
    });
  } catch (error) {
    next(error);
  }
};

// 2. Get unread notification count
export const getUnreadCount = async (req, res, next) => {
  try {
    const recipientId = req.user._id;
    const { workspaceId } = req.query;

    const filter = { recipientId, readAt: null };
    if (workspaceId && mongoose.Types.ObjectId.isValid(workspaceId)) {
      filter.workspaceId = workspaceId;
    }

    const unreadCount = await Notification.countDocuments(filter);

    return sendSuccess(res, 200, 'Unread notification count retrieved', {
      unreadCount,
    });
  } catch (error) {
    next(error);
  }
};

// 3. Mark single notification as read
export const markAsRead = async (req, res, next) => {
  try {
    const { notificationId } = req.params;

    if (!notificationId || !mongoose.Types.ObjectId.isValid(notificationId)) {
      return next(new AppError('A valid Notification ID is required', 400));
    }

    const notification = await Notification.findOne({
      _id: notificationId,
      recipientId: req.user._id,
    });

    if (!notification) {
      return next(new AppError('Notification not found', 404));
    }

    if (!notification.readAt) {
      notification.readAt = new Date();
      await notification.save();
    }

    return sendSuccess(res, 200, 'Notification marked as read', {
      notification,
    });
  } catch (error) {
    next(error);
  }
};

// 4. Mark all notifications as read
export const markAllAsRead = async (req, res, next) => {
  try {
    const recipientId = req.user._id;
    const { workspaceId } = req.body;

    const filter = { recipientId, readAt: null };
    if (workspaceId && mongoose.Types.ObjectId.isValid(workspaceId)) {
      filter.workspaceId = workspaceId;
    }

    const result = await Notification.updateMany(filter, {
      $set: { readAt: new Date() },
    });

    return sendSuccess(res, 200, 'All notifications marked as read', {
      updatedCount: result.modifiedCount,
    });
  } catch (error) {
    next(error);
  }
};

// 5. Delete notification
export const deleteNotification = async (req, res, next) => {
  try {
    const { notificationId } = req.params;

    if (!notificationId || !mongoose.Types.ObjectId.isValid(notificationId)) {
      return next(new AppError('A valid Notification ID is required', 400));
    }

    const deleted = await Notification.findOneAndDelete({
      _id: notificationId,
      recipientId: req.user._id,
    });

    if (!deleted) {
      return next(new AppError('Notification not found', 404));
    }

    return sendSuccess(res, 200, 'Notification deleted successfully', null);
  } catch (error) {
    next(error);
  }
};

// 6. Subscribe to Web Push Notifications
export const subscribePush = async (req, res, next) => {
  try {
    const { subscription } = req.body;
    if (!subscription || !subscription.endpoint || !subscription.keys) {
      return next(new AppError('A valid PushSubscription object is required', 400));
    }

    const { endpoint, keys } = subscription;

    const pushSub = await PushSubscription.findOneAndUpdate(
      { endpoint },
      {
        userId: req.user._id,
        endpoint,
        keys: {
          p256dh: keys.p256dh,
          auth: keys.auth,
        },
      },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    );

    return sendSuccess(res, 201, 'Push notification subscription registered successfully', {
      subscriptionId: pushSub._id,
    });
  } catch (error) {
    next(error);
  }
};

// 7. Unsubscribe from Web Push Notifications
export const unsubscribePush = async (req, res, next) => {
  try {
    const { endpoint } = req.body;
    if (!endpoint) {
      return next(new AppError('Push endpoint is required to unsubscribe', 400));
    }

    await PushSubscription.findOneAndDelete({
      endpoint,
      userId: req.user._id,
    });

    return sendSuccess(res, 200, 'Unsubscribed from push notifications', null);
  } catch (error) {
    next(error);
  }
};
