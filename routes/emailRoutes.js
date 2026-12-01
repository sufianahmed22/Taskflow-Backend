import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { unsubscribe } from '../controllers/emailController.js';

const router = Router();
const limiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many requests. Please wait a while and try again.' },
});

router.post('/unsubscribe', limiter, unsubscribe);

export default router;
