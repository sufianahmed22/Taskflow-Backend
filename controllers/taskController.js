import mongoose from 'mongoose';
import { Task } from '../models/Task.js';
import { Project } from '../models/Project.js';
import { User } from '../models/User.js';
import { Membership } from '../models/Membership.js';
import { Activity } from '../models/Activity.js';
import { Notification } from '../models/Notification.js';
import { ROLES, TASK_STATUS, TASK_PRIORITY, NOTIFICATION_TYPES, ACTIVITY_ACTIONS } from '../utils/constants.js';
import { AppError } from '../utils/appError.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { emitToWorkspace, emitToUser } from '../socket.js';
import { sendPushNotification } from '../services/pushService.js';
import { getPointRules, recordPoints } from '../services/pointsLedger.js';
import { awardBadges } from '../services/badges.js';
import { asSafeString, escapeRegex } from '../utils/safeInput.js';
import { deleteTasksCascade } from '../utils/cascade.js';
import { normalizeLabels, uniqueIds } from '../utils/labels.js';
import { resolveTimeZone, dayBounds, weekBounds } from '../utils/timeUtils.js';
import { isWeekLocked } from '../services/timesheets.js';
import { validateBlockers, assertNotBlocked, notifyUnblocked } from '../services/dependencies.js';
import { reopenProjectIfCompleted } from '../services/projectProgress.js';
import { buildRecurrence, assertSeriesRoom, previewDates } from '../services/recurringTasks.js';

// Status transitions shared by updateTask and updateTaskPosition:
//  - only the project supervisor or a workspace Owner/Admin may put a task straight into `done`
//    (everyone else must go through the review workflow).
//  - Entering `in-review` always opens a review (reviewStatus = pending_review) so that the
//    supervisor can pass/reject it; leaving review/done clears a stale review state.
export const applyStatusChange = async (req, task, newStatus) => {
  if (!newStatus || newStatus === task.status) return false;
  await assertNotBlocked(task, newStatus);

  if (newStatus === TASK_STATUS.DONE) {
    const project = await Project.findById(task.projectId).select('supervisorId');
    const isSupervisor = project?.supervisorId?.toString() === req.user._id.toString();
    const privileged = [ROLES.OWNER, ROLES.ADMIN].includes(req.membership?.role);
    if (!isSupervisor && !privileged) {
      throw new AppError(
        'Only the project supervisor or a workspace Owner/Admin can mark a task as done. Submit it for review instead.',
        403
      );
    }
    // Closed directly by a reviewer: there is no pending review any more (and no points are awarded)
    if (task.reviewStatus === 'pending_review') task.reviewStatus = 'none';
  } else if (newStatus === TASK_STATUS.IN_REVIEW) {
    task.reviewStatus = 'pending_review';
  } else if (['pending_review', 'passed'].includes(task.reviewStatus)) {
    task.reviewStatus = 'none';
  }

  // A finished task moved back opens a completed project again
  if (task.status === TASK_STATUS.DONE) {
    await reopenProjectIfCompleted(task.projectId, req.user._id, 'a finished task was moved back');
  }
  task.status = newStatus;
  return true;
};

export const createTask = async (req, res, next) => {
  try {
    const { projectId } = req.params;
    const {
      title,
      description,
      status = TASK_STATUS.TODO,
      priority = TASK_PRIORITY.MEDIUM,
      assigneeIds: rawAssigneeIds = [],
      dueDate,
      labels: rawLabels = [],
      subtasks = [],
      isDailyTask = false,
      dailyDeadline,
      recurrence: recurrenceInput,
      blockedBy: rawBlockedBy = [],
    } = req.body;

    if (recurrenceInput && isDailyTask) {
      return next(new AppError('A 24-hour task cannot repeat. Pick one or the other.', 400));
    }

    const assigneeIds = uniqueIds(rawAssigneeIds);
    const labels = normalizeLabels(rawLabels);

    if (req.user.isSuperAdmin) {
      return next(
        new AppError('Super Admin cannot create tasks. Super Admin is in read-only observation mode.', 403)
      );
    }

    const project = await Project.findById(projectId);
    if (!project) {
      return next(new AppError('Project not found', 404));
    }

    // Verify workspace membership
    const membership = await Membership.findOne({
      workspaceId: project.workspaceId,
      userId: req.user._id,
    });

    if (!membership) {
      return next(
        new AppError('You do not have permission to create tasks in this project', 403)
      );
    }

    // Only the Owner, an Admin or this project's supervisor add tasks. Team members work on the tasks they are given.
    const canAddTasks =
      [ROLES.OWNER, ROLES.ADMIN].includes(membership.role) ||
      (project.supervisorId && String(project.supervisorId) === String(req.user._id));
    if (!canAddTasks) {
      return next(new AppError('Only the Owner, an Admin or the project supervisor can add tasks.', 403));
    }

    // Validate assigneeIds belong to workspace & cannot assign Super Admin
    if (assigneeIds.length > 0) {
      const superAdminAssignee = await User.findOne({
        _id: { $in: assigneeIds },
        isSuperAdmin: true,
      });

      if (superAdminAssignee) {
        return next(
          new AppError('Cannot assign tasks to Super Admin. Super Admin is an independent platform observer.', 400)
        );
      }

      const validMembers = await Membership.find({
        workspaceId: project.workspaceId,
        userId: { $in: assigneeIds },
      });

      if (validMembers.length !== assigneeIds.length) {
        return next(
          new AppError('One or more assignees are not members of this workspace', 400)
        );
      }
    }

    // Auto-calculate position: place at the bottom of the target status column
    const highestTask = await Task.findOne({
      projectId,
      status,
    }).sort({ position: -1 });

    const position = highestTask ? highestTask.position + 1 : 0;

    let computedDeadline = null;
    if (isDailyTask) {
      computedDeadline = dailyDeadline
        ? new Date(dailyDeadline)
        : new Date(Date.now() + 24 * 60 * 60 * 1000);
    }

    let recurrence;
    if (recurrenceInput) {
      await assertSeriesRoom(project.workspaceId);
      recurrence = buildRecurrence({ input: recurrenceInput, timeZone: req.user.timeZone });
    }

    const blockedBy = await validateBlockers({ projectId, blockerIds: rawBlockedBy });
    if (blockedBy.length && status !== TASK_STATUS.TODO) {
      return next(new AppError('A task that waits for others must start in To Do.', 409));
    }

    const task = await Task.create({
      workspaceId: project.workspaceId,
      projectId,
      blockedBy,
      title,
      description: description || '',
      status,
      priority,
      assigneeIds,
      createdBy: req.user._id,
      dueDate: dueDate ? new Date(dueDate) : computedDeadline,
      isDailyTask: !!isDailyTask,
      dailyDeadline: computedDeadline,
      position,
      labels,
      subtasks,
      ...(recurrence ? { recurrence } : {}),
    });

    // Record activity
    await Activity.create({
      workspaceId: project.workspaceId,
      projectId,
      taskId: task._id,
      actorId: req.user._id,
      action: ACTIVITY_ACTIONS.TASK_CREATED,
      metadata: { taskTitle: task.title, status: task.status, priority: task.priority },
    });

    // Create notifications for assignees (excluding self)
    if (assigneeIds.length > 0) {
      const eligibleAssignees = assigneeIds.filter(
        (id) => id.toString() !== req.user._id.toString()
      );
      const notificationPromises = eligibleAssignees.map((recipientId) =>
        Notification.create({
          recipientId,
          workspaceId: project.workspaceId,
          type: NOTIFICATION_TYPES.TASK_ASSIGNED,
          kind: 'assigned',
          title: 'Assigned to Task',
          message: `${req.user.name} assigned you to "${task.title}".`,
          resourceType: 'task',
          resourceId: task._id,
        })
      );
      await Promise.all(notificationPromises);

      // Trigger Web Push Notifications
      for (const recipientId of eligibleAssignees) {
        sendPushNotification(recipientId, {
          title: '📋 New Task Assigned',
          body: `${req.user.name} assigned you to "${task.title}".`,
          url: `/tasks?taskId=${task._id}`,
        }).catch(() => {});
      }
    }

    // A new task in a completed project puts the project back in progress
    await reopenProjectIfCompleted(project._id, req.user._id, 'a task was added');

    const populatedTask = await Task.findById(task._id)
      .populate('assigneeIds', 'name email avatar')
      .populate('createdBy', 'name email avatar')
      .populate('projectId', 'name color status')
      .populate('blockedBy', 'title status');

    // Real-time broadcast (Milestone 12)
    emitToWorkspace(project.workspaceId.toString(), 'task:created', populatedTask);

    return sendSuccess(res, 201, 'Task created successfully', {
      task: populatedTask,
    });
  } catch (error) {
    next(error);
  }
};

// Helper to build task filters, sort, and pagination (Milestone 9)
const buildTaskQuery = (baseFilter, queryParams) => {
  const {
    status,
    priority,
    assigneeId,
    search,
    label,
    dueBefore,
    dueAfter,
    sortBy = 'position',
    sortOrder = 'asc',
    page,
    limit,
  } = queryParams;

  const filter = { ...baseFilter };
  filter.archivedAt = queryParams.archived === 'true' ? { $ne: null } : null;

  if (status && Object.values(TASK_STATUS).includes(status)) {
    filter.status = status;
  }

  if (priority && Object.values(TASK_PRIORITY).includes(priority)) {
    filter.priority = priority;
  }

  if (typeof assigneeId === 'string' && mongoose.Types.ObjectId.isValid(assigneeId)) {
    filter.assigneeIds = assigneeId;
  }

  const cleanLabel = asSafeString(label, { field: 'label', maxLength: 50 });
  if (cleanLabel) {
    filter.labels = cleanLabel.toLowerCase();
  }

  const parseDate = (value, field) => {
    const text = asSafeString(value, { field, maxLength: 40 });
    if (!text) return null;
    const date = new Date(text);
    if (Number.isNaN(date.getTime())) {
      throw new AppError(`Invalid ${field}: expected a valid date.`, 400);
    }
    return date;
  };
  const before = parseDate(dueBefore, 'dueBefore');
  const after = parseDate(dueAfter, 'dueAfter');
  if (before || after) {
    filter.dueDate = {};
    if (before) filter.dueDate.$lte = before;
    if (after) filter.dueDate.$gte = after;
  }

  // Search text is escaped and matched literally (no regex injection / ReDoS)
  const cleanSearch = asSafeString(search, { field: 'search' });
  if (cleanSearch) {
    const safe = escapeRegex(cleanSearch);
    filter.$or = [
      { title: { $regex: safe, $options: 'i' } },
      { description: { $regex: safe, $options: 'i' } },
      { labels: { $regex: safe, $options: 'i' } },
    ];
  }

  // Validate sort field to prevent arbitrary injections
  const ALLOWED_SORT_FIELDS = {
    position: 'position',
    createdAt: 'createdAt',
    updatedAt: 'updatedAt',
    dueDate: 'dueDate',
    priority: 'priority',
    title: 'title',
  };

  const sortField = ALLOWED_SORT_FIELDS[sortBy] || 'position';
  const order = sortOrder === 'desc' ? -1 : 1;
  const sort = { [sortField]: order };
  if (sortField === 'position') {
    sort.createdAt = -1;
  }

  // Pagination config
  const isPaginated = page !== undefined || limit !== undefined;
  const pageNum = Math.max(1, parseInt(page, 10) || 1);
  const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
  const skip = (pageNum - 1) * limitNum;

  return { filter, sort, isPaginated, pageNum, limitNum, skip };
};

// 2. List Tasks in a Project (with Search, Filtering, Sorting, and Pagination)
export const getTasksByProject = async (req, res, next) => {
  try {
    const { projectId } = req.params;
    const { filter, sort, isPaginated, pageNum, limitNum, skip } = buildTaskQuery(
      { projectId },
      req.query
    );

    const total = await Task.countDocuments(filter);

    let query = Task.find(filter)
      .populate('assigneeIds', 'name email avatar')
      .populate('createdBy', 'name email avatar')
      .populate('projectId', 'name color status')
      .populate('blockedBy', 'title status')
      .sort(sort);

    if (isPaginated) {
      query = query.skip(skip).limit(limitNum);
    }

    const tasks = await query;
    const totalPages = isPaginated ? Math.ceil(total / limitNum) : 1;

    return sendSuccess(res, 200, 'Project tasks retrieved successfully', {
      tasks,
      pagination: {
        page: isPaginated ? pageNum : 1,
        limit: isPaginated ? limitNum : total,
        total,
        totalPages,
        hasNextPage: isPaginated ? pageNum < totalPages : false,
        hasPrevPage: isPaginated ? pageNum > 1 : false,
      },
    });
  } catch (error) {
    next(error);
  }
};

// 3. List Tasks in a Workspace (Board & List view with Search & Filters)
export const getTasksByWorkspace = async (req, res, next) => {
  try {
    const workspaceId = req.workspace._id;
    const baseFilter = { workspaceId };

    if (req.query.projectId && mongoose.Types.ObjectId.isValid(req.query.projectId)) {
      baseFilter.projectId = req.query.projectId;
    }

    const { filter, sort, isPaginated, pageNum, limitNum, skip } = buildTaskQuery(
      baseFilter,
      req.query
    );

    // Filters used by saved views
    const now = new Date();
    const timeZone = resolveTimeZone(req.query.tz || req.headers['x-timezone'] || req.user.timeZone);
    if (req.query.overdue === 'true') {
      filter.dueDate = { ...(filter.dueDate || {}), $lt: now };
      filter.status = filter.status || { $ne: TASK_STATUS.DONE };
    }
    if (req.query.dueThisWeek === 'true') {
      const { start, end } = weekBounds(now, timeZone);
      filter.dueDate = { ...(filter.dueDate || {}), $gte: start, $lt: end };
      filter.status = filter.status || { $ne: TASK_STATUS.DONE };
    }
    if (req.query.waitingForMyReview === 'true') {
      const mine = await Project.find({ workspaceId, supervisorId: req.user._id }).select('_id');
      let ids = mine.map((p) => String(p._id));
      if (baseFilter.projectId) ids = ids.filter((id) => id === String(baseFilter.projectId));
      filter.projectId = { $in: ids };
      filter.reviewStatus = 'pending_review';
    }

    const total = await Task.countDocuments(filter);

    let query = Task.find(filter)
      .populate('assigneeIds', 'name email avatar')
      .populate('createdBy', 'name email avatar')
      .populate('projectId', 'name color status')
      .populate('blockedBy', 'title status')
      .sort(sort);

    if (isPaginated) {
      query = query.skip(skip).limit(limitNum);
    }

    const tasks = await query;
    const totalPages = isPaginated ? Math.ceil(total / limitNum) : 1;

    return sendSuccess(res, 200, 'Workspace tasks retrieved successfully', {
      tasks,
      pagination: {
        page: isPaginated ? pageNum : 1,
        limit: isPaginated ? limitNum : total,
        total,
        totalPages,
        hasNextPage: isPaginated ? pageNum < totalPages : false,
        hasPrevPage: isPaginated ? pageNum > 1 : false,
      },
    });
  } catch (error) {
    next(error);
  }
};

// 4. View Single Task
export const getTaskById = async (req, res, next) => {
  try {
    const task = await Task.findById(req.task._id)
      .populate('assigneeIds', 'name email avatar points')
      .populate('createdBy', 'name email avatar')
      .populate({
        path: 'projectId',
        select: 'name color status supervisorId',
        populate: {
          path: 'supervisorId',
          select: 'name email avatar',
        },
      })
      .populate('blockedBy', 'title status')
      .populate('activeTimers.userId', 'name email avatar')
      .populate('rejectionHistory.supervisorId', 'name email avatar');

    return sendSuccess(res, 200, 'Task retrieved successfully', { task });
  } catch (error) {
    next(error);
  }
};

// 5. Update Task
export const updateTask = async (req, res, next) => {
  try {
    if (req.user.isSuperAdmin) {
      return next(
        new AppError('Super Admin cannot edit tasks. Super Admin is in read-only observation mode.', 403)
      );
    }

    const task = req.task;
    const oldStatus = task.status;

    const {
      title,
      description,
      status,
      priority,
      assigneeIds: rawAssigneeIds,
      dueDate,
      labels: rawLabels,
      subtasks,
      position,
      isDailyTask,
      dailyDeadline,
      recurrence: recurrenceInput,
      blockedBy: rawBlockedBy,
    } = req.body;

    if (rawBlockedBy !== undefined) {
      task.blockedBy = await validateBlockers({ projectId: task.projectId, taskId: task._id, blockerIds: rawBlockedBy });
    }

    if (recurrenceInput !== undefined) {
      if (task.recurrenceParentId) {
        return next(new AppError('This task is one copy of a repeating task. Change the repeat on the first task of the series.', 400));
      }
      if (recurrenceInput === null) {
        task.recurrence = undefined; // stops the series; copies already made stay
      } else {
        if (isDailyTask || (isDailyTask === undefined && task.isDailyTask)) {
          return next(new AppError('A 24-hour task cannot repeat. Pick one or the other.', 400));
        }
        if (!task.recurrence?.active) await assertSeriesRoom(task.workspaceId, task._id);
        const existing = task.recurrence?.toObject ? task.recurrence.toObject() : task.recurrence;
        task.recurrence = buildRecurrence({ input: recurrenceInput, timeZone: req.user.timeZone, existing });
      }
    }
    if (isDailyTask && (task.recurrence || task.recurrenceParentId)) {
      return next(new AppError('A repeating task cannot be a 24-hour task.', 400));
    }

    const assigneeIds = rawAssigneeIds === undefined ? undefined : uniqueIds(rawAssigneeIds);
    const previousAssignees = (task.assigneeIds || []).map((a) => String(a._id || a));
    const labels = rawLabels === undefined ? undefined : normalizeLabels(rawLabels);

    if (title !== undefined) task.title = title;
    if (description !== undefined) task.description = description;
    if (priority !== undefined) task.priority = priority;
    if (dueDate !== undefined) task.dueDate = dueDate ? new Date(dueDate) : null;
    if (labels !== undefined) task.labels = labels;
    if (subtasks !== undefined) task.subtasks = subtasks;
    if (position !== undefined) task.position = position;
    if (isDailyTask !== undefined) {
      task.isDailyTask = isDailyTask;
      if (isDailyTask && !task.dailyDeadline) {
        task.dailyDeadline = new Date(Date.now() + 24 * 60 * 60 * 1000);
      }
    }
    if (dailyDeadline !== undefined) {
      task.dailyDeadline = dailyDeadline ? new Date(dailyDeadline) : null;
    }

    // Validate and update assignees if provided
    if (assigneeIds !== undefined) {
      if (assigneeIds.length > 0) {
        const superAdminAssignee = await User.findOne({
          _id: { $in: assigneeIds },
          isSuperAdmin: true,
        });

        if (superAdminAssignee) {
          return next(
            new AppError('Cannot assign tasks to Super Admin. Super Admin is an independent platform observer.', 400)
          );
        }

        const validMembers = await Membership.find({
          workspaceId: task.workspaceId,
          userId: { $in: assigneeIds },
        });

        if (validMembers.length !== assigneeIds.length) {
          return next(
            new AppError('One or more assignees are not members of this workspace', 400)
          );
        }
      }
      task.assigneeIds = assigneeIds;
    }

    // Status change handling
    if (status && status !== oldStatus) {
      await applyStatusChange(req, task, status);

      // Record activity
      await Activity.create({
        workspaceId: task.workspaceId,
        projectId: task.projectId,
        taskId: task._id,
        actorId: req.user._id,
        action: ACTIVITY_ACTIONS.TASK_STATUS_CHANGED,
        metadata: {
          taskTitle: task.title,
          oldStatus,
          newStatus: status,
        },
      });
    }

    await task.save();
    if (task.status === TASK_STATUS.DONE && oldStatus !== TASK_STATUS.DONE) await notifyUnblocked(task, req.user).catch((e) => console.error('[deps]', e.message));

    const populatedTask = await Task.findById(task._id)
      .populate('assigneeIds', 'name email avatar')
      .populate('createdBy', 'name email avatar')
      .populate('projectId', 'name color status')
      .populate('blockedBy', 'title status');

    // Notify people who were newly added as assignees (same behaviour as createTask)
    if (assigneeIds !== undefined) {
      const newlyAdded = assigneeIds.filter(
        (id) => !previousAssignees.includes(id) && id !== req.user._id.toString()
      );
      await Promise.all(
        newlyAdded.map((recipientId) =>
          Notification.create({
            recipientId,
            workspaceId: task.workspaceId,
            type: NOTIFICATION_TYPES.TASK_ASSIGNED,
            kind: 'assigned',
            title: 'Assigned to Task',
            message: `${req.user.name} assigned you to "${task.title}".`,
            resourceType: 'task',
            resourceId: task._id,
          })
        )
      );
      for (const recipientId of newlyAdded) {
        sendPushNotification(recipientId, {
          title: '📋 New Task Assigned',
          body: `${req.user.name} assigned you to "${task.title}".`,
          url: `/tasks?taskId=${task._id}`,
        }).catch(() => {});
      }
    }

    // Real-time broadcast (Milestone 12)
    emitToWorkspace(task.workspaceId.toString(), 'task:updated', populatedTask);

    return sendSuccess(res, 200, 'Task updated successfully', {
      task: populatedTask,
    });
  } catch (error) {
    next(error);
  }
};

// 6. Update Task Position & Column (Optimized for Drag and Drop)
export const updateTaskPosition = async (req, res, next) => {
  try {
    if (req.user.isSuperAdmin) {
      return next(
        new AppError('Super Admin cannot modify task positions. Super Admin is in read-only observation mode.', 403)
      );
    }

    const { status, position } = req.body;
    const task = req.task;
    const oldStatus = task.status;

    task.position = position;
    if (status && status !== oldStatus) {
      await applyStatusChange(req, task, status);

      // Record activity on status change
      await Activity.create({
        workspaceId: task.workspaceId,
        projectId: task.projectId,
        taskId: task._id,
        actorId: req.user._id,
        action: ACTIVITY_ACTIONS.TASK_STATUS_CHANGED,
        metadata: {
          taskTitle: task.title,
          oldStatus,
          newStatus: status,
        },
      });
    }

    await task.save();
    if (task.status === TASK_STATUS.DONE && oldStatus !== TASK_STATUS.DONE) await notifyUnblocked(task, req.user).catch((e) => console.error('[deps]', e.message));

    // Real-time broadcast (Milestone 12)
    emitToWorkspace(task.workspaceId.toString(), 'task:position_updated', {
      _id: task._id,
      status: task.status,
      position: task.position,
    });

    return sendSuccess(res, 200, 'Task position updated successfully', {
      task: {
        _id: task._id,
        status: task.status,
        position: task.position,
      },
    });
  } catch (error) {
    next(error);
  }
};

// 7. Delete Task
export const deleteTask = async (req, res, next) => {
  try {
    if (req.user.isSuperAdmin) {
      return next(
        new AppError('Super Admin cannot delete tasks. Super Admin is in read-only observation mode.', 403)
      );
    }

    const taskId = req.task._id;
    const workspaceId = req.task.workspaceId;

    await deleteTasksCascade([taskId]);

    // Real-time broadcast (Milestone 12)
    emitToWorkspace(workspaceId.toString(), 'task:deleted', { taskId: taskId.toString() });

    return sendSuccess(res, 200, 'Task deleted successfully', null);
  } catch (error) {
    next(error);
  }
};

// 8. Get Tasks Assigned to Current User (Milestone 14)
export const getMyAssignedTasks = async (req, res, next) => {
  try {
    // SuperAdmin has no assigned tasks
    if (req.user.isSuperAdmin) {
      return sendSuccess(res, 200, 'Assigned tasks retrieved successfully', {
        tasks: [],
        pagination: {
          page: 1,
          limit: 20,
          total: 0,
          totalPages: 1,
        },
      });
    }

    const userId = req.user._id;
    const { workspaceId, projectId, type = 'all', page = 1, limit = 20 } = req.query;

    const filter = { assigneeIds: userId, archivedAt: null };

    // Only tasks from workspaces the user is STILL a member of (a removed member must lose access)
    const memberships = await Membership.find({ userId }).select('workspaceId');
    const memberWorkspaceIds = memberships.map((m) => m.workspaceId.toString());

    if (typeof workspaceId === 'string' && mongoose.Types.ObjectId.isValid(workspaceId)) {
      if (!memberWorkspaceIds.includes(workspaceId)) {
        return next(new AppError('You are not a member of this workspace', 403));
      }
      filter.workspaceId = workspaceId;
    } else {
      filter.workspaceId = { $in: memberWorkspaceIds };
    }
    if (projectId && mongoose.Types.ObjectId.isValid(projectId)) {
      filter.projectId = projectId;
    }

    // Day boundaries are computed in the client's time zone (?tz= or X-Timezone header), UTC otherwise
    const timeZone = resolveTimeZone(req.query.tz || req.headers['x-timezone']);
    const { start: startOfToday, end: endOfToday } = dayBounds(new Date(), timeZone);

    if (type === 'today') {
      filter.status = { $ne: 'done' };
      filter.dueDate = { $gte: startOfToday, $lte: endOfToday };
    } else if (type === 'upcoming') {
      filter.status = { $ne: 'done' };
      filter.dueDate = { $gt: endOfToday };
    } else if (type === 'overdue') {
      filter.status = { $ne: 'done' };
      filter.dueDate = { $lt: startOfToday, $ne: null };
    } else if (type === 'completed') {
      filter.status = 'done';
    }

    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
    const skip = (pageNum - 1) * limitNum;

    const total = await Task.countDocuments(filter);
    const tasks = await Task.find(filter)
      .populate('projectId', 'name color')
      .populate('workspaceId', 'name')
      .sort({ dueDate: 1, createdAt: -1 })
      .skip(skip)
      .limit(limitNum);

    return sendSuccess(res, 200, 'Assigned tasks retrieved successfully', {
      tasks,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        totalPages: Math.ceil(total / limitNum) || 1,
      },
    });
  } catch (error) {
    next(error);
  }
};

// 9. Start Time Tracker for Task
export const startTimer = async (req, res, next) => {
  try {
    if (req.user.isSuperAdmin) {
      return next(
        new AppError('Super Admin cannot track time on tasks. Super Admin is in read-only observation mode.', 403)
      );
    }

    const task = req.task;
    const userId = req.user._id;

    if (await isWeekLocked({ workspaceId: task.workspaceId, userId, timeZone: req.user.timeZone })) {
      return next(new AppError('Your timesheet for this week is approved, so no more time can be added. Ask an Owner or an Admin if something is missing.', 409));
    }

    // Check if user already has an active timer on this task
    const existingIndex = task.activeTimers.findIndex(
      (t) => t.userId && t.userId.toString() === userId.toString()
    );

    if (existingIndex === -1) {
      task.activeTimers.push({
        userId,
        startedAt: new Date(),
      });
      await task.save();
    }

    emitToWorkspace(task.workspaceId, 'task:timer_started', {
      taskId: task._id,
      userId,
      activeTimers: task.activeTimers,
    });

    return sendSuccess(res, 200, 'Timer started successfully', {
      task,
    });
  } catch (error) {
    next(error);
  }
};

// 10. Stop Time Tracker for Task
export const stopTimer = async (req, res, next) => {
  try {
    if (req.user.isSuperAdmin) {
      return next(
        new AppError('Super Admin cannot track time on tasks. Super Admin is in read-only observation mode.', 403)
      );
    }

    const task = req.task;
    const userId = req.user._id;

    const activeIndex = task.activeTimers.findIndex(
      (t) => t.userId && t.userId.toString() === userId.toString()
    );

    if (activeIndex === -1) {
      return next(new AppError('No active timer running for your account on this task', 400));
    }

    const timer = task.activeTimers[activeIndex];
    const endedAt = new Date();

    // The week got approved while the timer was running: stop it, but do not change an approved week
    if (await isWeekLocked({ workspaceId: task.workspaceId, userId, timeZone: req.user.timeZone, at: endedAt })) {
      task.activeTimers.splice(activeIndex, 1);
      await task.save();
      emitToWorkspace(task.workspaceId, 'task:timer_stopped', { taskId: task._id, userId, durationSeconds: 0, totalDurationSeconds: task.totalDurationSeconds, activeTimers: task.activeTimers });
      return sendSuccess(res, 200, 'Timer stopped. Your timesheet for this week is approved, so this time was not added.', { task });
    }
    const durationSeconds = Math.max(
      1,
      Math.round((endedAt.getTime() - new Date(timer.startedAt).getTime()) / 1000)
    );

    task.timeLogs.push({
      userId,
      startedAt: timer.startedAt,
      endedAt,
      durationSeconds,
    });

    task.totalDurationSeconds = (task.totalDurationSeconds || 0) + durationSeconds;
    task.activeTimers.splice(activeIndex, 1);

    await task.save();

    emitToWorkspace(task.workspaceId, 'task:timer_stopped', {
      taskId: task._id,
      userId,
      durationSeconds,
      totalDurationSeconds: task.totalDurationSeconds,
      activeTimers: task.activeTimers,
    });

    return sendSuccess(res, 200, 'Timer stopped and duration logged', {
      task,
      loggedDuration: durationSeconds,
      totalDurationSeconds: task.totalDurationSeconds,
    });
  } catch (error) {
    next(error);
  }
};

// 11. Submit Task for Supervisor Review
export const submitForReview = async (req, res, next) => {
  try {
    if (req.user.isSuperAdmin) {
      return next(
        new AppError('Super Admin cannot submit tasks for review. Super Admin is in read-only observation mode.', 403)
      );
    }

    const task = req.task;

    if (task.status === TASK_STATUS.DONE) {
      return next(new AppError('This task is already completed. Reopen it before submitting it again.', 409));
    }

    await assertNotBlocked(task, TASK_STATUS.IN_REVIEW);
    const project = await Project.findById(task.projectId).populate('supervisorId', 'name email');

    task.status = TASK_STATUS.IN_REVIEW;
    task.reviewStatus = 'pending_review';
    await task.save();

    // Notify project supervisor if assigned and not self
    if (project?.supervisorId && project.supervisorId._id.toString() !== req.user._id.toString()) {
      await Notification.create({
        recipientId: project.supervisorId._id,
        senderId: req.user._id,
        type: NOTIFICATION_TYPES.TASK_STATUS_CHANGED,
        kind: 'review_requested',
        taskId: task._id,
        workspaceId: task.workspaceId,
        title: 'Task Ready for Review',
        message: `${req.user.name} submitted "${task.title}" for supervisor inspection.`,
      });
      emitToUser(project.supervisorId._id, 'notification:new', {
        title: 'Task Ready for Review',
        taskId: task._id,
      });
      sendPushNotification(project.supervisorId._id, {
        title: '🔍 Deliverable Ready for Review',
        body: `"${task.title}" was submitted for review by ${req.user.name}.`,
        url: `/tasks?taskId=${task._id}`,
      }).catch(() => {});
    }

    await Activity.create({
      workspaceId: task.workspaceId,
      projectId: task.projectId,
      taskId: task._id,
      actorId: req.user._id,
      action: ACTIVITY_ACTIONS.TASK_STATUS_CHANGED,
      metadata: {
        taskTitle: task.title,
        status: 'in-review',
        note: 'Submitted for supervisor review',
      },
    });

    emitToWorkspace(task.workspaceId, 'task:submitted_review', {
      taskId: task._id,
      reviewStatus: task.reviewStatus,
      status: task.status,
    });

    return sendSuccess(res, 200, 'Task submitted for supervisor review', { task });
  } catch (error) {
    next(error);
  }
};

// Shared permission check for pass / reject
const getReviewPermissions = async (req, task) => {
  const project = await Project.findById(task.projectId);
  const userId = req.user._id.toString();
  const isSupervisor = project?.supervisorId?.toString() === userId;
  const isOwnerOrAdmin = req.membership && [ROLES.OWNER, ROLES.ADMIN].includes(req.membership.role);
  const isAssignee = (task.assigneeIds || []).some((a) => (a._id || a).toString() === userId);
  return { project, isSupervisor, isOwnerOrAdmin, isAssignee };
};

// 12. Supervisor Approves & Passes Task (Awards the workspace's review points - once per task)
export const passReview = async (req, res, next) => {
  try {
    if (req.user.isSuperAdmin) {
      return next(
        new AppError('Super Admin cannot approve or pass tasks. Super Admin is in read-only observation mode.', 403)
      );
    }

    const task = req.task;
    const { isSupervisor, isOwnerOrAdmin, isAssignee } = await getReviewPermissions(req, task);

    // Permission check: Must be Project Supervisor or Workspace Owner/Admin
    if (!isSupervisor && !isOwnerOrAdmin) {
      return next(
        new AppError('Only the Project Supervisor or Workspace Admin can approve tasks', 403)
      );
    }

    // Nobody (except the workspace Owner) may approve work they are assigned to themselves
    if (isAssignee && req.membership.role !== ROLES.OWNER) {
      return next(new AppError('You cannot approve a task that is assigned to you.', 403));
    }

    // The task must actually be waiting for review
    if (task.reviewStatus !== 'pending_review') {
      return next(new AppError('This task is not waiting for review.', 409));
    }

    await assertNotBlocked(task, TASK_STATUS.DONE);

    // Atomically claim the review: only one request can flip pending_review -> passed
    const claim = await Task.updateOne(
      { _id: task._id, reviewStatus: 'pending_review' },
      { $set: { status: TASK_STATUS.DONE, reviewStatus: 'passed', supervisorNote: '', completedAt: new Date() } }
    );
    if (!claim.matchedCount) {
      return next(new AppError('This task has already been reviewed.', 409));
    }

    // Points are paid out once per task, ever (reopen -> resubmit -> pass cannot farm points)
    const award = await Task.updateOne(
      { _id: task._id, pointsAwardedAt: null },
      { $set: { pointsAwardedAt: new Date() } }
    );
    const pointsAwarded = award.matchedCount > 0;

    const updatedTask = await Task.findById(task._id);
    await notifyUnblocked(updatedTask, req.user).catch((e) => console.error('[deps]', e.message));

    const rules = await getPointRules(task.workspaceId);
    if (updatedTask.assigneeIds && updatedTask.assigneeIds.length > 0) {
      for (const assignee of updatedTask.assigneeIds) {
        const userId = assignee._id || assignee;
        const given = pointsAwarded
          ? await recordPoints({ userId, workspaceId: task.workspaceId, delta: rules.reviewPoints, reason: 'task_approved', taskId: task._id, actorId: req.user._id })
          : null;
        const user = given ? given.user : await User.findById(userId);
        const earned = Boolean(given);
        if (user) {
          await Notification.create({
            recipientId: user._id,
            senderId: req.user._id,
            type: NOTIFICATION_TYPES.TASK_STATUS_CHANGED,
            kind: 'review_result',
            taskId: task._id,
            workspaceId: task.workspaceId,
            title: earned ? `Task Approved! +${rules.reviewPoints} Points` : 'Task Approved!',
            message: earned
              ? `Supervisor approved "${task.title}". You earned ${rules.reviewPoints} points! Current balance: ${user.points} points.`
              : pointsAwarded && rules.reviewPoints === 0
                ? `Supervisor approved "${task.title}". (This workspace gives no points for approvals.)`
                : `Supervisor approved "${task.title}". (Points were already awarded for this task.)`,
          });
          emitToUser(user._id, 'notification:new', {
            title: earned ? `Task Approved! +${rules.reviewPoints} Points` : 'Task Approved!',
            points: user.points,
          });
          sendPushNotification(user._id, {
            title: earned ? `🎉 Deliverable Approved! +${rules.reviewPoints} Points` : '🎉 Deliverable Approved!',
            body: `Supervisor ${req.user.name} approved "${task.title}".${earned ? ` You earned +${rules.reviewPoints} points!` : ''}`,
            url: `/tasks?taskId=${task._id}`,
          }).catch(() => {});
        }
      }
    }

    // Badges never block an approval
    for (const assignee of updatedTask.assigneeIds || []) {
      await awardBadges({ userId: assignee._id || assignee, workspaceId: task.workspaceId }).catch((e) => console.error('[badges]', e.message));
    }

    await Activity.create({
      workspaceId: task.workspaceId,
      projectId: task.projectId,
      taskId: task._id,
      actorId: req.user._id,
      action: ACTIVITY_ACTIONS.TASK_STATUS_CHANGED,
      metadata: {
        taskTitle: task.title,
        status: 'done',
        reviewStatus: 'passed',
        supervisor: req.user.name,
      },
    });

    emitToWorkspace(task.workspaceId, 'task:review_passed', {
      taskId: task._id,
      reviewStatus: updatedTask.reviewStatus,
      status: updatedTask.status,
    });

    return sendSuccess(
      res,
      200,
      pointsAwarded ? 'Task approved and points awarded' : 'Task approved (points were already awarded earlier)',
      { task: updatedTask }
    );
  } catch (error) {
    next(error);
  }
};

// 13. Supervisor Rejects Task with Mandatory Note
export const rejectReview = async (req, res, next) => {
  try {
    if (req.user.isSuperAdmin) {
      return next(
        new AppError('Super Admin cannot reject tasks. Super Admin is in read-only observation mode.', 403)
      );
    }

    const { note } = req.body;
    if (!note || typeof note !== 'string' || !note.trim()) {
      return next(
        new AppError('A rejection note explaining what was wrong is required.', 400)
      );
    }

    const task = req.task;
    const { isSupervisor, isOwnerOrAdmin } = await getReviewPermissions(req, task);

    // Permission check
    if (!isSupervisor && !isOwnerOrAdmin) {
      return next(
        new AppError('Only the Project Supervisor or Workspace Admin can reject tasks', 403)
      );
    }

    if (task.reviewStatus !== 'pending_review') {
      return next(new AppError('This task is not waiting for review.', 409));
    }

    const cleanNote = note.trim().slice(0, 2000);

    // Atomically claim the review
    const claim = await Task.updateOne(
      { _id: task._id, reviewStatus: 'pending_review' },
      {
        $set: { status: TASK_STATUS.IN_PROGRESS, reviewStatus: 'rejected', supervisorNote: cleanNote },
        $push: { rejectionHistory: { supervisorId: req.user._id, note: cleanNote, date: new Date() } },
      }
    );
    if (!claim.matchedCount) {
      return next(new AppError('This task has already been reviewed.', 409));
    }

    const updatedTask = await Task.findById(task._id);

    // Notify assignees of rejection note
    if (updatedTask.assigneeIds && updatedTask.assigneeIds.length > 0) {
      for (const assignee of updatedTask.assigneeIds) {
        const userId = assignee._id || assignee;
        await Notification.create({
          recipientId: userId,
          senderId: req.user._id,
          type: NOTIFICATION_TYPES.TASK_STATUS_CHANGED,
          kind: 'review_result',
          taskId: task._id,
          workspaceId: task.workspaceId,
          title: 'Task Revision Required',
          message: `Supervisor rejected "${task.title}". Feedback: ${cleanNote}`,
        });
        emitToUser(userId, 'notification:new', {
          title: 'Task Revision Required',
          taskId: task._id,
          note: cleanNote,
        });
        sendPushNotification(userId, {
          title: '⚠️ Deliverable Revision Required',
          body: `Supervisor feedback on "${task.title}": ${cleanNote}`,
          url: `/tasks?taskId=${task._id}`,
        }).catch(() => {});
      }
    }

    await Activity.create({
      workspaceId: task.workspaceId,
      projectId: task.projectId,
      taskId: task._id,
      actorId: req.user._id,
      action: ACTIVITY_ACTIONS.TASK_STATUS_CHANGED,
      metadata: {
        taskTitle: task.title,
        status: 'in-progress',
        reviewStatus: 'rejected',
        supervisorNote: cleanNote,
      },
    });

    emitToWorkspace(task.workspaceId, 'task:review_rejected', {
      taskId: task._id,
      reviewStatus: updatedTask.reviewStatus,
      status: updatedTask.status,
      supervisorNote: updatedTask.supervisorNote,
    });

    return sendSuccess(res, 200, 'Task rejected with revision feedback', { task: updatedTask });
  } catch (error) {
    next(error);
  }
};

// Shows the next dates for a repeat setting without saving anything
export const previewRecurrence = (req, res, next) => {
  try {
    const result = previewDates({ input: req.body, timeZone: req.user.timeZone });
    return sendSuccess(res, 200, 'Preview ready', result);
  } catch (error) {
    next(error);
  }
};
