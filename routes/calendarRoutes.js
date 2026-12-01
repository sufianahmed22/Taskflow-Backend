import { Router } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { serveCalendar } from '../controllers/calendarController.js';

const router = Router();
const common = { standardHeaders: true, legacyHeaders: false, message: 'Too many requests. Please wait a while.' };

// Calendar apps ask now and then: plenty for them, little for anyone trying many guesses
const perAddress = rateLimit({ ...common, windowMs: 60 * 60 * 1000, max: 120, keyGenerator: (req) => ipKeyGenerator(req.ip) });
const wrongGuesses = rateLimit({ ...common, windowMs: 60 * 60 * 1000, max: 20, skipSuccessfulRequests: true, keyGenerator: (req) => `bad:${ipKeyGenerator(req.ip)}` });

router.get('/:secret', wrongGuesses, perAddress, serveCalendar);
export default router;
