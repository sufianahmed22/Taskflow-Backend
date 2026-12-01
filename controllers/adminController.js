import { User } from '../models/User.js';
import { Workspace } from '../models/Workspace.js';
import { Membership } from '../models/Membership.js';
import { Project } from '../models/Project.js';
import { Task } from '../models/Task.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { AppError } from '../utils/appError.js';

import { parseRange, buildAnalytics } from '../services/analytics.js';

// SuperAdmin growth numbers (read-only, no email addresses)
export const getAdminAnalytics = async (req, res, next) => {
  try {
    if (!req.user.isSuperAdmin) return next(new AppError('Access forbidden: SuperAdmin credentials required', 403));
    const r = parseRange(req.query.from, req.query.to);
    if (r.error) return next(new AppError(r.error, 400));
    const data = await buildAnalytics(r.fromDay, r.toDay);
    return sendSuccess(res, 200, 'Analytics retrieved successfully', data);
  } catch (error) {
    next(error);
  }
};

// SuperAdmin God-Mode Overview
export const getAdminOverview = async (req, res, next) => {
  try {
    if (!req.user.isSuperAdmin) {
      return next(new AppError('Access forbidden: SuperAdmin credentials required', 403));
    }

    const [totalUsers, totalWorkspaces, totalProjects, totalTasks] = await Promise.all([
      User.countDocuments(),
      Workspace.countDocuments(),
      Project.countDocuments(),
      Task.countDocuments(),
    ]);

    const recentUsers = await User.find()
      .select('name email points isSuperAdmin createdAt avatar')
      .sort({ createdAt: -1 })
      .limit(20);

    const workspaces = await Workspace.find()
      .populate('ownerId', 'name email avatar')
      .sort({ createdAt: -1 });

    const workspaceStats = await Promise.all(
      workspaces.map(async (ws) => {
        const [membersCount, projectsCount] = await Promise.all([
          Membership.countDocuments({ workspaceId: ws._id }),
          Project.countDocuments({ workspaceId: ws._id }),
        ]);

        return {
          ...ws.toObject(),
          membersCount,
          projectsCount,
        };
      })
    );

    const projects = await Project.find()
      .populate('workspaceId', 'name slug')
      .populate('createdBy', 'name email')
      .populate('supervisorId', 'name email avatar')
      .sort({ createdAt: -1 })
      .limit(50);

    return sendSuccess(res, 200, 'SuperAdmin platform overview retrieved', {
      metrics: {
        totalUsers,
        totalWorkspaces,
        totalProjects,
        totalTasks,
      },
      recentUsers,
      workspaces: workspaceStats,
      projects,
    });
  } catch (error) {
    next(error);
  }
};
