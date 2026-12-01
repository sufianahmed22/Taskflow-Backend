# TaskFlow Server

REST API and real-time service for **TaskFlow**, a project management platform with workspaces, projects, a task board, time tracking, supervisor reviews, points and reports.

Built with **Node.js 22**, **Express 5**, **MongoDB (Mongoose 9)**, **Socket.IO**, **Zod 4** and **JWT in httpOnly cookies**.

The browser app lives in the separate `client` project. This project does not need it to install, run or test.

---

## What it does

- **Workspaces and roles.** Each Owner account can create 1 workspace. Roles are `owner`, `admin` and `member`. One platform-wide **SuperAdmin** can look at everything but cannot change anything (read-only observer).
- **Projects.** At most 2 active projects per workspace. Each project has one supervisor. Only the Owner can archive or restore a project. A project can be deleted for good only 90 days after it was archived, and only by the Owner.
- **Tasks.** Board columns (`todo`, `in-progress`, `in-review`, `done`), subtasks, labels, priorities, assignees, comments, file attachments, repeating tasks, blockers ("waits for"), archive, saved views and bulk changes.
- **Time tracking and timesheets.** Start and stop a timer on a task. Each week can be submitted and approved; an approved week is locked.
- **24-hour tasks.** A task marked as 24-hour that is late costs each assignee points (default 10). A job checks this every 5 minutes.
- **Review and points.** The assignee sends work for review. The project supervisor (or an Admin, or the Owner) approves it (default +15 points for each assignee, once) or sends it back with a required note. Everyone starts with 100 points. Every change is written to a points history. The Owner can change the point rules per workspace.
- **Leaderboard, badges and streaks.** Computed from the points history and the tasks.
- **Problem flags.** A person can ask for help on a task. The supervisor answers or escalates, and the Owner gives the final answer. One open flag per person per task.
- **Invitations.** Owners and Admins invite by email or link. Links last 30 days. Only the Owner can make someone an Owner or remove a member.
- **Reports and analytics.** Workspace reports with CSV export, workload, burndown and velocity charts, an activity log (Owner/Admin) and growth numbers for the SuperAdmin.
- **Security.** Devices list, two-step sign-in with an authenticator app, recovery codes, password-change logout of other devices.
- **Email.** Password reset, email confirmation, invitations, instant and daily notification emails, a weekly Owner summary, one-click unsubscribe.
- **Calendar link.** A private `.ics` link for assigned tasks.
- **Feedback.** Signed-in people can send a note to the platform team.
- **Real time.** Socket.IO rooms keep boards and notifications live. Notifications are in-app, plus optional web push.

---

## Folder map

```
server/
  server.js          app start, security middleware, routes, Socket.IO, starts the jobs
  socket.js          real-time rooms and helpers (emitToWorkspace / User / Task / SuperAdmins)
  config/            database connection (db.js), allowed web origins (origins.js)
  models/            Mongoose models (one file each, re-exported by index.js)
  controllers/       request handlers
  routes/            URL to controller mapping; routes/index.js mounts everything under /api
  middleware/        auth, workspace/project/task access, rate limiters, origin guard, sanitizing, uploads, errors
  services/          business logic (points ledger, badges, reports, analytics, workload, timesheets,
                     project charts, dependencies, sessions, two-step sign-in, emails, storage, calendar, push)
  services/storage/  file storage behind one interface (Supabase or a local folder)
  jobs/              scheduled jobs (see "Scheduled jobs")
  utils/             helpers (validators, constants, cascade deletes, time zones, recurrence, csv, ics, labels, secretBox)
  scripts/           createSuperAdmin.js
  tests/             Vitest + Supertest tests; tests/setup and tests/helpers
```

---

## Data models

| Collection | Key fields | Notes |
| :--- | :--- | :--- |
| `User` | `name`, `email`, `password`, `googleId`, `emailVerified`, `passwordChangedAt`, `avatar`, `bio`, `isSuperAdmin`, `points`, `accountType`, `twoFactorEnabled`, `leaderboardOptOut`, `timeZone`, `lastDigestDate`, `weeklySummary`, `notificationPrefs` | bcrypt passwords or Google sign-in; one SuperAdmin; points start at 100; `weeklySummary` unset = on |
| `Workspace` | `name`, `slug`, `description`, `ownerId`, `pointRules` {`reviewPoints`, `penaltyPoints`, `penaltyEnabled`}, `workloadLimit`, `lastSummaryWeek` | Top-level container (1 per Owner account). Missing `pointRules` / `workloadLimit` use the defaults (15 / 10 / on, and 10) |
| `Membership` | `workspaceId`, `userId`, `role`, `joinedAt` | Unique per workspace and person |
| `Project` | `workspaceId`, `name`, `description`, `status`, `color`, `startDate`, `dueDate`, `createdBy`, `supervisorId`, `memberIds`, `startedAt`, `startedBy`, `completedAt`, `completedBy`, `statusBeforeArchive`, `isArchived`, `archivedAt` | Max 2 active per workspace. `memberIds` = extra team people (the supervisor is shown automatically); the start/finish fields and `statusBeforeArchive` are optional. Missing = empty / not set, no migration needed. Status words: `planning` = Not started, `active` = In progress, `completed` = Completed |
| `Task` | `workspaceId`, `projectId`, `title`, `description`, `status`, `priority`, `assigneeIds`, `createdBy`, `dueDate`, `position`, `labels`, `subtasks`, `attachmentCount`, `blockedBy`, `archivedAt`, `recurrence`, `recurrenceParentId`, `occurrenceDate`, `isDailyTask`, `dailyDeadline`, `penalizedAt`, `totalDurationSeconds`, `activeTimers`, `timeLogs`, `reviewStatus`, `supervisorNote`, `completedAt`, `pointsAwardedAt`, `rejectionHistory`, `isFlagged`, `activeProblemFlagId` | `reviewStatus`: `none`, `pending_review`, `passed`, `rejected`. `blockedBy` max 10 task ids of the same project |
| `Comment` | `taskId`, `workspaceId`, `authorId`, `mentions`, `content` | Task discussion; `mentions` are ids of mentioned members |
| `ProjectDiscussion` | `projectId`, `workspaceId`, `authorId`, `mentions`, `content` | Project-level chat |
| `ProblemFlag` | `taskId`, `projectId`, `workspaceId`, `flaggedBy`, `reason`, `status`, supervisor/owner answer fields, `resolvedAt`, `resolvedBy` | Help requests |
| `Activity` | `workspaceId`, `projectId`, `taskId`, `actorId`, `action`, `metadata` | Activity log (read by Owner/Admin) |
| `Notification` | `recipientId`, `senderId`, `taskId`, `workspaceId`, `type`, `title`, `message`, `resourceType`, `resourceId`, `kind`, `emailState`, `emailedAt`, `readAt` | In-app alerts. `kind`: `assigned`, `review_requested`, `review_result`, `flag_raised`, `flag_answered`, `flag_escalated`, `comment`, `mention`, `invitation`, `points`, `self_action`, `unblocked`, `other` |
| `PushSubscription` | `userId`, `endpoint`, `keys` | Web push |
| `Invitation` | `workspaceId`, `invitedBy`, `email`, `role`, `token`, `type`, `status`, `expiresAt`, `acceptedBy`, `acceptedAt` | Email and link invitations |
| `AuthToken` | `userId`, `type` (`password_reset` / `email_verify`), `tokenHash`, `expiresAt`, `usedAt` | Only the SHA-256 hash of a secret link is stored; expired rows delete themselves |
| `Attachment` | `workspaceId`, `projectId`, `taskId`, `uploadedBy`, `originalName`, `mimeType`, `size`, `storageKey` | `storageKey` is never sent to the browser |
| `PendingStorageDelete` | `storageKey`, `attempts`, `nextAttemptAt`, `lastError`, `gaveUp` | Files that still have to be removed from storage |
| `PointsEntry` | `workspaceId`, `userId`, `delta`, `reason` (`task_approved` / `late_24h`), `taskId`, `actorId`, `balanceAfter`, `dedupeKey` | Points history; unique sparse `dedupeKey` |
| `UserBadge` | `userId`, `workspaceId`, `code`, `earnedAt` | Unique per person, workspace and code |
| `Session` | `userId`, `jti`, `deviceLabel`, `ipHint`, `lastSeenAt`, `revokedAt`, `expiresAt` | One per login; expires by itself |
| `TwoFactor` | `userId`, `secretEnc`, `enabled`, `recoveryHashes`, `lastStep`, `enabledAt` | Encrypted authenticator secret, never returned |
| `LoginTicket` | `userId`, `ticketHash`, `attempts`, `usedAt`, `expiresAt` | Short-lived step between password and code |
| `CalendarFeed` | `userId`, `secretHash`, `lastUsedAt` | Only the hash of the private calendar link |
| `SavedView` | `userId`, `workspaceId`, `name`, `filters` | Private task-list filters, max 20 per person per workspace |
| `TimesheetApproval` | `workspaceId`, `userId`, `weekStart`, `status` (`submitted`/`approved`/`rejected`), `totalSeconds`, `note`, `submittedAt`, `decidedBy`, `decidedAt` | Unique per workspace, person and week |
| `Feedback` | `userId`, `workspaceId`, `kind`, `note`, `pagePath` | Notes for the platform team |
| `DeveloperProfile` | `name`, `title`, `bio`, `avatar`, `skills`, links, `availability`, `location` | Shown on the About page; editable by the SuperAdmin |

Notable indexes: `Task {projectId,status,position}`, `Task {workspaceId,dueDate}`, `Task {blockedBy}` (sparse), unique sparse `Task {recurrenceParentId,occurrenceDate}`, `Activity {workspaceId,createdAt}` and `{workspaceId,actorId,createdAt}`, unique `Membership {workspaceId,userId}`, unique `TimesheetApproval {workspaceId,userId,weekStart}`, unique `UserBadge {userId,workspaceId,code}`, unique sparse `PointsEntry {dedupeKey}`, and time-to-live indexes on `AuthToken`, `LoginTicket` and `Session`. All fields added later are optional, so old documents keep working without a migration.

---

## API reference

All routes start with `/api`. Everything except the public routes below needs a signed-in person (httpOnly cookie, or `Authorization: Bearer` when the client uses the fallback). Bodies are checked with Zod; unknown fields are refused on strict schemas.

**Public:** `GET /health`, the auth routes marked "public", `GET /invitations/:token`, `POST /email/unsubscribe` (signed link), `GET /calendar/<secret>.ics`, `GET /developer/profile`.

### Authentication (`/auth`)
- `POST /auth/register`, `POST /auth/login`, `POST /auth/logout`, `GET /auth/me`
- `POST /auth/google` - sign in or register with a Google ID token
- `POST /auth/forgot-password` - always the same answer; the email goes out after the answer. 3 per hour per address and IP, 20 per hour per IP
- `POST /auth/reset-password` - one-time link, valid 60 minutes, only the newest link works; ends all older logins; Google-only accounts get an explanation email instead of a link
- `POST /auth/verify-email` - one-time link, valid 24 hours. `POST /auth/resend-verification` - signed-in, 3 per hour
- Devices: `GET /auth/sessions`, `DELETE /auth/sessions/:id`, `POST /auth/sessions/revoke-others`
- Two-step sign-in: `GET /auth/2fa`, `POST /auth/2fa/setup`, `/2fa/enable`, `/2fa/disable`, `/2fa/recovery-codes`, and `POST /auth/2fa/verify` (public, finishes a login with a `ticket`)

### Users (`/users/me...`)
- `PATCH /users/me` (profile), `PATCH /users/me/password`
- `GET|PATCH /users/me/notification-preferences` - per group `instant`, `daily` or `off`
- `GET|PATCH /users/me/weekly-summary` - weekly Owner email on/off
- `PATCH /users/me/leaderboard` - hide myself from the leaderboard (Owner or Admin only)
- `GET|POST|DELETE /users/me/calendar` - read status / make or replace / turn off the private calendar link

### Workspaces (`/workspaces`)
- `GET|POST /workspaces`, `GET|PATCH|DELETE /workspaces/:id`
- `GET|POST /:id/members`, `PATCH|DELETE /:id/members/:userId`
- `GET|POST /:id/invitations`, `DELETE /:id/invitations/:invitationId`, `POST /:id/invite-link`; `GET /invitations/:token`, `POST /invitations/:token/accept`
- `GET|POST /:id/projects`, `GET /:id/tasks`, `GET /:id/dashboard`, `GET /:id/search`
- Saved views: `GET|POST /:id/views`, `PATCH|DELETE /:id/views/:viewId`
- Activity log (Owner/Admin; SuperAdmin may read): `GET /:id/activities`, `GET /:id/activities/export.csv`
- Points and rules: `GET /:id/point-rules`, `PATCH /:id/point-rules` (Owner), `GET /:id/points/history`
- Leaderboard and badges: `GET /:id/leaderboard`, `GET /:id/badges`
- Reports: `GET /:id/reports`, `GET /:id/reports/export.csv`
- Workload: `GET /:id/workload`, `PATCH /:id/workload-limit` (Owner)
- Timesheets: `GET /:id/timesheets`, `GET /:id/timesheets/submissions`, `GET /:id/timesheets/export.csv`, `POST /:id/timesheets/submit`, `POST /:id/timesheets/:approvalId/approve`, `POST /:id/timesheets/:approvalId/reject`

### Projects (`/projects`)
- `GET|PATCH|DELETE /projects/:projectId` (the answer includes `team`: `_id`, `name`, `avatar`, `role`, `isSupervisor`), `PATCH /:projectId/archive`, `PATCH /:projectId/supervisor`
- Start and complete: `POST /projects/:projectId/start` and `POST /projects/:projectId/complete` (see "Project start and complete" below).
- Project team: `POST /projects/:projectId/members {userIds}` and `DELETE /projects/:projectId/members/:userId`. Allowed for the workspace Owner, Admins and that project's supervisor; only people already in the workspace; not on archived projects; 60 per minute; written to the activity log (`project_member_added/removed`); added people get a bell message. The SuperAdmin is read-only. Removing someone from the workspace also takes them off project teams.
- `GET|POST /:projectId/tasks`, `POST /:projectId/tasks/bulk`
- `GET /:projectId/burndown`, `GET /:projectId/velocity`
- `GET|POST /:projectId/discussions`, `DELETE /:projectId/discussions/:discussionId`
- `GET /:projectId/flags`

### Tasks (`/tasks`)
- `GET /tasks/assigned-to-me`, `POST /tasks/recurrence/preview`
- `GET|PATCH|DELETE /tasks/:taskId`, `PATCH /:taskId/position` (move between columns)
- `POST /:taskId/timer/start`, `POST /:taskId/timer/stop`
- `POST /:taskId/submit-review`, `PATCH /:taskId/review/pass`, `PATCH /:taskId/review/reject`
- `GET|POST /:taskId/comments`, `GET /:taskId/activities`
- `GET|POST /:taskId/attachments`, `GET /:taskId/attachments/:attachmentId/download`, `DELETE /:taskId/attachments/:attachmentId`
- `POST /:taskId/flag`, `GET /:taskId/flags`

### Comments, flags, notifications
- `PATCH|DELETE /comments/:commentId`
- `POST /flags/:flagId/supervisor-answer`, `POST /flags/:flagId/escalate`, `POST /flags/:flagId/owner-answer`, `PATCH /flags/:flagId/resolve`
- `GET /notifications`, `GET /notifications/unread-count`, `PATCH /notifications/read-all`, `PATCH /notifications/:id/read`, `DELETE /notifications/:id`, `POST /notifications/push-subscribe`, `POST /notifications/push-unsubscribe`

### Platform
- `GET /admin/overview`, `GET /admin/analytics`, `GET /admin/feedback` - SuperAdmin only, read-only
- `POST /feedback` - signed-in people
- `PUT /developer/profile` - SuperAdmin
- `POST /email/unsubscribe` - signed link, no login

### Rate limits (per person unless noted)
| Limiter | Limit |
| :--- | :--- |
| General (all `/api`) | `RATE_LIMIT_MAX` per `RATE_LIMIT_WINDOW_MINUTES` per address (default 200 per 15 minutes), can be turned off |
| Failed sign-ins | 30 per 15 minutes per address, 10 per address and email (only failures count) |
| Forgot password | 3 per hour per address and IP, 20 per hour per IP |
| Resend verification | 3 per hour |
| Repeat preview | 60 per minute |
| Report reads | 120 per 10 minutes |
| Report and CSV files | 30 per hour |
| Security actions (devices, two-step) | 30 per hour |
| Bulk changes | 20 per minute |
| Saved views and timesheet actions | 30 per minute |
| Feedback | 5 per hour |
| File uploads | 60 requests per hour |
| Invitation emails | 20 per inviter per hour |
| Calendar link | 120 per hour per address, 20 wrong guesses per hour |

---

## Feature details

### Tasks, filters, archive and blockers
- `GET /workspaces/:id/tasks` supports search, filters (`projectId`, `priority`, `status`, `onlyMine`), sorting, paging and the quick filters `overdue`, `dueThisWeek` (Monday to Sunday in the viewer's time zone), `waitingForMyReview` (projects the viewer supervises) and `archived=true`.
- **Blockers:** `Task.blockedBy` (max 10, same project, not itself, no loops; set with `blockedBy` on create or update). A blocked task answers 409 with a plain sentence when moved to in-progress, in-review or done (`services/dependencies.js`). This also holds for drag, "submit for review", approval and bulk. When a blocker is done, the people on the waiting task get an `unblocked` notification. Deleting a task removes it from every `blockedBy` list. Repeat copies never copy `blockedBy`.
- **Archive:** `Task.archivedAt`. Only finished tasks can be archived; archived tasks are hidden unless `archived=true` and still count in reports.
- **Bulk:** `POST /projects/:id/tasks/bulk {taskIds (1-50), action: move|assign|unassign|priority|archive|unarchive|delete, value}`. Each task is checked on its own with the same rule as a single change (`canEditTask`, `applyStatusChange`, dependency lock) and the answer lists `results[]` with `ok` and a plain message. Archived projects answer 409.
- **Saved views:** model `SavedView`, at most 20 per person per workspace, private (another person gets 404, the SuperAdmin cannot save). Filters pass a strict allow-list (`search, projectId, priority, status, onlyMine, overdue, dueThisWeek, waitingForMyReview, sortBy, sortOrder`). The ready-made views ("My overdue tasks", "Due this week", "Waiting for my review") come with the list.

### Mentions
`POST /tasks/:taskId/comments`, `PATCH /comments/:id` and `POST /projects/:projectId/discussions` accept `mentions: [userId, ...]` (max 10). Each person must be a member of the same workspace (never the SuperAdmin) and must appear in the text as `@Name`. The author and duplicates are skipped, and a mentioned person gets the mention notice instead of the plain comment notice. Editing a comment only notifies people who were not mentioned before.

### File attachments (`/tasks/:taskId/attachments`)
- Same access as the task itself: members of the task's workspace only. The SuperAdmin can look but not add or remove. Archived projects take no new files.
- Limits: 10 MB per file, 5 per request (multipart field `files`), 25 per task (kept with one atomic counter, `Task.attachmentCount`), 1 GB per workspace, 60 upload requests per person per hour.
- Allowed: png, jpg, gif, webp, pdf, docx, xlsx, pptx, txt, csv, md. The type is decided from the first bytes of the file (`file-type`) and the name must agree; text files must be real UTF-8 without NUL bytes. SVG, HTML and programs are refused. Names are cleaned. Downloads send `X-Content-Type-Options: nosniff`.
- Without storage settings uploads answer `503 File uploads are not set up`; everything else keeps working.

### Repeating tasks
- The first task of a series holds `recurrence` (frequency daily/weekly/monthly/yearly, interval 1-30, weekdays, dayOfMonth, startDate, endDate, time, dueInDays, timeZone, active, nextRunAt). Copies carry `recurrenceParentId` and `occurrenceDate` ("YYYY-MM-DD").
- `POST /projects/:id/tasks` and `PATCH /tasks/:id` accept `recurrence` (`null` stops a series). `POST /tasks/recurrence/preview` returns the next 5 dates and saves nothing.
- Rules: a copy cannot get its own repeat (400); a 24-hour task cannot repeat (400); 25 active series per workspace (409); the owner's stored time zone is used (UTC until the browser reports one).
- `jobs/recurringTasksJob.js` makes at most ONE catch-up copy after a break, skips archived projects, drops assignees who left, and treats a duplicate key as "already done". Date maths lives in `utils/recurrence.js`.

### Points, rules, leaderboard and badges
- Every change goes through `services/pointsLedger.js` (`recordPoints`). The history line is written FIRST, so a second award for the same task and person is refused by the unique key; then the balance changes.
- `Workspace.pointRules` {reviewPoints 15, penaltyPoints 10, penaltyEnabled true}. `PATCH /workspaces/:id/point-rules` is Owner-only (whole numbers 0-100) and the change is written to the activity log. A switched-off penalty still marks the 24-hour task as handled.
- `GET /workspaces/:id/points/history?page&limit&userId` (members see only themselves; Owner/Admin may pass a member's `userId`).
- `GET /workspaces/:id/leaderboard?period=week|month|all` (weeks start Monday in the viewer's time zone). The full list (top 20, equal points share a rank, no emails) is for the workspace **Owner, Admins and the SuperAdmin** (`canSeeAll: true`). Team members and supervisors get `canSeeAll: false`, an empty `entries` list and only their own row in `me` (`points`, `streakDays`, no rank).
- `PATCH /users/me/leaderboard {optOut}` lets only an Owner or Admin hide themselves (`me.canHide`). Team members and supervisors get 403. An old "hide me" saved on a team member is ignored, so they still show on the list.
- `services/badges.js`: `first_approved`, `ten_approved`, `five_in_row`, `streak_7`, `no_late_month`, computed from the tasks, so badges work even when a workspace gives 0 points. `UserBadge` is unique per person, workspace and code; a bell message is sent. `GET /workspaces/:id/badges[?userId=]`.

### Reports, workload, timesheets and charts
- `GET /workspaces/:id/reports?from=YYYY-MM-DD&to=YYYY-MM-DD[&projectId=][&group=day|week]` returns the summary, `series` and `overdueByProject`. `.../reports/export.csv?...&report=tasks|people|projects`. Scope: Owner/Admin/SuperAdmin the whole workspace; project supervisor their own projects; member only tasks assigned to them. At most one year and 20,000 tasks. `Task.completedAt` is set when a task enters `done` or is approved.
- CSV (`utils/csv.js`): UTF-8 with BOM, CRLF lines, quotes doubled, text starting with `= + - @` (or tab/CR) gets a leading apostrophe so spreadsheets cannot run it as a formula. CSV and reports never contain email addresses.
- **Workload:** `GET /workspaces/:id/workload` (Owner/Admin everyone, supervisor their projects' people, member only themselves) compares open tasks with `Workspace.workloadLimit` (default 10). `PATCH .../workload-limit {limit 1-100}` is Owner-only. Each row says `over`, `near` or `ok` with a sentence.
- **Timesheets** are built from `Task.timeLogs`, weeks Monday to Sunday in the person's time zone. `POST .../timesheets/submit {week}`, then Owner/Admin approve or reject (reject needs a note; an Admin cannot answer their own week; one answer only). An approved week is locked: the timer cannot start in it, and a timer stopped in it is discarded with a message. `GET .../timesheets/export.csv?week&userId|all` is formula-safe.
- **Charts:** `GET /projects/:id/burndown?from&to` and `GET /projects/:id/velocity?weeks` (pure maths in `services/projectCharts.js`). Reopened tasks count as open today, so older days are approximate.

### Activity log and platform analytics
- `GET /workspaces/:id/activities?page&limit&userId&projectId&action&from&to` is **Owner/Admin only** (SuperAdmin may read); members get 403. Dates are `YYYY-MM-DD` in the viewer's time zone. Answers carry names only. `.../activities/export.csv` has the same rules and is capped at 5,000 rows.
- `GET /admin/analytics?from&to` (SuperAdmin only, up to 1 year, default last 30 days, UTC, weeks start Monday): sign-ups per day/week, active workspaces in the last 7/30 days, and retention of each sign-up week in week 1 and week 4. "Active" means a task was made, a comment was written or a task was moved (`services/analytics.js`).

### Devices and two-step sign-in
- **Devices:** every login makes a `Session` (a `jti` inside the login cookie, a plain device label like "Chrome on Windows", only the first two parts of the address). `protect` and the live connection reject revoked sessions at once. Logins made before sessions existed have no `jti` and keep working until they expire. A password change or reset signs out the other devices.
- **Two-step sign-in** (authenticator app, RFC 6238, via `otpauth`): the secret is encrypted with AES-256-GCM using `TWO_FACTOR_ENCRYPTION_KEY`; without it setup answers 503. `enable` returns 10 recovery codes once. With two-step on, `POST /auth/login` (and Google) answers `{ twoFactorRequired, ticket }` and sets no cookie; `POST /auth/2fa/verify {ticket, code}` finishes it. A ticket lives 5 minutes, allows 5 tries and works once. A code works only once. The SuperAdmin may use it too.

### Calendar link
`POST /users/me/calendar` makes or replaces the link (32 random bytes, shown once; only its SHA-256 is stored). `GET /calendar/<secret>.ics` is public and returns `text/calendar` (RFC 5545). Wrong, malformed or replaced secrets all return the same plain 404. Answers are cached for 5 minutes. Content: open tasks assigned to the person with a due date from 30 days ago on, at most 1000 events, with only title, project name and a link. The SuperAdmin gets 403.

### Project start and complete
- **Start** (`POST /projects/:id/start`): only people on the project team (`memberIds`) can press it, and only while the project is `planning`. A conditional update means two people pressing at once give one winner (the other gets 409). It saves `startedAt` / `startedBy`, writes `project_started` to the activity log and tells the supervisor, Owner and Admins (`project_progress` notice). Moving a task does NOT start the project by itself.
- **Complete** (`POST /projects/:id/complete`): the team, the supervisor, Admins and the Owner, only while `active`. Refused (409, plain words) if there are no tasks or any non-archived task is not Done ("2 tasks are still not done"). Saves `completedAt` / `completedBy`, activity `project_completed`, notices as above.
- **Reopen**: `services/projectProgress.js` (`reopenProjectIfCompleted`) puts a `completed` project back to `active` (clearing `completedAt` / `completedBy`) when a task is added (`createTask`, repeating-task copies) or a Done task is moved to another column (`applyStatusChange`). Activity `project_reopened`, notice to the leads, and a `project:updated` socket event.
- Archived projects cannot be started or completed. Bringing one back restores the status it had (`statusBeforeArchive`; older archived projects come back as `active`, as before). The SuperAdmin gets 403. Limiter: `projectProgressLimiter`, 30 per minute.
- `GET /projects/:id` also returns `startedBy` / `completedBy` as `{ _id, name, avatar }` (no email).

### Who may add tasks
Only the workspace Owner, Admins and **that project's supervisor** can create tasks (`POST /projects/:id/tasks`, including repeating ones). Team members get 403 and only work on the tasks they are given. Only the Owner and Admins can invite people or use the invite link; the link only lets a person join the workspace. People are put on a project by the Owner, an Admin or the supervisor.

### Invitation role rules
The Owner can invite `member` or `admin`; an Admin can invite only `member`; nobody can be invited as `owner` (`utils/permissions.js`: `canInviteRole`, `inviteRoleProblem`). Old admin-made `admin` invitations become `member` when accepted. `PATCH /workspaces/:id/members/:userId` still lets an Owner set `owner` (needed to hand over ownership); the app never offers it.

### Feedback
`POST /feedback {kind: idea|problem|other, note (10-2000), pagePath?, workspaceId?}`: signed-in only, strict schema (unknown fields are refused; `pagePath` must be a plain path like `/tasks`), 5 per hour, the SuperAdmin cannot send. `GET /admin/feedback?page&limit&kind` is SuperAdmin-only and shows names, never email addresses. With `FEEDBACK_NOTIFY_EMAIL` set, each new note is also emailed there (sender name and note only).

---

## Scheduled jobs

Started from `server.js`.

| Job | Runs | What it does |
| :--- | :--- | :--- |
| `dailyPenaltyJob` | every 5 minutes | Applies the 24-hour task penalty once per late task |
| `emailDigestJob` | every 15 minutes | Sends the daily summary at or after 08:00 in each person's time zone, and instant emails left waiting after a restart |
| `recurringTasksJob` | every 15 minutes | Makes the next copy of repeating tasks |
| `storageCleanupJob` | every 10 minutes | Removes stored files that are queued for deletion (retries with growing waits) |
| `weeklySummaryJob` | every 15 minutes | Sends the weekly Owner email on Monday from 08:00 in the Owner's time zone; claims the week atomically on `Workspace.lastSummaryWeek`; needs a confirmed email; honours `User.weeklySummary` and the signed `weekly` unsubscribe link |

## Real-time events

Clients join `workspace:<id>` and `task:<id>` rooms (`workspace:join`, `task:join`, and the matching `leave` events); each person also has a private room and the SuperAdmin a `superadmin` room. Events include `task:created`, `task:updated`, `task:deleted`, `task:position_updated`, `task:bulk_updated`, `task:submitted_review`, `task:review_passed`, `task:review_rejected`, `task:timer_started`, `task:timer_stopped`, `task:problem_*`, `comment:created|updated|deleted`, `attachment:added|removed`, `project:discussion_deleted`, `activity:new`, `workspace:created` and `notification:new`. The handshake checks the login cookie (or bearer token) and the session.

---

## Install and run

Requirements: **Node.js 22.12 or newer**, **npm 9+**, and a **MongoDB** database (local or Atlas).

```bash
cd server
npm install
cp .env.example .env     # on Windows: copy .env.example .env
# edit .env (see below)
npm run dev              # development, restarts on change
npm start                # production
```

The API listens on `PORT` (default 5000).

### Environment variables

Copy `.env.example` to `.env`. Never commit `.env`.

| Variable | Meaning |
| :--- | :--- |
| `PORT` | Port to listen on |
| `NODE_ENV` | `development` or `production` |
| `MONGODB_URI` | Your MongoDB connection string |
| `JWT_SECRET` | At least 32 random characters. The server refuses to start in production without it |
| `JWT_EXPIRES_IN` | Login lifetime, for example `7d` (also sets the cookie lifetime) |
| `CLIENT_URL` | The exact web address of the front end (comma separated for several). Used for CORS and the cross-site request guard. No trailing slash, no `*` |
| `TRUST_PROXY` | `1` when behind one reverse proxy, so rate limiting sees real IPs |
| `GOOGLE_CLIENT_ID` | Google sign-in (optional) |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Web push (optional) |
| `STORAGE_PROVIDER` | `supabase` or `local` (local = a folder on this machine, development only). Empty: Supabase if its settings exist |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_BUCKET` | Supabase Storage (bucket must be PRIVATE, default name `attachments`). The service key is a secret: server only, never logged, never sent to the browser |
| `STORAGE_LOCAL_DIR` | Folder for the local provider |
| `API_URL` | Public https address of this API (for the one-click unsubscribe header). Optional |
| `EMAIL_BURST_WINDOW_MS`, `EMAIL_HOURLY_CAP` | Merge window (default 30000) and hourly email cap per person (default 30) |
| `APP_URL` | Public web address used for links inside emails (falls back to the first `CLIENT_URL`) |
| `EMAIL_TRANSPORT` | `smtp`, `console` (print, do not send) or `json` (tests). Default: `smtp` when `EMAIL_HOST` is set, otherwise `console` |
| `EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_USER`, `EMAIL_PASS`, `EMAIL_FROM` | SMTP server and sender (Nodemailer). Port 465 uses a secure connection |
| `RATE_LIMIT_MAX`, `RATE_LIMIT_WINDOW_MINUTES` | General request limit per address (defaults 200 per 15 minutes). Raise it if people see "You are going too fast for the site" |
| `RATE_LIMIT_DISABLED` | `true` turns the general limit off (a warning is printed in production). Failed-login limits always stay on |
| `TWO_FACTOR_ENCRYPTION_KEY` | At least 32 random characters. Locks the authenticator secrets. Without it two-step setup answers 503. If you lose it, people must set up again |
| `FEEDBACK_NOTIFY_EMAIL` | Optional. Also email each new feedback note to this address |
| `MONGODB_URI_TEST` | A separate database used only by the tests |

---

## Email

`services/emailService.js` sends all email. A request never waits for it: `queueEmail()` sends after the answer has gone out and never throws. Temporary problems are tried up to 3 times with a growing wait; permanent ones (address rejected) are not repeated. In `console` mode the text of a mail is printed only outside production.

### Email notifications

Every new `Notification` goes through one hook (`models/Notification.js` -> `utils/notificationHooks.js` -> `services/notificationEmails.js`), so no controller needs its own email code. Each notification has a `kind` that picks one of the six email groups (assignments, reviews, flags, mentions, comments, other); `emailState` tracks it.

- Only confirmed addresses get email. Never the SuperAdmin, never the person who did the action, never someone who left the workspace (checked again right before sending).
- Per person and group: `instant` (merged if several arrive within `EMAIL_BURST_WINDOW_MS`, at most `EMAIL_HOURLY_CAP` per hour, the rest wait for the summary), `daily`, or `off`. Defaults: instant for assignments, reviews, flags and mentions; daily for the rest. In-app notifications are always on.
- The daily summary is claimed atomically per local day, skipped when empty, and leaves out news already read.
- Every email has a signed "stop these emails" link (`POST /api/email/unsubscribe`, categories are the six groups plus `weekly`). With `API_URL` set to an https address the `List-Unsubscribe` one-click header is added too.
- People invited by email who have no account yet get an invitation email with the join link.

## File storage (Supabase)

1. In Supabase create a **private** bucket (for example `attachments`). Do not turn on Supabase sign-in or row rules: this server is the only thing that talks to it.
2. Put `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` and `SUPABASE_BUCKET` in `.env` on the server (never in the client).
3. Downloads redirect to a signed link that works for 5 minutes, after our own permission check.
4. Storage code sits behind `services/storage/index.js` (`put`, `read`, `remove`, `signedUrl`), so another provider can be added without touching the rest.
5. Deleting a file, task, project or workspace queues the stored files for removal; if storage is down `storageCleanupJob` keeps trying.

## Reset the database and add demo data

`npm run reset-seed` keeps every account and its sign-in (`User`, `TwoFactor`, `Session`), deletes everything else (workspaces, members, projects, tasks, comments, files' records, notices, points, feedback, and any model added later), and adds one demo workspace "Acme Studio" (an Owner, an Admin, a supervisor, three team members, 3 projects, 10 tasks, comments, notices and points).

- With no options it only **shows** what it would do. To run it for real: `npm run reset-seed -- --confirm --confirm-db <database name>` (the name is printed by the look-only run, so a wrong database cannot be hit by mistake).
- `--owner-email you@example.com` makes an existing account the Owner of the demo workspace. Otherwise a demo Owner is created.
- `--password "..."` or `SEED_PASSWORD` sets the password of the NEW demo accounts (all `@seed.taskflow.example.com`, email confirmed). If you give none, a random one is printed once.
- `--wipe-only` deletes without seeding; `--seed-only` adds the demo workspace without deleting.
- With `NODE_ENV=production` it refuses unless you add `--allow-production`.
- Kept accounts go back to 100 points because the points history is deleted. Files in Supabase storage are not deleted, only their records. It never prints the database address.

## Create the first SuperAdmin

```bash
cd server
npm run create-superadmin
# or: npm run create-superadmin -- --email you@example.com --name "Your Name"
```

It asks for the password twice (hidden), or reads `SUPERADMIN_PASSWORD`. It refuses if a SuperAdmin already exists, needs at least 12 characters with a lowercase letter, a capital letter and a number, never prints the password, and in production needs `--confirm`.

---

## Tests

```bash
cd server
npm test        # vitest run --fileParallelism=false
```

- Uses Vitest and Supertest. 19 test files cover accounts, emails, roles, attachments, mentions, repeating tasks, reports, calendar, points, leaderboard, security, audit and analytics, work tools, reporting extras and feedback.
- Set `MONGODB_URI_TEST` to a **separate** database whose name contains `test`. The runner refuses to start if it is missing, equals `MONGODB_URI`, or has no `test` in its name. Default: `mongodb://localhost:27017/taskflow_test`.
- A few tests (concurrent updates) need a real MongoDB and skip themselves on MongoDB-compatible emulators. Tests that need the SuperAdmin login only run when it is available.
- Email runs in `json` mode in tests; nothing is sent. Never point the tests at production data.

---

## Deployment (Render, Railway, Fly.io or any Node host)

1. Root directory: `server` (or deploy this folder on its own).
2. Build command: `npm install`.
3. Start command: `npm start`.
4. Environment: `PORT`, `NODE_ENV=production`, `MONGODB_URI`, `JWT_SECRET`, `CLIENT_URL`, `TRUST_PROXY=1`, `TWO_FACTOR_ENCRYPTION_KEY`, plus the email and storage settings you use.

### Front end and API on different domains

If the web app (for example `https://app.example.com`) and the API (`https://api.example.com`) are on different domains, the login cookie is a cross-site cookie:

- `NODE_ENV=production` makes the cookie `Secure` and `SameSite=None`. The API must use HTTPS.
- `CLIENT_URL` must be the exact front-end origin.
- `TRUST_PROXY=1` behind one proxy.

Safari, Brave and strict Firefox block third-party cookies, so the next request after login can look anonymous. Best fixes:

1. Put both under the same site (for example `app.example.com` and `api.example.com`), or proxy `/api` through the front-end host.
2. As a last resort the client can be built with a bearer-token fallback. The server then also accepts `Authorization: Bearer <token>`, including in the Socket.IO handshake. This is less safe than an httpOnly cookie.

---

## Security notes

Helmet headers, global and login-failure rate limits, NoSQL input sanitizing, Zod validation, origin guard on state-changing requests, bcrypt password hashing, httpOnly cookies, session revocation, encrypted two-step secrets, and a read-only SuperAdmin. Password changes end older logins (`User.passwordChangedAt`, checked in `protect`; the check works in whole seconds). People with an unconfirmed email can use the app but cannot invite by email. Secret links (password reset, calendar, unsubscribe) are stored only as hashes or signed, and are hidden from logs.

## License

MIT

## Interactive tutorials

The tutorials are client-only (see the client README). The public tutorial uses a pretend in-memory API, and the in-app tutorial blocks every non-GET request in the browser. No endpoint, model or setting changed on the server.

## Showcase seed: one project with a full history

`scripts/seedDemoProject.js` **adds** (never deletes) one active project, "Website Launch", about five weeks old: 29 tasks in every state (done, waiting for review, in progress, sent back, to do, late, blocked, a repeating task and its copy, 24-hour tasks, two archived), time logs, last week's timesheets (approved, waiting, sent back), points with a late penalty, badges, three flagged problems (open, passed to the Owner, solved), comments, a project discussion, activity, notices and saved views. Dates are relative to the day you run it, so the charts always look current.

**With your own accounts (for a real database).** Give existing accounts for each part. No account is created and no role is changed:

```
node scripts/seedDemoProject.js --owner-email owner@x.com --supervisor-email sara@x.com --member-email mike@x.com,mia@x.com
node scripts/seedDemoProject.js ...same options... --confirm --confirm-db <name printed by the first run>
```

- `--member-email` takes 1 to 3 team members (with fewer than 3, one person plays more than one team part). `--admin-email` is optional; without it the Owner plays the Admin's part.
- If the Owner already has a workspace (an Owner can have only one), the project is added **into it**, and anyone missing from it is added (Owner/Admin/Team Member roles as given; existing roles stay). Otherwise a new workspace "Northwind Studio" is created.
- The first run only shows who plays which part and where the project will go. It refuses if the project "Website Launch" already exists in that workspace, or the workspace already has 2 active projects.
- The points of the people who earn points in the seeded tasks change to match the new points history. Badges and timesheets they already have are left alone.

**With demo accounts (for a test database).** Run it with none of the email options: it creates six demo accounts (`@seed.taskflow.example.com`, one random password printed once) and a new workspace "Northwind Studio". Also `--password "..."` / `SEED_PASSWORD`, and `--allow-production` when `NODE_ENV=production`. Run it with `node ...` directly: npm on Windows PowerShell can swallow the `--` options.
