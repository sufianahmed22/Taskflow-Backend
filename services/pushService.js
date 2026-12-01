import webpush from 'web-push';
import { PushSubscription } from '../models/PushSubscription.js';

let isVapidConfigured = false;

export const initWebPush = () => {
  const publicKey = process.env.VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT || 'mailto:admin@taskflow.dev';

  if (publicKey && privateKey) {
    try {
      webpush.setVapidDetails(subject, publicKey, privateKey);
      isVapidConfigured = true;
      console.log('✅ Web Push (VAPID) service initialized successfully');
    } catch (err) {
      console.warn('⚠️ Web Push (VAPID) initialization error:', err.message);
    }
  } else {
    console.log('ℹ️ Web Push VAPID keys not provided in environment; push service running in standby');
  }
};

// Initialize on module load
initWebPush();

/**
 * Send a web push notification to all active devices of a target user.
 * @param {string|ObjectId} userId
 * @param {Object} notificationData { title, body, icon, url, tag }
 */
export const sendPushNotification = async (userId, notificationData = {}) => {
  // Late-init safety net in case env vars became available after module load
  if (!isVapidConfigured && process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    initWebPush();
  }
  if (!isVapidConfigured || !userId) {
    return { sent: 0, failed: 0 };
  }

  try {
    const subscriptions = await PushSubscription.find({ userId });
    if (!subscriptions || subscriptions.length === 0) {
      return { sent: 0, failed: 0 };
    }

    const payload = JSON.stringify({
      title: notificationData.title || 'TaskFlow Notification',
      body: notificationData.body || 'You have an update in your workspace.',
      icon: notificationData.icon || '/favicon.svg',
      badge: notificationData.badge || '/favicon.svg',
      data: {
        url: notificationData.url || '/dashboard',
        ...notificationData.data,
      },
    });

    let sent = 0;
    let failed = 0;

    await Promise.all(
      subscriptions.map(async (sub) => {
        try {
          await webpush.sendNotification(
            {
              endpoint: sub.endpoint,
              keys: sub.keys,
            },
            payload
          );
          sent++;
        } catch (pushErr) {
          failed++;
          // 404 or 410 indicates subscription has expired or user revoked browser permission
          if (pushErr.statusCode === 404 || pushErr.statusCode === 410) {
            await PushSubscription.findByIdAndDelete(sub._id).catch(() => {});
          } else {
            console.warn('Web push delivery warning:', pushErr.message);
          }
        }
      })
    );

    return { sent, failed };
  } catch (err) {
    console.error('Error in sendPushNotification:', err);
    return { sent: 0, failed: 0 };
  }
};

export default {
  initWebPush,
  sendPushNotification,
};
