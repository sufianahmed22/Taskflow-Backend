import { Router } from 'express';
import { getAdminOverview, getAdminAnalytics } from '../controllers/adminController.js';
import { listFeedback } from '../controllers/feedbackController.js';
import { reportLimiter } from '../middleware/emailLimiters.js';
import { protect } from '../middleware/authMiddleware.js';

const router = Router();

// Protect all admin routes
router.use(protect);

router.get('/overview', getAdminOverview);
router.get('/analytics', reportLimiter, getAdminAnalytics);
router.get('/feedback', reportLimiter, listFeedback);

export default router;
