import mongoose from 'mongoose';
import { Project } from '../models/Project.js';
import { Workspace } from '../models/Workspace.js';
import { Membership } from '../models/Membership.js';
import { ROLES } from '../utils/constants.js';
import { AppError } from '../utils/appError.js';

export const requireProjectAccess = async (req, res, next) => {
  try {
    const { projectId } = req.params;

    if (!projectId || !mongoose.Types.ObjectId.isValid(projectId)) {
      return next(new AppError('A valid Project ID is required', 400));
    }

    const project = await Project.findById(projectId);
    if (!project) {
      return next(new AppError('Project not found', 404));
    }

    const workspace = await Workspace.findById(project.workspaceId);
    if (!workspace) {
      return next(new AppError('Associated workspace no longer exists', 404));
    }

    // Superadmin read-only observation mode
    if (req.user && req.user.isSuperAdmin) {
      if (req.method !== 'GET') {
        return next(
          new AppError(
            'Super Admin is in read-only observation mode and cannot modify projects or tasks.',
            403
          )
        );
      }
      req.project = project;
      req.workspace = workspace;
      req.membership = { role: 'OBSERVER', isObserver: true, userId: req.user._id, workspaceId: workspace._id };
      return next();
    }

    // Verify workspace membership
    const membership = await Membership.findOne({
      workspaceId: workspace._id,
      userId: req.user._id,
    });

    if (!membership) {
      return next(
        new AppError('You do not have permission to access this project', 403)
      );
    }

    req.project = project;
    req.workspace = workspace;
    req.membership = membership;
    next();
  } catch (error) {
    next(error);
  }
};
