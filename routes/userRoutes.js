import { Router } from 'express';
import {
  updateProfile,
  updatePassword,
  getNotificationPreferences,
  updateNotificationPreferences,
  getWeeklySummary,
  setWeeklySummary,
} from '../controllers/userController.js';
import { setLeaderboardOptOut } from '../controllers/leaderboardController.js';
import { getMyCalendar, createMyCalendar, deleteMyCalendar } from '../controllers/calendarController.js';
import { protect } from '../middleware/authMiddleware.js';
import {
  validateBody,
  updateProfileSchema,
  updatePasswordSchema,
  updateNotificationPrefsSchema,
  leaderboardOptOutSchema,
  weeklySummarySchema,
} from '../utils/validators.js';

const router = Router();

router.use(protect);

router.patch('/me', validateBody(updateProfileSchema), updateProfile);
router.patch('/me/password', validateBody(updatePasswordSchema), updatePassword);
router.get('/me/notification-preferences', getNotificationPreferences);
router.patch('/me/notification-preferences', validateBody(updateNotificationPrefsSchema), updateNotificationPreferences);

router.get('/me/weekly-summary', getWeeklySummary);
router.patch('/me/weekly-summary', validateBody(weeklySummarySchema), setWeeklySummary);
router.patch('/me/leaderboard', validateBody(leaderboardOptOutSchema), setLeaderboardOptOut);
router.get('/me/calendar', getMyCalendar);
router.post('/me/calendar', createMyCalendar);
router.delete('/me/calendar', deleteMyCalendar);

export default router;
