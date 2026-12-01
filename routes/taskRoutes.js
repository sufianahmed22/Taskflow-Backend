import { Router } from 'express';
import {
  getTaskById,
  updateTask,
  updateTaskPosition,
  deleteTask,
  getMyAssignedTasks,
  startTimer,
  stopTimer,
  submitForReview,
  passReview,
  rejectReview,
  previewRecurrence,
} from '../controllers/taskController.js';
import {
  createComment,
  getCommentsByTask,
} from '../controllers/commentController.js';
import { getTaskActivities } from '../controllers/activityController.js';
import {
  flagTaskProblem,
  getTaskFlags,
} from '../controllers/problemFlagController.js';
import {
  listAttachments,
  uploadAttachments,
  downloadAttachment,
  deleteAttachment,
} from '../controllers/attachmentController.js';
import { receiveFiles, uploadLimiter } from '../middleware/uploadMiddleware.js';
import { previewLimiter } from '../middleware/emailLimiters.js';
import { protect } from '../middleware/authMiddleware.js';
import { requireTaskAccess, requireTaskEditor } from '../middleware/taskMiddleware.js';
import {
  validateBody,
  updateTaskSchema,
  updateTaskPositionSchema,
  previewRecurrenceSchema,
  createCommentSchema,
} from '../utils/validators.js';

const router = Router();

// All task routes require authentication
router.use(protect);

// Tasks assigned to current user (Milestone 14)
router.route('/assigned-to-me').get(getMyAssignedTasks);
router.route('/recurrence/preview').post(previewLimiter, validateBody(previewRecurrenceSchema), previewRecurrence);

router
  .route('/:taskId')
  .get(requireTaskAccess, getTaskById)
  .patch(requireTaskAccess, requireTaskEditor, validateBody(updateTaskSchema), updateTask)
  .delete(requireTaskAccess, requireTaskEditor, deleteTask);

router
  .route('/:taskId/position')
  .patch(
    requireTaskAccess,
    requireTaskEditor,
    validateBody(updateTaskPositionSchema),
    updateTaskPosition
  );

// Time tracking controls
router.route('/:taskId/timer/start').post(requireTaskAccess, startTimer);
router.route('/:taskId/timer/stop').post(requireTaskAccess, stopTimer);

// Supervisor review workflow
router.route('/:taskId/submit-review').post(requireTaskAccess, requireTaskEditor, submitForReview);
router.route('/:taskId/review/pass').patch(requireTaskAccess, passReview);
router.route('/:taskId/review/reject').patch(requireTaskAccess, rejectReview);

// Comments nested under task (Milestone 10)
router
  .route('/:taskId/comments')
  .get(requireTaskAccess, getCommentsByTask)
  .post(
    requireTaskAccess,
    validateBody(createCommentSchema),
    createComment
  );

// Activities nested under task (Milestone 10)
router
  .route('/:taskId/activities')
  .get(requireTaskAccess, getTaskActivities);

// Files on a task
router
  .route('/:taskId/attachments')
  .get(requireTaskAccess, listAttachments)
  .post(uploadLimiter, requireTaskAccess, receiveFiles, uploadAttachments);
router.route('/:taskId/attachments/:attachmentId/download').get(requireTaskAccess, downloadAttachment);
router.route('/:taskId/attachments/:attachmentId').delete(requireTaskAccess, deleteAttachment);

// Problem / Blocker Flagging workflow
router.route('/:taskId/flag').post(requireTaskAccess, flagTaskProblem);
router.route('/:taskId/flags').get(requireTaskAccess, getTaskFlags);

export default router;
