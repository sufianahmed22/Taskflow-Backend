import { Router } from 'express';
import {
  getNotifications,
  getUnreadCount,
  markAsRead,
  markAllAsRead,
  deleteNotification,
  subscribePush,
  unsubscribePush,
} from '../controllers/notificationController.js';
import { protect } from '../middleware/authMiddleware.js';

const router = Router();

router.use(protect);

router.route('/').get(getNotifications);
router.route('/unread-count').get(getUnreadCount);
router.route('/read-all').patch(markAllAsRead);

// Web Push endpoints
router.route('/push-subscribe').post(subscribePush);
router.route('/push-unsubscribe').post(unsubscribePush);

router.route('/:notificationId/read').patch(markAsRead);
router.route('/:notificationId').delete(deleteNotification);

export default router;
