import { z } from 'zod';
import { ROLES } from './constants.js';

/* ------------------------------------------------------------------ */
/* Zod 4 helpers                                                       */
/* (`required_error` / `errorMap` were removed in Zod 4 - use `error`) */
/* ------------------------------------------------------------------ */

// Message shown when a field is missing (undefined); generic message for wrong types.
const required = (message) => ({
  error: (issue) => (issue.input === undefined ? message : 'Invalid value'),
});

// Mongo ObjectId as a 24-char hex string
const objectId = z.string().regex(/^[a-fA-F0-9]{24}$/, 'Invalid ID format');

// ISO date-time, plain date (YYYY-MM-DD), empty string or null/undefined
const dateInput = z
  .union([z.iso.datetime(), z.iso.date(), z.literal('')])
  .nullish();

const emailField = (requiredMsg, invalidMsg) =>
  z.string(required(requiredMsg)).trim().pipe(z.email(invalidMsg));

const roleEnum = z.enum([ROLES.OWNER, ROLES.ADMIN, ROLES.MEMBER], {
  error: 'Role must be owner, admin, or member',
});

const projectStatusEnum = z.enum(['planning', 'active', 'on-hold', 'completed', 'archived']);
const taskStatusEnum = z.enum(['todo', 'in-progress', 'in-review', 'done']);
const taskPriorityEnum = z.enum(['low', 'medium', 'high', 'urgent']);

/* ------------------------------------------------------------------ */
/* Auth / profile                                                      */
/* ------------------------------------------------------------------ */

export const registerSchema = z.object({
  name: z
    .string(required('Name is required'))
    .trim()
    .min(2, 'Name must be at least 2 characters')
    .max(50, 'Name cannot exceed 50 characters'),
  email: emailField('Email is required', 'Please provide a valid email address'),
  password: z
    .string(required('Password is required'))
    .min(8, 'Password must be at least 8 characters long'),
  accountType: z.enum(['owner', 'member']).optional(),
});

export const loginSchema = z.object({
  email: emailField('Email is required', 'Please provide a valid email address'),
  password: z.string(required('Password is required')).min(1, 'Password is required'),
});

export const forgotPasswordSchema = z.object({
  email: emailField('Email is required', 'Please provide a valid email address'),
});

export const resetPasswordSchema = z.object({
  token: z.string(required('The link is missing its secret part')).min(20, 'This link is not valid').max(200, 'This link is not valid'),
  password: z
    .string(required('Password is required'))
    .min(8, 'Password must be at least 8 characters long')
    .max(200, 'Password is too long'),
});

export const verifyEmailSchema = z.object({
  token: z.string(required('The link is missing its secret part')).min(20, 'This link is not valid').max(200, 'This link is not valid'),
});

export const googleAuthSchema = z.object({
  credential: z.string(required('Google credential is required')),
  accountType: z.enum(['owner', 'member']).optional(),
});

export const updateProfileSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Name must be at least 2 characters')
    .max(50, 'Name cannot exceed 50 characters')
    .optional(),
  bio: z.string().trim().max(200, 'Bio cannot exceed 200 characters').optional(),
  // Only http(s) URLs (blocks javascript:/data: schemes)
  avatar: z
    .string()
    .trim()
    .pipe(z.url({ protocol: /^https?$/, error: 'Avatar must be a valid http(s) URL' }))
    .or(z.literal(''))
    .optional(),
});

const emailModeEnum = z.enum(['instant', 'daily', 'off'], { error: 'Choose instant, daily or off' });

export const updateNotificationPrefsSchema = z
  .strictObject({
    assignments: emailModeEnum.optional(),
    reviews: emailModeEnum.optional(),
    flags: emailModeEnum.optional(),
    mentions: emailModeEnum.optional(),
    comments: emailModeEnum.optional(),
    other: emailModeEnum.optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Send at least one setting to change' });

export const leaderboardOptOutSchema = z.strictObject({ optOut: z.boolean() });

export const updatePasswordSchema = z.object({
  currentPassword: z
    .string(required('Current password is required'))
    .min(1, 'Current password is required'),
  newPassword: z
    .string(required('New password is required'))
    .min(8, 'New password must be at least 8 characters long'),
});

/* ------------------------------------------------------------------ */
/* Workspaces                                                          */
/* ------------------------------------------------------------------ */

export const createWorkspaceSchema = z.object({
  name: z
    .string(required('Workspace name is required'))
    .trim()
    .min(2, 'Workspace name must be at least 2 characters')
    .max(50, 'Workspace name cannot exceed 50 characters'),
  description: z.string().trim().max(500, 'Description cannot exceed 500 characters').optional(),
});

export const updateWorkspaceSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Workspace name must be at least 2 characters')
    .max(50, 'Workspace name cannot exceed 50 characters')
    .optional(),
  description: z.string().trim().max(500, 'Description cannot exceed 500 characters').optional(),
});

export const addMemberSchema = z.object({
  email: emailField('Member email is required', 'Please enter a valid email address'),
  role: roleEnum.default(ROLES.MEMBER),
});

export const updateMemberRoleSchema = z.object({
  role: roleEnum,
});

// Used by the invitation endpoint (email + optional role)
export const inviteMemberSchema = z.object({
  email: emailField('Please provide a valid email address to invite.', 'Please enter a valid email address'),
  role: roleEnum.default(ROLES.MEMBER),
});

/* ------------------------------------------------------------------ */
/* Projects                                                            */
/* ------------------------------------------------------------------ */

export const createProjectSchema = z.object({
  name: z
    .string(required('Project name is required'))
    .trim()
    .min(2, 'Project name must be at least 2 characters')
    .max(100, 'Project name cannot exceed 100 characters'),
  description: z.string().trim().max(1000, 'Description cannot exceed 1000 characters').optional(),
  status: projectStatusEnum.default('planning'),
  color: z
    .string()
    .regex(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i, 'Color must be a valid hex code (e.g. #6366f1)')
    .default('#6366f1'),
  startDate: dateInput,
  dueDate: dateInput,
  supervisorId: objectId.or(z.literal('')).nullish(),
});

export const updateProjectSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Project name must be at least 2 characters')
    .max(100, 'Project name cannot exceed 100 characters')
    .optional(),
  description: z.string().trim().max(1000, 'Description cannot exceed 1000 characters').optional(),
  status: projectStatusEnum.optional(),
  color: z
    .string()
    .regex(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i, 'Color must be a valid hex code')
    .optional(),
  startDate: dateInput,
  dueDate: dateInput,
  supervisorId: objectId.or(z.literal('')).nullish(),
  isArchived: z.boolean().optional(),
});

export const updateProjectSupervisorSchema = z.object({
  supervisorId: objectId,
});

// Add a person to a project team
export const addProjectMemberSchema = z.object({
  userId: objectId,
}).strict();

/* ------------------------------------------------------------------ */
/* Tasks                                                               */
/* ------------------------------------------------------------------ */

const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-03-31');
export const recurrenceSchema = z.object({
  frequency: z.enum(['daily', 'weekly', 'monthly', 'yearly']),
  interval: z.number().int().min(1).max(30).optional(),
  weekdays: z.array(z.number().int().min(0).max(6)).max(7).optional(),
  dayOfMonth: z.number().int().min(1).max(31).optional(),
  startDate: ymd.optional(),
  endDate: ymd.optional(),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time like 08:00').optional(),
  dueInDays: z.number().int().min(0).max(60).optional(),
});

export const createTaskSchema = z.object({
  title: z
    .string(required('Task title is required'))
    .trim()
    .min(1, 'Task title cannot be empty')
    .max(200, 'Title cannot exceed 200 characters'),
  description: z.string().trim().max(5000).optional(),
  status: taskStatusEnum.default('todo'),
  priority: taskPriorityEnum.default('medium'),
  assigneeIds: z.array(objectId).optional(),
  dueDate: dateInput,
  isDailyTask: z.boolean().optional(),
  dailyDeadline: dateInput,
  recurrence: recurrenceSchema.optional(),
  blockedBy: z.array(objectId).max(10, 'A task can wait for at most 10 other tasks.').optional(),
  labels: z.array(z.string().trim()).optional(),
  position: z.number().min(0).optional(),
  subtasks: z
    .array(
      z.object({
        title: z.string().trim().min(1),
        completed: z.boolean().default(false),
      })
    )
    .optional(),
});

export const updateTaskSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  description: z.string().trim().max(5000).optional(),
  status: taskStatusEnum.optional(),
  priority: taskPriorityEnum.optional(),
  assigneeIds: z.array(objectId).optional(),
  dueDate: dateInput,
  isDailyTask: z.boolean().optional(),
  dailyDeadline: dateInput,
  supervisorNote: z.string().optional(),
  recurrence: recurrenceSchema.nullable().optional(),
  blockedBy: z.array(objectId).max(10, 'A task can wait for at most 10 other tasks.').optional(),
  labels: z.array(z.string().trim()).optional(),
  position: z.number().min(0).optional(),
  subtasks: z
    .array(
      z.object({
        _id: z.string().optional(),
        title: z.string().trim().min(1),
        completed: z.boolean().default(false),
      })
    )
    .optional(),
});

export const updatePointRulesSchema = z
  .object({
    reviewPoints: z.number().int().min(0).max(100).optional(),
    penaltyPoints: z.number().int().min(0).max(100).optional(),
    penaltyEnabled: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to change' });

export const previewRecurrenceSchema = recurrenceSchema;

export const updateTaskPositionSchema = z.object({
  status: taskStatusEnum,
  position: z.number().min(0),
});

/* ------------------------------------------------------------------ */
/* Comments                                                            */
/* ------------------------------------------------------------------ */

export const createCommentSchema = z.object({
  content: z
    .string(required('Comment content cannot be empty'))
    .trim()
    .min(1, 'Comment cannot be empty')
    .max(2000, 'Comment cannot exceed 2000 characters'),
  mentions: z.array(objectId).max(10, 'You can mention up to 10 people in one message.').optional(),
});

export const createDiscussionSchema = z.object({
  content: z
    .string(required('Discussion message content cannot be empty'))
    .trim()
    .min(1, 'Discussion message content cannot be empty')
    .max(3000, 'Message cannot exceed 3000 characters'),
  mentions: z.array(objectId).max(10, 'You can mention up to 10 people in one message.').optional(),
});

export const updateCommentSchema = z.object({
  content: z
    .string(required('Comment content cannot be empty'))
    .trim()
    .min(1, 'Comment cannot be empty')
    .max(2000, 'Comment cannot exceed 2000 characters'),
  mentions: z.array(objectId).max(10, 'You can mention up to 10 people in one message.').optional(),
});

/* ------------------------------------------------------------------ */
/* Middleware factory                                                  */
/* ------------------------------------------------------------------ */

export const validateBody = (schema) => (req, res, next) => {
  try {
    req.body = schema.parse(req.body);
    next();
  } catch (error) {
    next(error);
  }
};

/* ------------------------------------------------------------------ */
/* Saved views and bulk changes                                        */
/* ------------------------------------------------------------------ */

// Only these filters can be saved. Anything else is refused (strict), so nothing odd is stored.
export const weeklySummarySchema = z.object({ enabled: z.boolean(required('Please choose on or off')) }).strict();

export const workloadLimitSchema = z
  .object({ limit: z.number(required('Please type a number')).int('Use a whole number').min(1, 'Use a number from 1 to 100').max(100, 'Use a number from 1 to 100') })
  .strict();

export const savedViewFiltersSchema = z
  .object({
    search: z.string().trim().max(100).optional(),
    projectId: objectId.optional(),
    priority: taskPriorityEnum.optional(),
    status: taskStatusEnum.optional(),
    onlyMine: z.boolean().optional(),
    overdue: z.boolean().optional(),
    dueThisWeek: z.boolean().optional(),
    waitingForMyReview: z.boolean().optional(),
    sortBy: z.enum(['position', 'createdAt', 'updatedAt', 'dueDate', 'priority', 'title']).optional(),
    sortOrder: z.enum(['asc', 'desc']).optional(),
  })
  .strict();

const viewName = z.string(required('Please give the view a name')).trim().min(1, 'Please give the view a name').max(60, 'The name can have 60 letters at most');
export const createSavedViewSchema = z.object({ name: viewName, filters: savedViewFiltersSchema }).strict();
export const updateSavedViewSchema = z
  .object({ name: viewName.optional(), filters: savedViewFiltersSchema.optional() })
  .strict()
  .refine((v) => v.name !== undefined || v.filters !== undefined, { message: 'Nothing to change' });

export const bulkTasksSchema = z
  .object({
    taskIds: z.array(objectId).min(1, 'Pick at least one task').max(50, 'You can change up to 50 tasks at once'),
    action: z.enum(['move', 'assign', 'unassign', 'archive', 'unarchive', 'priority', 'delete']),
    value: z.string().optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    const bad = (message) => ctx.addIssue({ code: 'custom', path: ['value'], message });
    if (v.action === 'move' && !taskStatusEnum.safeParse(v.value).success) bad('Pick a column to move the tasks to');
    if (v.action === 'priority' && !taskPriorityEnum.safeParse(v.value).success) bad('Pick a priority');
    if ((v.action === 'assign' || v.action === 'unassign') && !objectId.safeParse(v.value).success) bad('Pick a person');
  });

/* ------------------------------------------------------------------ */
/* Feedback                                                            */
/* ------------------------------------------------------------------ */

export const createFeedbackSchema = z
  .object({
    kind: z.enum(['idea', 'problem', 'other'], required('Please choose what kind of note this is')),
    note: z.string(required('Please write a note')).trim().min(10, 'Please write at least 10 letters').max(2000, 'The note can have 2000 letters at most'),
    // Only a path like /tasks (no address, no question mark, no ID of anything private)
    pagePath: z.string().max(200).regex(/^\/[A-Za-z0-9\-._~/]*$/, 'The page address is not valid').optional(),
    workspaceId: objectId.optional(),
  })
  .strict();
