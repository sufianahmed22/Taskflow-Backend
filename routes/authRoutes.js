import { Router } from 'express';
import {
  register, login, logout, getMe, googleAuth,
  forgotPassword, resetPassword, verifyEmail, resendVerification,
} from '../controllers/authController.js';
import {
  forgotPasswordIpLimiter, forgotPasswordEmailLimiter, resendVerificationLimiter,
} from '../middleware/emailLimiters.js';
import {
  getSessions, deleteSession, revokeOthers, getTwoFactor, setupTwoFactor, enableTwoFactor,
  disableTwoFactor, newRecoveryCodes, verifyLogin, codeSchema, disableSchema, verifySchema,
} from '../controllers/securityController.js';
import { securityLimiter } from '../middleware/emailLimiters.js';
import { protect } from '../middleware/authMiddleware.js';
import {
  validateBody, registerSchema, loginSchema, googleAuthSchema,
  forgotPasswordSchema, resetPasswordSchema, verifyEmailSchema,
} from '../utils/validators.js';

const router = Router();

router.post('/register', validateBody(registerSchema), register);
router.post('/login', validateBody(loginSchema), login);
router.post('/google', validateBody(googleAuthSchema), googleAuth);
router.post('/forgot-password', forgotPasswordIpLimiter, forgotPasswordEmailLimiter, validateBody(forgotPasswordSchema), forgotPassword);
router.post('/reset-password', validateBody(resetPasswordSchema), resetPassword);
router.post('/verify-email', validateBody(verifyEmailSchema), verifyEmail);
router.post('/resend-verification', protect, resendVerificationLimiter, resendVerification);
router.post('/logout', logout);

// Devices and two-step sign-in
router.get('/sessions', protect, getSessions);
router.post('/sessions/revoke-others', protect, securityLimiter, revokeOthers);
router.delete('/sessions/:id', protect, securityLimiter, deleteSession);
router.get('/2fa', protect, getTwoFactor);
router.post('/2fa/setup', protect, securityLimiter, setupTwoFactor);
router.post('/2fa/enable', protect, securityLimiter, validateBody(codeSchema), enableTwoFactor);
router.post('/2fa/disable', protect, securityLimiter, validateBody(disableSchema), disableTwoFactor);
router.post('/2fa/recovery-codes', protect, securityLimiter, validateBody(codeSchema), newRecoveryCodes);
router.post('/2fa/verify', validateBody(verifySchema), verifyLogin);
router.get('/me', protect, getMe);

export default router;
