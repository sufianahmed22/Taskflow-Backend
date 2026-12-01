import mongoose from 'mongoose';
import { Workspace } from '../models/Workspace.js';
import { Membership } from '../models/Membership.js';
import { ROLES } from '../utils/constants.js';
import { AppError } from '../utils/appError.js';

export const requireWorkspaceMember = async (req, res, next) => {
  try {
    const workspaceId =
      req.params.id || req.params.workspaceId || req.body.workspaceId;

    if (!workspaceId || !mongoose.Types.ObjectId.isValid(workspaceId)) {
      return next(new AppError('A valid Workspace ID is required', 400));
    }

    const workspace = await Workspace.findById(workspaceId);
    if (!workspace) {
      return next(new AppError('Workspace not found', 404));
    }

    // Superadmins have read-only observer access to any workspace
    if (req.user && req.user.isSuperAdmin) {
      req.workspace = workspace;
      req.membership = {
        role: 'OBSERVER',
        isObserver: true,
        userId: req.user._id,
        workspaceId: workspace._id,
      };
      return next();
    }

    // Check membership
    const membership = await Membership.findOne({
      workspaceId: workspace._id,
      userId: req.user._id,
    });

    if (!membership) {
      return next(
        new AppError('You are not authorized to access this workspace', 403)
      );
    }

    req.workspace = workspace;
    req.membership = membership;
    next();
  } catch (error) {
    next(error);
  }
};

export const requireWorkspaceRole = (allowedRoles = [ROLES.OWNER]) => {
  return (req, res, next) => {
    // SuperAdmin is strictly an observer and cannot perform write actions
    if (req.user && req.user.isSuperAdmin) {
      return next(
        new AppError(
          'Super Admin is in read-only observation mode and cannot modify workspaces, projects, or tasks.',
          403
        )
      );
    }

    if (!req.membership || !allowedRoles.includes(req.membership.role)) {
      return next(
        new AppError(
          `Permission denied. This action requires one of the following roles: ${allowedRoles.join(
            ', '
          )}`,
          403
        )
      );
    }

    next();
  };
};
