import mongoose from 'mongoose';
import { ProjectDiscussion } from '../models/ProjectDiscussion.js';
import { Project } from '../models/Project.js';
import { ROLES } from '../utils/constants.js';
import { AppError } from '../utils/appError.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { emitToWorkspace } from '../socket.js';
import { resolveMentions, notifyMentions } from '../services/mentions.js';

// 1. Get all discussions for a project
export const getProjectDiscussions = async (req, res, next) => {
  try {
    const { projectId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(projectId)) {
      return next(new AppError('Invalid project ID', 400));
    }

    const project = await Project.findById(projectId);
    if (!project) {
      return next(new AppError('Project not found', 404));
    }

    const discussions = await ProjectDiscussion.find({ projectId })
      .populate('authorId', 'name email avatar isSuperAdmin')
      .sort({ createdAt: 1 });

    return sendSuccess(res, 200, 'Project discussions retrieved successfully', {
      discussions,
    });
  } catch (error) {
    next(error);
  }
};

// 2. Post a new discussion message to a project
export const createProjectDiscussion = async (req, res, next) => {
  try {
    if (req.user.isSuperAdmin) {
      return next(
        new AppError(
          'Super Admin cannot post discussion messages. Super Admin is in read-only observation mode.',
          403
        )
      );
    }

    const { projectId } = req.params;
    const { content } = req.body;

    if (!content || !content.trim()) {
      return next(new AppError('Discussion message content cannot be empty', 400));
    }

    const project = await Project.findById(projectId);
    if (!project) {
      return next(new AppError('Project not found', 404));
    }

    const mentions = await resolveMentions({ content: content.trim(), ids: req.body.mentions, workspaceId: project.workspaceId });

    const discussion = await ProjectDiscussion.create({
      projectId,
      workspaceId: project.workspaceId,
      authorId: req.user._id,
      content: content.trim(),
      mentions,
    });

    await notifyMentions({
      mentioned: mentions,
      authorId: req.user._id,
      authorName: req.user.name,
      workspaceId: project.workspaceId,
      where: `in the project "${project.name}"`,
      content: content.trim(),
      projectId: project._id,
    });

    const populatedDiscussion = await ProjectDiscussion.findById(discussion._id).populate(
      'authorId',
      'name email avatar isSuperAdmin'
    );

    // Emit real-time message to workspace room
    emitToWorkspace(
      project.workspaceId.toString(),
      'project:discussion_created',
      populatedDiscussion
    );

    return sendSuccess(res, 201, 'Discussion message posted successfully', {
      discussion: populatedDiscussion,
    });
  } catch (error) {
    next(error);
  }
};

// 3. Delete a discussion message
export const deleteProjectDiscussion = async (req, res, next) => {
  try {
    if (req.user.isSuperAdmin) {
      return next(
        new AppError(
          'Super Admin cannot delete discussion messages. Super Admin is in read-only observation mode.',
          403
        )
      );
    }

    const { projectId, discussionId } = req.params;

    const discussion = await ProjectDiscussion.findById(discussionId);
    if (!discussion) {
      return next(new AppError('Discussion message not found', 404));
    }

    // The message must belong to the project (and workspace) in the URL, otherwise an owner of workspace A
    // could delete messages of workspace B by pairing their own project id with a foreign message id.
    if (
      discussion.projectId.toString() !== projectId ||
      discussion.workspaceId.toString() !== req.project.workspaceId.toString()
    ) {
      return next(new AppError('Discussion message not found', 404));
    }

    // Permission: Only author or workspace owner can delete message
    const isAuthor = discussion.authorId.toString() === req.user._id.toString();
    const isOwner = req.membership && req.membership.role === ROLES.OWNER;

    if (!isAuthor && !isOwner) {
      return next(
        new AppError(
          'You do not have permission to delete this discussion message',
          403
        )
      );
    }

    await ProjectDiscussion.findByIdAndDelete(discussionId);

    emitToWorkspace(discussion.workspaceId.toString(), 'project:discussion_deleted', {
      projectId,
      discussionId,
    });

    return sendSuccess(res, 200, 'Discussion message deleted', null);
  } catch (error) {
    next(error);
  }
};
