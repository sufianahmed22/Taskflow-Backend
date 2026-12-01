import mongoose from 'mongoose';
import { ProblemFlag } from '../models/ProblemFlag.js';
import { Task } from '../models/Task.js';
import { Project } from '../models/Project.js';
import { Workspace } from '../models/Workspace.js';
import { Membership } from '../models/Membership.js';
import { Notification } from '../models/Notification.js';
import { Activity } from '../models/Activity.js';
import { ROLES, NOTIFICATION_TYPES, ACTIVITY_ACTIONS } from '../utils/constants.js';
import { AppError } from '../utils/appError.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { emitToWorkspace, emitToUser } from '../socket.js';
import { sendPushNotification } from '../services/pushService.js';

// 1. Team member flags a problem on a task
export const flagTaskProblem = async (req, res, next) => {
  try {
    if (req.user.isSuperAdmin) {
      return next(
        new AppError(
          'Super Admin cannot flag task problems. Super Admin is in read-only observation mode.',
          403
        )
      );
    }

    const { taskId } = req.params;
    const { reason } = req.body;

    if (!reason || !reason.trim()) {
      return next(new AppError('A clear reason explaining the problem or blocker is required', 400));
    }

    const task = await Task.findById(taskId);
    if (!task) {
      return next(new AppError('Task not found', 404));
    }

    const project = await Project.findById(task.projectId);
    if (!project) {
      return next(new AppError('Associated project not found', 404));
    }

    // One open flag per user per task
    const duplicate = await ProblemFlag.findOne({
      taskId: task._id,
      flaggedBy: req.user._id,
      status: { $ne: 'resolved' },
    });
    if (duplicate) {
      return next(new AppError('You already have an unresolved problem flag on this task', 409));
    }

    // Create problem flag
    const flag = await ProblemFlag.create({
      taskId: task._id,
      projectId: task.projectId,
      workspaceId: task.workspaceId,
      flaggedBy: req.user._id,
      reason: reason.trim(),
      status: 'open',
    });

    // Update task flag status
    task.isFlagged = true;
    task.activeProblemFlagId = flag._id;
    await task.save();

    // Populate flag details
    const populatedFlag = await ProblemFlag.findById(flag._id)
      .populate('flaggedBy', 'name email avatar')
      .populate('taskId', 'title status priority');

    // Notify Project Supervisor
    if (
      project.supervisorId &&
      project.supervisorId.toString() !== req.user._id.toString()
    ) {
      await Notification.create({
        recipientId: project.supervisorId,
        senderId: req.user._id,
        type: NOTIFICATION_TYPES.TASK_STATUS_CHANGED,
        kind: 'flag_raised',
        taskId: task._id,
        workspaceId: task.workspaceId,
        title: `🚨 Blocker Flagged on "${task.title}"`,
        message: `${req.user.name} reported a problem: "${reason.trim()}"`,
        resourceType: 'task',
        resourceId: task._id,
      });

      emitToUser(project.supervisorId, 'notification:new', {
        title: `🚨 Blocker Flagged on "${task.title}"`,
        taskId: task._id,
      });

      sendPushNotification(project.supervisorId, {
        title: `🚨 Blocker Flagged on "${task.title}"`,
        body: `${req.user.name} reported a problem: "${reason.trim()}"`,
        url: `/tasks?taskId=${task._id}`,
      }).catch(() => {});
    }

    // Broadcast real-time update to workspace
    emitToWorkspace(task.workspaceId.toString(), 'task:problem_flagged', {
      taskId: task._id,
      flag: populatedFlag,
    });

    return sendSuccess(res, 201, 'Problem flagged and supervisor notified', {
      flag: populatedFlag,
      task,
    });
  } catch (error) {
    next(error);
  }
};

// 2. Supervisor answers the problem
export const answerProblemAsSupervisor = async (req, res, next) => {
  try {
    if (req.user.isSuperAdmin) {
      return next(
        new AppError('Super Admin cannot answer problems. Super Admin is in read-only observation mode.', 403)
      );
    }

    const { flagId } = req.params;
    const { answer, isCorrectSolution } = req.body;

    if (!answer || !answer.trim()) {
      return next(new AppError('A solution or guidance answer is required', 400));
    }

    const flag = await ProblemFlag.findById(flagId);
    if (!flag) {
      return next(new AppError('Problem flag record not found', 404));
    }

    let membership = req.membership;
    if (!membership) {
      membership = await Membership.findOne({
        workspaceId: flag.workspaceId,
        userId: req.user._id,
      });
      req.membership = membership;
    }

    if (!membership) {
      return next(new AppError('You do not have permission in this workspace', 403));
    }

    const project = await Project.findById(flag.projectId);
    const isSupervisor = project?.supervisorId?.toString() === req.user._id.toString();
    const isOwnerOrAdmin = [ROLES.OWNER, ROLES.ADMIN].includes(membership.role);

    if (!isSupervisor && !isOwnerOrAdmin) {
      return next(
        new AppError('Only the Project Supervisor or Workspace Admin can provide supervisor answers', 403)
      );
    }

    flag.supervisorResponse = answer.trim();
    flag.supervisorAnsweredBy = req.user._id;
    flag.supervisorAnsweredAt = new Date();
    flag.isSupervisorVerified = !!isCorrectSolution;
    flag.status = 'supervisor_answered';
    await flag.save();

    const populatedFlag = await ProblemFlag.findById(flag._id)
      .populate('flaggedBy', 'name email avatar')
      .populate('supervisorAnsweredBy', 'name email avatar')
      .populate('taskId', 'title status');

    const task = await Task.findById(flag.taskId);

    // Notify the team member who flagged the problem
    if (flag.flaggedBy.toString() !== req.user._id.toString()) {
      await Notification.create({
        recipientId: flag.flaggedBy,
        senderId: req.user._id,
        type: NOTIFICATION_TYPES.TASK_STATUS_CHANGED,
        kind: 'flag_answered',
        taskId: flag.taskId,
        workspaceId: flag.workspaceId,
        title: `💡 Supervisor Solution Provided`,
        message: `Supervisor ${req.user.name} answered your blocker on "${task?.title || 'task'}".`,
        resourceType: 'task',
        resourceId: flag.taskId,
      });

      emitToUser(flag.flaggedBy, 'notification:new', {
        title: `💡 Supervisor Solution Provided`,
        taskId: flag.taskId,
      });

      sendPushNotification(flag.flaggedBy, {
        title: `💡 Supervisor Solution Provided`,
        body: `Supervisor ${req.user.name} provided guidance for "${task?.title || 'task'}".`,
        url: `/tasks?taskId=${flag.taskId}`,
      }).catch(() => {});
    }

    emitToWorkspace(flag.workspaceId.toString(), 'task:problem_answered', {
      flag: populatedFlag,
    });

    return sendSuccess(res, 200, 'Supervisor guidance recorded and team member notified', {
      flag: populatedFlag,
    });
  } catch (error) {
    next(error);
  }
};

// 3. Supervisor escalates problem to Workspace Owner
export const escalateProblemToOwner = async (req, res, next) => {
  try {
    if (req.user.isSuperAdmin) {
      return next(
        new AppError('Super Admin cannot escalate problems. Super Admin is in read-only observation mode.', 403)
      );
    }

    const { flagId } = req.params;
    const { escalationNote } = req.body;

    const flag = await ProblemFlag.findById(flagId);
    if (!flag) {
      return next(new AppError('Problem flag record not found', 404));
    }

    let membership = req.membership;
    if (!membership) {
      membership = await Membership.findOne({
        workspaceId: flag.workspaceId,
        userId: req.user._id,
      });
      req.membership = membership;
    }

    if (!membership) {
      return next(new AppError('You do not have permission in this workspace', 403));
    }

    const project = await Project.findById(flag.projectId);
    const isSupervisor = project?.supervisorId?.toString() === req.user._id.toString();
    const isOwnerOrAdmin = [ROLES.OWNER, ROLES.ADMIN].includes(membership.role);

    if (!isSupervisor && !isOwnerOrAdmin) {
      return next(
        new AppError('Only the Project Supervisor can escalate problems to the Workspace Owner', 403)
      );
    }

    flag.escalatedToOwner = true;
    flag.escalationNote = (escalationNote || '').trim();
    flag.escalatedAt = new Date();
    flag.status = 'escalated_to_owner';
    await flag.save();

    const populatedFlag = await ProblemFlag.findById(flag._id)
      .populate('flaggedBy', 'name email avatar')
      .populate('supervisorAnsweredBy', 'name email avatar')
      .populate('taskId', 'title status');

    const task = await Task.findById(flag.taskId);

    // Find Workspace Owner
    const ownerMembership = await Membership.findOne({
      workspaceId: flag.workspaceId,
      role: ROLES.OWNER,
    });

    if (ownerMembership) {
      await Notification.create({
        recipientId: ownerMembership.userId,
        senderId: req.user._id,
        type: NOTIFICATION_TYPES.TASK_STATUS_CHANGED,
        kind: 'flag_escalated',
        taskId: flag.taskId,
        workspaceId: flag.workspaceId,
        title: `⚠️ Problem Escalated to Owner`,
        message: `Supervisor escalated blocker on "${task?.title || 'task'}": "${flag.escalationNote}"`,
        resourceType: 'task',
        resourceId: flag.taskId,
      });

      emitToUser(ownerMembership.userId, 'notification:new', {
        title: `⚠️ Problem Escalated to Owner`,
        taskId: flag.taskId,
      });

      sendPushNotification(ownerMembership.userId, {
        title: `⚠️ Problem Escalated to Owner`,
        body: `Supervisor escalated blocker on "${task?.title || 'task'}": "${flag.escalationNote}"`,
        url: `/tasks?taskId=${flag.taskId}`,
      }).catch(() => {});
    }

    emitToWorkspace(flag.workspaceId.toString(), 'task:problem_escalated', {
      flag: populatedFlag,
    });

    return sendSuccess(res, 200, 'Problem escalated to Workspace Owner', {
      flag: populatedFlag,
    });
  } catch (error) {
    next(error);
  }
};

// 4. Workspace Owner answers escalated problem
export const answerProblemAsOwner = async (req, res, next) => {
  try {
    if (req.user.isSuperAdmin) {
      return next(
        new AppError('Super Admin cannot answer problems. Super Admin is in read-only observation mode.', 403)
      );
    }

    const { flagId } = req.params;
    const { answer } = req.body;

    if (!answer || !answer.trim()) {
      return next(new AppError('An authoritative owner answer is required', 400));
    }

    const flag = await ProblemFlag.findById(flagId);
    if (!flag) {
      return next(new AppError('Problem flag record not found', 404));
    }

    let membership = req.membership;
    if (!membership) {
      membership = await Membership.findOne({
        workspaceId: flag.workspaceId,
        userId: req.user._id,
      });
      req.membership = membership;
    }

    // Role check: Only Workspace Owner
    if (!membership || membership.role !== ROLES.OWNER) {
      return next(
        new AppError('Only the Workspace Owner has permission to provide owner resolutions', 403)
      );
    }

    flag.ownerResponse = answer.trim();
    flag.ownerAnsweredBy = req.user._id;
    flag.ownerAnsweredAt = new Date();
    flag.status = 'owner_answered';
    await flag.save();

    const populatedFlag = await ProblemFlag.findById(flag._id)
      .populate('flaggedBy', 'name email avatar')
      .populate('supervisorAnsweredBy', 'name email avatar')
      .populate('ownerAnsweredBy', 'name email avatar')
      .populate('taskId', 'title status');

    const project = await Project.findById(flag.projectId);
    const task = await Task.findById(flag.taskId);

    // Notify Supervisor & Team Member
    const recipients = [flag.flaggedBy];
    if (project?.supervisorId) recipients.push(project.supervisorId);

    for (const recipientId of recipients) {
      if (recipientId.toString() !== req.user._id.toString()) {
        await Notification.create({
          recipientId,
          senderId: req.user._id,
          type: NOTIFICATION_TYPES.TASK_STATUS_CHANGED,
          kind: 'flag_answered',
          taskId: flag.taskId,
          workspaceId: flag.workspaceId,
          title: `👑 Owner Resolution Provided`,
          message: `Workspace Owner resolved blocker on "${task?.title || 'task'}".`,
          resourceType: 'task',
          resourceId: flag.taskId,
        });

        emitToUser(recipientId, 'notification:new', {
          title: `👑 Owner Resolution Provided`,
          taskId: flag.taskId,
        });

        sendPushNotification(recipientId, {
          title: `👑 Owner Resolution Provided`,
          body: `Workspace Owner resolved blocker on "${task?.title || 'task'}".`,
          url: `/tasks?taskId=${flag.taskId}`,
        }).catch(() => {});
      }
    }

    emitToWorkspace(flag.workspaceId.toString(), 'task:problem_owner_answered', {
      flag: populatedFlag,
    });

    return sendSuccess(res, 200, 'Owner resolution provided and team notified', {
      flag: populatedFlag,
    });
  } catch (error) {
    next(error);
  }
};

// 5. Mark problem as resolved
export const resolveProblemFlag = async (req, res, next) => {
  try {
    if (req.user.isSuperAdmin) {
      return next(
        new AppError('Super Admin cannot resolve problems. Super Admin is in read-only observation mode.', 403)
      );
    }

    const { flagId } = req.params;

    const flag = await ProblemFlag.findById(flagId);
    if (!flag) {
      return next(new AppError('Problem flag record not found', 404));
    }

    let membership = req.membership;
    if (!membership) {
      membership = await Membership.findOne({
        workspaceId: flag.workspaceId,
        userId: req.user._id,
      });
      req.membership = membership;
    }

    if (!membership) {
      return next(new AppError('You do not have permission in this workspace', 403));
    }

    const project = await Project.findById(flag.projectId);
    const isFlagAuthor = flag.flaggedBy.toString() === req.user._id.toString();
    const isSupervisor = project?.supervisorId?.toString() === req.user._id.toString();
    const isOwnerOrAdmin = [ROLES.OWNER, ROLES.ADMIN].includes(membership.role);

    if (!isFlagAuthor && !isSupervisor && !isOwnerOrAdmin) {
      return next(
        new AppError(
          'Only the team member who flagged the problem, the project supervisor, or the workspace owner can mark it resolved',
          403
        )
      );
    }

    flag.status = 'resolved';
    flag.resolvedAt = new Date();
    flag.resolvedBy = req.user._id;
    await flag.save();

    // Clear active flag on task
    const task = await Task.findById(flag.taskId);
    if (task) {
      // Only clear the task flag when no other unresolved flag remains
      const stillOpen = await ProblemFlag.findOne({
        taskId: task._id,
        status: { $ne: 'resolved' },
        _id: { $ne: flag._id },
      }).sort({ createdAt: -1 });
      task.isFlagged = Boolean(stillOpen);
      task.activeProblemFlagId = stillOpen ? stillOpen._id : null;
      await task.save();
    }

    const populatedFlag = await ProblemFlag.findById(flag._id)
      .populate('flaggedBy', 'name email avatar')
      .populate('supervisorAnsweredBy', 'name email avatar')
      .populate('ownerAnsweredBy', 'name email avatar')
      .populate('resolvedBy', 'name email avatar')
      .populate('taskId', 'title status');

    emitToWorkspace(flag.workspaceId.toString(), 'task:problem_resolved', {
      flagId: flag._id,
      taskId: flag.taskId,
      flag: populatedFlag,
    });

    return sendSuccess(res, 200, 'Problem marked as resolved and task unblocked', {
      flag: populatedFlag,
      task,
    });
  } catch (error) {
    next(error);
  }
};

// 6. Get all problem flags for a task
export const getTaskFlags = async (req, res, next) => {
  try {
    const { taskId } = req.params;

    const flags = await ProblemFlag.find({ taskId })
      .populate('flaggedBy', 'name email avatar')
      .populate('supervisorAnsweredBy', 'name email avatar')
      .populate('ownerAnsweredBy', 'name email avatar')
      .populate('resolvedBy', 'name email avatar')
      .sort({ createdAt: -1 });

    return sendSuccess(res, 200, 'Task problem flags retrieved', { flags });
  } catch (error) {
    next(error);
  }
};

// 7. Get all problem flags for a project
export const getProjectFlags = async (req, res, next) => {
  try {
    const { projectId } = req.params;

    const flags = await ProblemFlag.find({ projectId })
      .populate('taskId', 'title status priority')
      .populate('flaggedBy', 'name email avatar')
      .populate('supervisorAnsweredBy', 'name email avatar')
      .populate('ownerAnsweredBy', 'name email avatar')
      .populate('resolvedBy', 'name email avatar')
      .sort({ createdAt: -1 });

    return sendSuccess(res, 200, 'Project problem flags retrieved', { flags });
  } catch (error) {
    next(error);
  }
};
