import { Router } from 'express';
import { updateComment, deleteComment } from '../controllers/commentController.js';
import { protect } from '../middleware/authMiddleware.js';
import { validateBody, updateCommentSchema } from '../utils/validators.js';

const router = Router();

router.use(protect);

router
  .route('/:commentId')
  .patch(validateBody(updateCommentSchema), updateComment)
  .delete(deleteComment);

export default router;
