import { Router } from 'express';
import { createFeedback } from '../controllers/feedbackController.js';
import { protect } from '../middleware/authMiddleware.js';
import { feedbackLimiter } from '../middleware/emailLimiters.js';
import { validateBody, createFeedbackSchema } from '../utils/validators.js';

const router = Router();
router.post('/', protect, feedbackLimiter, validateBody(createFeedbackSchema), createFeedback);
export default router;
