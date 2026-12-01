import mongoose from 'mongoose';
import { Comment } from '../models/Comment.js';
import { Task } from '../models/Task.js';
import { Activity } from '../models/Activity.js';
import { Notification } from '../models/Notification.js';
import { Membership } from '../models/Membership.js';
import { ROLES, NOTIFICATION_TYPES, ACTIVITY_ACTIONS } from '../utils/constants.js';
import { AppError } from '../utils/appError.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { emitToTask, emitToWorkspace, emitToUser } from '../socket.js';
import { resolveMentions, notifyMentions } from '../services/mentions.js';

// 1. Create a comment on a task (Milestone 10)
export const createComment = async (req, res, next) => {
  try {
    if (req.user.isSuperAdmin) {
      return next(
        new AppError('Super Admin cannot post comments. Super Admin is in read-only observation mode.', 403)
      );
    }

    const task = req.task;
    const { content } = req.body;
    const mentions = await resolveMentions({ content, ids: req.body.mentions, workspaceId: task.workspaceId });

    const comment = await Comment.create({
      taskId: task._id,
      workspaceId: task.workspaceId,
      authorId: req.user._id,
      content,
      mentions,
    });

    const populatedComment = await Comment.findById(comment._id).populate(
      'authorId',
      'name email avatar'
    );

    // Record audit activity
    const activity = await Activity.create({
      workspaceId: task.workspaceId,
      projectId: task.projectId,
      taskId: task._id,
      actorId: req.user._id,
      action: ACTIVITY_ACTIONS.COMMENT_ADDED,
      metadata: {
        taskTitle: task.title,
        commentSnippet: content.length > 80 ? `${content.substring(0, 80)}...` : content,
      },
    });

    // Notify task creator and assignees (excluding self)
    const recipientIds = new Set();
    const creatorId = task.createdBy._id ? task.createdBy._id.toString() : task.createdBy.toString();
    if (creatorId !== req.user._id.toString()) {
      recipientIds.add(creatorId);
    }

    if (Array.isArray(task.assigneeIds)) {
      task.assigneeIds.forEach((assignee) => {
        const aId = assignee._id ? assignee._id.toString() : assignee.toString();
        if (aId !== req.user._id.toString()) {
          recipientIds.add(aId);
        }
      });
    }

    // People who are mentioned get the mention notice instead of the plain comment notice
    mentions.forEach((m) => recipientIds.delete(m.toString()));

    const notifications = await Promise.all(
      Array.from(recipientIds).map((recipientId) =>
        Notification.create({
          recipientId,
          workspaceId: task.workspaceId,
          type: NOTIFICATION_TYPES.COMMENT_ADDED,
          kind: 'comment',
          title: 'New Comment on Task',
          message: `${req.user.name} commented on "${task.title}".`,
          resourceType: 'task',
          resourceId: task._id,
        })
      )
    );

    await notifyMentions({
      mentioned: mentions,
      authorId: req.user._id,
      authorName: req.user.name,
      workspaceId: task.workspaceId,
      where: `on "${task.title}"`,
      content,
      taskId: task._id,
    });

    // Real-time broadcasts (Milestone 12)
    emitToTask(task._id.toString(), 'comment:created', populatedComment);
    emitToWorkspace(task.workspaceId.toString(), 'activity:new', activity);
    notifications.forEach((notif) => {
      emitToUser(notif.recipientId.toString(), 'notification:new', notif);
    });

    return sendSuccess(res, 201, 'Comment posted successfully', {
      comment: populatedComment,
    });
  } catch (error) {
    next(error);
  }
};

// 2. List comments for a task
export const getCommentsByTask = async (req, res, next) => {
  try {
    const taskId = req.task._id;
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 50));
    const skip = (page - 1) * limit;

    const total = await Comment.countDocuments({ taskId });
    const comments = await Comment.find({ taskId })
      .populate('authorId', 'name email avatar')
      .sort({ createdAt: 1 })
      .skip(skip)
      .limit(limit);

    return sendSuccess(res, 200, 'Comments retrieved successfully', {
      comments,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1,
      },
    });
  } catch (error) {
    next(error);
  }
};

// 3. Edit comment (author only or superadmin)
export const updateComment = async (req, res, next) => {
  try {
    const { commentId } = req.params;
    const { content } = req.body;

    if (!commentId || !mongoose.Types.ObjectId.isValid(commentId)) {
      return next(new AppError('A valid Comment ID is required', 400));
    }

    const comment = await Comment.findById(commentId);
    if (!comment) {
      return next(new AppError('Comment not found', 404));
    }

    if (req.user.isSuperAdmin) {
      return next(
        new AppError('Super Admin cannot edit comments. Super Admin is in read-only observation mode.', 403)
      );
    }

    // Only author can edit - and only while still a member of the workspace
    const isAuthor = comment.authorId.toString() === req.user._id.toString();
    if (!isAuthor) {
      return next(new AppError('You can only edit your own comments', 403));
    }
    const stillMember = await Membership.exists({
      workspaceId: comment.workspaceId,
      userId: req.user._id,
    });
    if (!stillMember) {
      return next(new AppError('You are no longer a member of this workspace', 403));
    }

    const mentions = await resolveMentions({ content, ids: req.body.mentions, workspaceId: comment.workspaceId });
    const before = new Set((comment.mentions || []).map(String));
    const added = mentions.filter((m) => !before.has(String(m)));

    comment.content = content;
    comment.mentions = mentions;
    await comment.save();

    // Editing only notifies people who were not mentioned before
    if (added.length) {
      const task = await Task.findById(comment.taskId).select('title workspaceId');
      await notifyMentions({
        mentioned: mentions,
        only: added,
        authorId: req.user._id,
        authorName: req.user.name,
        workspaceId: comment.workspaceId,
        where: `on "${task?.title || 'a task'}"`,
        content,
        taskId: comment.taskId,
      });
    }

    const populated = await Comment.findById(comment._id).populate(
      'authorId',
      'name email avatar'
    );

    // Broadcast update
    emitToTask(comment.taskId.toString(), 'comment:updated', populated);

    return sendSuccess(res, 200, 'Comment updated successfully', {
      comment: populated,
    });
  } catch (error) {
    next(error);
  }
};

// 4. Delete comment (author or workspace owner/admin)
export const deleteComment = async (req, res, next) => {
  try {
    if (req.user.isSuperAdmin) {
      return next(
        new AppError('Super Admin cannot delete comments. Super Admin is in read-only observation mode.', 403)
      );
    }

    const { commentId } = req.params;

    if (!commentId || !mongoose.Types.ObjectId.isValid(commentId)) {
      return next(new AppError('A valid Comment ID is required', 400));
    }

    const comment = await Comment.findById(commentId);
    if (!comment) {
      return next(new AppError('Comment not found', 404));
    }

    const isAuthor = comment.authorId.toString() === req.user._id.toString();

    // Everyone (author included) must still belong to the workspace
    const membership = await Membership.findOne({
      workspaceId: comment.workspaceId,
      userId: req.user._id,
    });
    if (!membership) {
      return next(new AppError('You do not have permission to delete this comment', 403));
    }

    // Non-authors need moderator rights
    if (!isAuthor && ![ROLES.OWNER, ROLES.ADMIN].includes(membership.role)) {
      return next(
        new AppError('You do not have permission to delete this comment', 403)
      );
    }

    await Comment.findByIdAndDelete(commentId);

    // Broadcast deletion
    emitToTask(comment.taskId.toString(), 'comment:deleted', { commentId });

    return sendSuccess(res, 200, 'Comment deleted successfully', null);
  } catch (error) {
    next(error);
  }
};
