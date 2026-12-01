import { Router } from 'express';
import {
  answerProblemAsSupervisor,
  escalateProblemToOwner,
  answerProblemAsOwner,
  resolveProblemFlag,
} from '../controllers/problemFlagController.js';
import { protect } from '../middleware/authMiddleware.js';

const router = Router();

router.use(protect);

// 1. Supervisor answers problem
router.post('/:flagId/supervisor-answer', answerProblemAsSupervisor);

// 2. Supervisor escalates to owner
router.post('/:flagId/escalate', escalateProblemToOwner);

// 3. Owner answers escalated problem
router.post('/:flagId/owner-answer', answerProblemAsOwner);

// 4. Resolve problem flag
router.patch('/:flagId/resolve', resolveProblemFlag);

export default router;
