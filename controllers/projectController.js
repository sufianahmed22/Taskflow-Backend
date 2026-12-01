import { deleteProjectCascade } from '../utils/cascade.js';
import mongoose from 'mongoose';
import { buildProjectTeam } from './projectTeamController.js';
import { Project } from '../models/Project.js';
import { Task } from '../models/Task.js';
import { Activity } from '../models/Activity.js';
import { User } from '../models/User.js';
import { ProjectDiscussion } from '../models/ProjectDiscussion.js';
import { Membership } from '../models/Membership.js';
import { asSafeString, escapeRegex } from '../utils/safeInput.js';
import { ROLES, PROJECT_STATUS, ACTIVITY_ACTIONS } from '../utils/constants.js';
import { AppError } from '../utils/appError.js';
import { sendSuccess } from '../utils/apiResponse.js';

// A supervisor must be a real user, never the Super Admin, and a member of THIS workspace.
const assertValidSupervisor = async (supervisorId, workspaceId) => {
  const supervisor = await User.findById(supervisorId);
  if (!supervisor) {
    throw new AppError('Supervisor not found.', 400);
  }
  if (supervisor.isSuperAdmin) {
    throw new AppError('Cannot assign Super Admin as project supervisor. Super Admin is an independent platform observer.', 400);
  }
  const membership = await Membership.findOne({ workspaceId, userId: supervisorId });
  if (!membership) {
    throw new AppError('The supervisor must be a member of this workspace.', 400);
  }
};

// 1. Create a Project within a Workspace
export const createProject = async (req, res, next) => {
  try {
    if (req.user.isSuperAdmin) {
      return next(
        new AppError('Super Admin cannot create projects. Super Admin is in read-only observation mode.', 403)
      );
    }

    // Role check: Only Workspace Owner or Workspace Admin can create projects
    if (req.user.accountType === 'member' || req.membership?.role === ROLES.MEMBER) {
      return next(
        new AppError('Team Member accounts cannot create projects. Only Workspace Owners or Admins can create projects.', 403)
      );
    }

    const { name, description, status, color, startDate, dueDate, supervisorId } = req.body;
    const workspaceId = req.workspace._id;

    // Supervisor must exist, not be Super Admin, and belong to this workspace
    if (supervisorId) {
      await assertValidSupervisor(supervisorId, workspaceId);
    }

    // Quota rule: Each workspace can have at most 2 active projects
    const activeProjectCount = await Project.countDocuments({
      workspaceId,
      isArchived: { $ne: true },
    });
    if (activeProjectCount >= 2) {
      return next(
        new AppError(
          'Project limit reached: A workspace can have at most 2 active projects.',
          400
        )
      );
    }

    const project = await Project.create({
      workspaceId,
      name,
      description: description || '',
      status: status || PROJECT_STATUS.PLANNING,
      color: color || '#6366f1',
      startDate: startDate ? new Date(startDate) : null,
      dueDate: dueDate ? new Date(dueDate) : null,
      createdBy: req.user._id,
      supervisorId: supervisorId || req.user._id,
    });

    // Record activity
    await Activity.create({
      workspaceId,
      projectId: project._id,
      actorId: req.user._id,
      action: ACTIVITY_ACTIONS.PROJECT_CREATED,
      metadata: { projectName: project.name },
    });

    return sendSuccess(res, 201, 'Project created successfully', {
      project: {
        ...project.toObject(),
        taskStats: { total: 0, done: 0, progress: 0 },
      },
    });
  } catch (error) {
    next(error);
  }
};

// 2. List Projects in Workspace with Filters and Task Progress
export const getProjectsByWorkspace = async (req, res, next) => {
  try {
    const workspaceId = req.workspace._id;
    const { status, search, includeArchived } = req.query;

    const filter = { workspaceId };

    if (!includeArchived || includeArchived === 'false') {
      filter.isArchived = false;
    }

    if (status && Object.values(PROJECT_STATUS).includes(status)) {
      filter.status = status;
    }

    const cleanSearch = asSafeString(search, { field: 'search' });
    if (cleanSearch) {
      filter.name = { $regex: escapeRegex(cleanSearch), $options: 'i' };
    }

    const projects = await Project.find(filter)
      .populate('createdBy', 'name email avatar')
      .populate('supervisorId', 'name email avatar')
      .sort({ createdAt: -1 });

    // Aggregate task statistics per project
    const projectIds = projects.map((p) => p._id);
    // Count tasks per project and status, then work out totals here (plain $group works on every MongoDB-compatible server)
    const taskCounts = await Task.aggregate([
      { $match: { projectId: { $in: projectIds } } },
      { $group: { _id: { projectId: '$projectId', status: '$status' }, count: { $sum: 1 } } },
    ]);

    const statsMap = {};
    taskCounts.forEach(({ _id, count }) => {
      const key = _id.projectId.toString();
      const entry = statsMap[key] || (statsMap[key] = { total: 0, done: 0, progress: 0 });
      entry.total += count;
      if (_id.status === 'done') entry.done += count;
    });
    Object.values(statsMap).forEach((entry) => {
      entry.progress = entry.total > 0 ? Math.round((entry.done / entry.total) * 100) : 0;
    });

    const projectsWithStats = projects.map((project) => {
      const stats = statsMap[project._id.toString()] || { total: 0, done: 0, progress: 0 };
      return {
        ...project.toObject(),
        taskStats: stats,
      };
    });

    return sendSuccess(res, 200, 'Projects retrieved successfully', {
      projects: projectsWithStats,
    });
  } catch (error) {
    next(error);
  }
};

// 3. View Single Project with Metrics Breakdown
export const getProjectById = async (req, res, next) => {
  try {
    const project = await Project.findById(req.project._id)
      .populate('createdBy', 'name email avatar')
      .populate('supervisorId', 'name email avatar')
      .populate('startedBy', 'name avatar')
      .populate('completedBy', 'name avatar');

    // Calculate detailed task breakdown
    const tasks = await Task.find({ projectId: project._id });
    const total = tasks.length;
    const todo = tasks.filter((t) => t.status === 'todo').length;
    const inProgress = tasks.filter((t) => t.status === 'in-progress').length;
    const inReview = tasks.filter((t) => t.status === 'in-review').length;
    const done = tasks.filter((t) => t.status === 'done').length;
    const progress = total > 0 ? Math.round((done / total) * 100) : 0;

    const team = await buildProjectTeam(project);

    return sendSuccess(res, 200, 'Project details retrieved', {
      project: {
        ...project.toObject(),
        team,
        taskStats: {
          total,
          todo,
          inProgress,
          inReview,
          done,
          progress,
        },
      },
    });
  } catch (error) {
    next(error);
  }
};

// 4. Update Project Details
export const updateProject = async (req, res, next) => {
  try {
    if (req.user.isSuperAdmin) {
      return next(
        new AppError('Super Admin cannot modify projects. Super Admin is in read-only observation mode.', 403)
      );
    }

    // Check permission: Owner or Admin
    if (
      req.membership.role === ROLES.MEMBER &&
      req.project.createdBy.toString() !== req.user._id.toString()
    ) {
      return next(
        new AppError('Only workspace Admins or Project Creators can modify project settings', 403)
      );
    }

    const { name, description, status, color, startDate, dueDate, isArchived, supervisorId } = req.body;
    const project = req.project;

    // Supervisor must exist, not be Super Admin, and belong to this workspace
    if (supervisorId) {
      await assertValidSupervisor(supervisorId, project.workspaceId);
    }

    if (name) project.name = name;
    if (description !== undefined) project.description = description;
    // Archiving / restoring is a dedicated Owner-only action (PATCH /:projectId/archive).
    // The generic update can never change archive state, directly or through `status`.
    if (isArchived !== undefined || status === PROJECT_STATUS.ARCHIVED) {
      return next(
        new AppError('Use the archive action to archive or restore a project (Workspace Owner only).', 403)
      );
    }
    if (status) {
      if (project.isArchived) {
        return next(new AppError('Restore the project before changing its status.', 409));
      }
      project.status = status;
    }
    if (color) project.color = color;
    if (startDate !== undefined) project.startDate = startDate ? new Date(startDate) : null;
    if (dueDate !== undefined) project.dueDate = dueDate ? new Date(dueDate) : null;
    if (supervisorId) project.supervisorId = supervisorId;

    await project.save();

    // Record activity
    await Activity.create({
      workspaceId: project.workspaceId,
      projectId: project._id,
      actorId: req.user._id,
      action: project.isArchived
        ? ACTIVITY_ACTIONS.PROJECT_ARCHIVED
        : ACTIVITY_ACTIONS.PROJECT_UPDATED,
      metadata: { projectName: project.name, status: project.status },
    });

    return sendSuccess(res, 200, 'Project updated successfully', {
      project,
    });
  } catch (error) {
    next(error);
  }
};

// 5. Delete Project (Owner Only & 90-Day Archival Retention Lockout)
export const deleteProject = async (req, res, next) => {
  try {
    if (req.user.isSuperAdmin) {
      return next(
        new AppError('Super Admin cannot delete projects. Super Admin is in read-only observation mode.', 403)
      );
    }

    // Role check: Only Workspace Owner can permanently delete projects
    if (req.membership.role !== ROLES.OWNER) {
      return next(
        new AppError('Only the Workspace Owner has permission to permanently delete projects', 403)
      );
    }

    const project = req.project;
    const projectId = project._id;

    // Prerequisite: Project must be archived first
    if (!project.isArchived) {
      return next(
        new AppError('Projects must first be archived before they can be permanently deleted.', 400)
      );
    }

    // 90-day retention lock, measured ONLY from archivedAt (updatedAt changes on any edit).
    // A legacy archived project without archivedAt is treated as archived just now.
    const msElapsed = project.archivedAt ? Date.now() - new Date(project.archivedAt).getTime() : 0;
    const ninetyDaysMs = 90 * 24 * 60 * 60 * 1000;

    if (msElapsed < ninetyDaysMs) {
      const daysRemaining = Math.max(
        1,
        Math.ceil((ninetyDaysMs - msElapsed) / (24 * 60 * 60 * 1000))
      );
      return next(
        new AppError(
          `This project is archived and scheduled for retention. It can only be permanently deleted after 90 days of archival (${daysRemaining} days remaining).`,
          400
        )
      );
    }

    // Remove dependent tasks, discussions, and activities
    await deleteProjectCascade(projectId);

    return sendSuccess(res, 200, 'Project and associated data deleted permanently', null);
  } catch (error) {
    next(error);
  }
};

// 6. Toggle Project Archive State (Owner Only)
export const toggleArchiveProject = async (req, res, next) => {
  try {
    if (req.user.isSuperAdmin) {
      return next(
        new AppError('Super Admin cannot archive projects. Super Admin is in read-only observation mode.', 403)
      );
    }

    // Role check: Only Workspace Owner can archive or restore projects
    if (req.membership.role !== ROLES.OWNER) {
      return next(
        new AppError('Only the Workspace Owner has permission to archive or restore projects', 403)
      );
    }

    const project = req.project;
    project.isArchived = !project.isArchived;
    if (project.isArchived) {
      if (project.status !== PROJECT_STATUS.ARCHIVED) project.statusBeforeArchive = project.status;
      project.status = PROJECT_STATUS.ARCHIVED;
      project.archivedAt = new Date();
    } else {
      // Bring back the status it had (older archived projects have none saved and come back as active, as before)
      project.status = project.statusBeforeArchive || PROJECT_STATUS.ACTIVE;
      project.statusBeforeArchive = null;
      project.archivedAt = null;
    }

    await project.save();

    await Activity.create({
      workspaceId: project.workspaceId,
      projectId: project._id,
      actorId: req.user._id,
      action: project.isArchived ? ACTIVITY_ACTIONS.PROJECT_ARCHIVED : ACTIVITY_ACTIONS.PROJECT_UPDATED,
      metadata: {
        projectName: project.name,
        isArchived: project.isArchived,
      },
    });

    return sendSuccess(
      res,
      200,
      `Project ${project.isArchived ? 'archived' : 'restored'} successfully`,
      { project }
    );
  } catch (error) {
    next(error);
  }
};

// 7. Update Project Supervisor
export const updateProjectSupervisor = async (req, res, next) => {
  try {
    if (req.user.isSuperAdmin) {
      return next(
        new AppError('Super Admin cannot change project supervisors. Super Admin is in read-only observation mode.', 403)
      );
    }

    // Only workspace Owners/Admins may appoint a supervisor (a plain member could otherwise
    // appoint themselves and then approve tasks / farm points)
    if (![ROLES.OWNER, ROLES.ADMIN].includes(req.membership?.role)) {
      return next(
        new AppError('Only a Workspace Owner or Admin can change the project supervisor.', 403)
      );
    }

    const { supervisorId } = req.body;
    if (!supervisorId) {
      return next(new AppError('Supervisor ID is required', 400));
    }

    await assertValidSupervisor(supervisorId, req.project.workspaceId);

    const project = req.project;
    project.supervisorId = supervisorId;
    await project.save();
    await project.populate('supervisorId', 'name email avatar');

    return sendSuccess(res, 200, 'Project supervisor updated successfully', {
      project,
    });
  } catch (error) {
    next(error);
  }
};
