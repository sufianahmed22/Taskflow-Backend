import { Router } from 'express';
import {
  getProjectById,
  updateProject,
  deleteProject,
  toggleArchiveProject,
  updateProjectSupervisor,
} from '../controllers/projectController.js';
import {
  createTask,
  getTasksByProject,
} from '../controllers/taskController.js';
import {
  getProjectDiscussions,
  createProjectDiscussion,
  deleteProjectDiscussion,
} from '../controllers/projectDiscussionController.js';
import { getBurndown, getVelocity } from '../controllers/projectChartController.js';
import { bulkChangeTasks } from '../controllers/bulkController.js';
import { startProject, completeProject } from '../controllers/projectProgressController.js';
import { bulkLimiter, reportLimiter, projectTeamLimiter, projectProgressLimiter } from '../middleware/emailLimiters.js';
import { addProjectMember, removeProjectMember } from '../controllers/projectTeamController.js';
import { getProjectFlags } from '../controllers/problemFlagController.js';
import { protect } from '../middleware/authMiddleware.js';
import { requireProjectAccess } from '../middleware/projectMiddleware.js';
import {
  validateBody,
  updateProjectSchema,
  createTaskSchema,
  bulkTasksSchema,
  createDiscussionSchema,
  updateProjectSupervisorSchema,
  addProjectMemberSchema,
} from '../utils/validators.js';

const router = Router();

// All project routes require authentication
router.use(protect);

router
  .route('/:projectId')
  .get(requireProjectAccess, getProjectById)
  .patch(requireProjectAccess, validateBody(updateProjectSchema), updateProject)
  .delete(requireProjectAccess, deleteProject);

// Archive or restore project (Milestone 14)
router
  .route('/:projectId/archive')
  .patch(requireProjectAccess, toggleArchiveProject);

// Update project supervisor
router
  .route('/:projectId/supervisor')
  .patch(requireProjectAccess, validateBody(updateProjectSupervisorSchema), updateProjectSupervisor);

// Task routes nested within a project
router
  .route('/:projectId/tasks')
  .get(requireProjectAccess, getTasksByProject)
  .post(
    requireProjectAccess,
    validateBody(createTaskSchema),
    createTask
  );

router.post('/:projectId/start', projectProgressLimiter, requireProjectAccess, startProject);
router.post('/:projectId/complete', projectProgressLimiter, requireProjectAccess, completeProject);
router.post('/:projectId/members', projectTeamLimiter, requireProjectAccess, validateBody(addProjectMemberSchema), addProjectMember);
router.delete('/:projectId/members/:userId', projectTeamLimiter, requireProjectAccess, removeProjectMember);
router.get('/:projectId/burndown', reportLimiter, requireProjectAccess, getBurndown);
router.get('/:projectId/velocity', reportLimiter, requireProjectAccess, getVelocity);
router.post('/:projectId/tasks/bulk', bulkLimiter, requireProjectAccess, validateBody(bulkTasksSchema), bulkChangeTasks);

// Project Discussions
router
  .route('/:projectId/discussions')
  .get(requireProjectAccess, getProjectDiscussions)
  .post(requireProjectAccess, validateBody(createDiscussionSchema), createProjectDiscussion);

router
  .route('/:projectId/discussions/:discussionId')
  .delete(requireProjectAccess, deleteProjectDiscussion);

// Problem flags nested within project
router
  .route('/:projectId/flags')
  .get(requireProjectAccess, getProjectFlags);

export default router;
