import { Router } from 'express';
import {
  createWorkspace,
  getWorkspaces,
  getWorkspaceById,
  updateWorkspace,
  deleteWorkspace,
  getMembers,
  addMember,
  updateMemberRole,
  removeMember,
  searchWorkspace,
} from '../controllers/workspaceController.js';
import {
  inviteMember,
  getWorkspaceInvitations,
  revokeInvitation,
  getOrCreateShareableInviteLink,
} from '../controllers/invitationController.js';
import { protect } from '../middleware/authMiddleware.js';
import {
  requireWorkspaceMember,
  requireWorkspaceRole,
} from '../middleware/workspaceMiddleware.js';
import {
  createProject,
  getProjectsByWorkspace,
} from '../controllers/projectController.js';
import { getLeaderboard, getBadges } from '../controllers/leaderboardController.js';
import { getPointsHistory, getRules, updateRules } from '../controllers/pointsController.js';
import { getReport, exportReportCsv } from '../controllers/reportController.js';
import { reportLimiter, reportExportLimiter } from '../middleware/emailLimiters.js';
import { getTimesheet, submitTimesheet, approveTimesheet, rejectTimesheet, listSubmissions, exportTimesheetCsv, submitBody } from '../controllers/timesheetController.js';
import { getWorkload, setWorkloadLimit } from '../controllers/workloadController.js';
import { listViews, createView, updateView, deleteView } from '../controllers/savedViewController.js';
import { viewLimiter } from '../middleware/emailLimiters.js';
import { getTasksByWorkspace } from '../controllers/taskController.js';
import { getWorkspaceActivities, exportWorkspaceActivitiesCsv } from '../controllers/activityController.js';
import { getWorkspaceDashboard } from '../controllers/dashboardController.js';
import {
  validateBody,
  createWorkspaceSchema,
  updateWorkspaceSchema,
  addMemberSchema,
  updateMemberRoleSchema,
  createProjectSchema,
  updatePointRulesSchema,
  inviteMemberSchema,
  createSavedViewSchema,
  workloadLimitSchema,
  updateSavedViewSchema,
} from '../utils/validators.js';
import { ROLES } from '../utils/constants.js';

const router = Router();

// All workspace routes require authentication
router.use(protect);

router
  .route('/')
  .post(validateBody(createWorkspaceSchema), createWorkspace)
  .get(getWorkspaces);

router
  .route('/:id')
  .get(requireWorkspaceMember, getWorkspaceById)
  .patch(
    requireWorkspaceMember,
    requireWorkspaceRole([ROLES.OWNER, ROLES.ADMIN]),
    validateBody(updateWorkspaceSchema),
    updateWorkspace
  )
  .delete(
    requireWorkspaceMember,
    requireWorkspaceRole([ROLES.OWNER]),
    deleteWorkspace
  );

// Workspace Members routes
router
  .route('/:id/members')
  .get(requireWorkspaceMember, getMembers)
  .post(
    requireWorkspaceMember,
    requireWorkspaceRole([ROLES.OWNER, ROLES.ADMIN]),
    validateBody(addMemberSchema),
    addMember
  );

router
  .route('/:id/members/:userId')
  .patch(
    requireWorkspaceMember,
    requireWorkspaceRole([ROLES.OWNER, ROLES.ADMIN]),
    validateBody(updateMemberRoleSchema),
    updateMemberRole
  )
  .delete(requireWorkspaceMember, removeMember);

// Workspace Invitations & Links (Zero-privacy leak team onboarding)
router
  .route('/:id/invitations')
  // Pending invitations contain secret join tokens -> owners/admins only
  .get(
    requireWorkspaceMember,
    requireWorkspaceRole([ROLES.OWNER, ROLES.ADMIN]),
    getWorkspaceInvitations
  )
  .post(
    requireWorkspaceMember,
    requireWorkspaceRole([ROLES.OWNER, ROLES.ADMIN]),
    validateBody(inviteMemberSchema),
    inviteMember
  );

router
  .route('/:id/invitations/:invitationId')
  .delete(
    requireWorkspaceMember,
    requireWorkspaceRole([ROLES.OWNER, ROLES.ADMIN]),
    revokeInvitation
  );

router
  .route('/:id/invite-link')
  .post(
    requireWorkspaceMember,
    requireWorkspaceRole([ROLES.OWNER, ROLES.ADMIN]),
    getOrCreateShareableInviteLink
  );

// Projects within a workspace
router
  .route('/:id/projects')
  .get(requireWorkspaceMember, getProjectsByWorkspace)
  .post(
    requireWorkspaceMember,
    validateBody(createProjectSchema),
    createProject
  );

// Tasks within a workspace
router
  .route('/:id/tasks')
  .get(requireWorkspaceMember, getTasksByWorkspace);

router.route('/:id/views').get(requireWorkspaceMember, listViews).post(viewLimiter, requireWorkspaceMember, validateBody(createSavedViewSchema), createView);
router.route('/:id/views/:viewId').patch(viewLimiter, requireWorkspaceMember, validateBody(updateSavedViewSchema), updateView).delete(viewLimiter, requireWorkspaceMember, deleteView);

// Global Workspace Search
router
  .route('/:id/search')
  .get(requireWorkspaceMember, searchWorkspace);

// Audit Activities within a workspace (Milestone 10)
router
  .route('/:id/activities')
  .get(reportLimiter, requireWorkspaceMember, getWorkspaceActivities);
router.get('/:id/activities/export.csv', reportExportLimiter, requireWorkspaceMember, exportWorkspaceActivitiesCsv);

// Workspace Dashboard Analytics (Milestone 13)
router
  .route('/:id/dashboard')
  .get(requireWorkspaceMember, getWorkspaceDashboard);

router.get('/:id/points/history', requireWorkspaceMember, getPointsHistory);
router.get('/:id/leaderboard', requireWorkspaceMember, getLeaderboard);
router.get('/:id/badges', requireWorkspaceMember, getBadges);
router.get('/:id/timesheets', reportLimiter, requireWorkspaceMember, getTimesheet);
router.get('/:id/timesheets/submissions', reportLimiter, requireWorkspaceMember, listSubmissions);
router.get('/:id/timesheets/export.csv', reportExportLimiter, requireWorkspaceMember, exportTimesheetCsv);
router.post('/:id/timesheets/submit', viewLimiter, requireWorkspaceMember, validateBody(submitBody), submitTimesheet);
router.post('/:id/timesheets/:approvalId/approve', viewLimiter, requireWorkspaceMember, approveTimesheet);
router.post('/:id/timesheets/:approvalId/reject', viewLimiter, requireWorkspaceMember, rejectTimesheet);
router.get('/:id/workload', reportLimiter, requireWorkspaceMember, getWorkload);
router.patch('/:id/workload-limit', requireWorkspaceMember, requireWorkspaceRole([ROLES.OWNER]), validateBody(workloadLimitSchema), setWorkloadLimit);
router.get('/:id/point-rules', requireWorkspaceMember, getRules);
router.patch('/:id/point-rules', requireWorkspaceMember, requireWorkspaceRole([ROLES.OWNER]), validateBody(updatePointRulesSchema), updateRules);

router.get('/:id/reports', reportLimiter, requireWorkspaceMember, getReport);
router.get('/:id/reports/export.csv', reportExportLimiter, requireWorkspaceMember, exportReportCsv);

export default router;
