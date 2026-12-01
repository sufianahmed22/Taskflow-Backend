import { Router } from 'express';
import {
  getInvitationByToken,
  acceptInvitationByToken,
} from '../controllers/invitationController.js';
import { protect } from '../middleware/authMiddleware.js';

const router = Router();

// Public: Get invite info by token (allows recipient to view workspace title before logging in)
router.get('/:token', getInvitationByToken);

// Protected: Join workspace using valid token
router.post('/:token/accept', protect, acceptInvitationByToken);

export default router;
