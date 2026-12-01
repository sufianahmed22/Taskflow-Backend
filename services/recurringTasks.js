// Repeating tasks: building the series settings, and creating the copies.
// The FIRST task of a series is the "parent": it holds the repeat settings and is the model for future copies.
// Copies point back to it (`recurrenceParentId`) and carry the date they belong to (`occurrenceDate`).
// A unique index on (parent, date) means a copy can never be created twice.
import { Task } from '../models/Task.js';
import { Project } from '../models/Project.js';
import { Membership } from '../models/Membership.js';
import { Activity } from '../models/Activity.js';
import { Notification } from '../models/Notification.js';
import { User } from '../models/User.js';
import { ACTIVITY_ACTIONS, NOTIFICATION_TYPES } from '../utils/constants.js';
import { AppError } from '../utils/appError.js';
import { reopenProjectIfCompleted } from './projectProgress.js';
import { resolveTimeZone, zonedTimeToInstant } from '../utils/timeUtils.js';
import { DEFAULT_TIME, dayNum, fromDayNum, localYmd, nextOccurrence, nextDates, parseYmd, toYmd, weekdayOf } from '../utils/recurrence.js';
import { emitToWorkspace } from '../socket.js';

export const MAX_SERIES_PER_WORKSPACE = 25;

// Turn what the person sent into the stored settings. `existing` keeps the start date when only details change.
export const buildRecurrence = ({ input, timeZone, now = new Date(), existing = null }) => {
  const tz = resolveTimeZone(timeZone);
  const today = toYmd(localYmd(now, tz));
  const startDate = input.startDate || existing?.startDate || today;
  const start = parseYmd(startDate);
  if (!start) throw new AppError('The start date is not a real date.', 400);
  if (input.endDate && !parseYmd(input.endDate)) throw new AppError('The end date is not a real date.', 400);
  if (input.endDate && input.endDate < startDate) throw new AppError('The end date must not be before the start date.', 400);

  const rec = {
    frequency: input.frequency,
    interval: input.interval || 1,
    startDate,
    time: input.time || DEFAULT_TIME,
    timeZone: tz,
    active: true,
  };
  if (input.frequency === 'weekly') {
    rec.weekdays = [...new Set(input.weekdays?.length ? input.weekdays : [weekdayOf(start)])].sort((a, b) => a - b);
  }
  if (input.frequency === 'monthly') rec.dayOfMonth = input.dayOfMonth || start.d;
  if (input.endDate) rec.endDate = input.endDate;
  if (input.dueInDays !== undefined && input.dueInDays !== null) rec.dueInDays = input.dueInDays;

  // The first task itself covers the first matching date; copies start after it
  const first = nextDates(rec, localYmd(new Date(Date.UTC(start.y, start.m - 1, start.d - 1)), 'UTC'), 1)[0] || null;
  const next = first ? nextOccurrence(rec, now, first) : null;
  rec.nextRunAt = next ? next.at : null;
  rec.active = Boolean(next);
  return rec;
};

export const previewDates = ({ input, timeZone, now = new Date(), count = 5 }) => {
  const rec = buildRecurrence({ input, timeZone, now });
  const start = parseYmd(rec.startDate);
  const today = localYmd(now, rec.timeZone);
  const startN = dayNum(start);
  const fromN = Math.max(startN, dayNum(today)) - 1;
  const dates = nextDates(rec, fromDayNum(fromN), count);
  return { dates, timeZone: rec.timeZone, time: rec.time };
};

export const assertSeriesRoom = async (workspaceId, exceptTaskId = null) => {
  const filter = { workspaceId, 'recurrence.active': true };
  if (exceptTaskId) filter._id = { $ne: exceptTaskId };
  const used = await Task.countDocuments(filter);
  if (used >= MAX_SERIES_PER_WORKSPACE) {
    throw new AppError(`A workspace can have up to ${MAX_SERIES_PER_WORKSPACE} repeating tasks. Stop one before adding another.`, 409);
  }
};

const dueDateFor = (rec, ymd) => {
  if (rec.dueInDays === undefined || rec.dueInDays === null) return null;
  const d = parseYmd(ymd);
  const base = new Date(Date.UTC(d.y, d.m - 1, d.d + rec.dueInDays));
  return zonedTimeToInstant(base.getUTCFullYear(), base.getUTCMonth() + 1, base.getUTCDate(), 17, 0, rec.timeZone || 'UTC');
};

// Creates the copy for one date. Returns the task, or null if it already exists / cannot be made.
export const createOccurrence = async (parent, ymd) => {
  const project = await Project.findById(parent.projectId).select('status workspaceId');
  if (!project || project.status === 'archived') return null;

  // Only keep assignees who are still in the workspace
  const wanted = (parent.assigneeIds || []).map((a) => String(a._id || a));
  let assigneeIds = [];
  if (wanted.length) {
    const members = await Membership.find({ workspaceId: parent.workspaceId, userId: { $in: wanted } });
    const stillIn = new Set(members.map((m) => String(m.userId)));
    assigneeIds = wanted.filter((id) => stillIn.has(id));
  }

  const highest = await Task.findOne({ projectId: parent.projectId, status: 'todo' }).sort({ position: -1 });
  let task;
  try {
    task = await Task.create({
      workspaceId: parent.workspaceId,
      projectId: parent.projectId,
      title: parent.title,
      description: parent.description,
      status: 'todo',
      priority: parent.priority,
      assigneeIds,
      createdBy: parent.createdBy,
      dueDate: dueDateFor(parent.recurrence, ymd),
      position: highest ? highest.position + 1 : 0,
      labels: parent.labels,
      subtasks: (parent.subtasks || []).map((s) => ({ title: s.title, completed: false })),
      recurrenceParentId: parent._id,
      occurrenceDate: ymd,
    });
  } catch (err) {
    if (err.code === 11000) return null; // this date already has its copy
    throw err;
  }

  await reopenProjectIfCompleted(task.projectId, parent.createdBy, 'a repeating task was added').catch(() => {});

  await Activity.create({
    workspaceId: task.workspaceId,
    projectId: task.projectId,
    taskId: task._id,
    actorId: parent.createdBy,
    action: ACTIVITY_ACTIONS.TASK_CREATED,
    metadata: { taskTitle: task.title, status: task.status, priority: task.priority, repeating: true, occurrenceDate: ymd },
  });

  const creator = await User.findById(parent.createdBy).select('name');
  for (const recipientId of assigneeIds.filter((id) => id !== String(parent.createdBy))) {
    await Notification.create({
      recipientId,
      senderId: parent.createdBy,
      workspaceId: task.workspaceId,
      type: NOTIFICATION_TYPES.TASK_ASSIGNED,
      kind: 'assigned',
      title: 'Assigned to Task',
      message: `${creator?.name || 'A teammate'} assigned you to "${task.title}" (repeating task).`,
      resourceType: 'task',
      resourceId: task._id,
    });
  }

  const populated = await Task.findById(task._id)
    .populate('assigneeIds', 'name email avatar')
    .populate('createdBy', 'name email avatar')
    .populate('projectId', 'name color status');
  emitToWorkspace(String(task.workspaceId), 'task:created', populated);
  return task;
};
