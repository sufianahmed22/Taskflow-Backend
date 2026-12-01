// How a person wants to hear about things by email.
// In-app notifications are ALWAYS on. For email each group has a mode:
//   instant - one email as it happens
//   daily   - collected into one daily summary
//   off     - no email

export const EMAIL_MODES = ['instant', 'daily', 'off'];

export const PREF_CATEGORIES = ['assignments', 'reviews', 'flags', 'mentions', 'comments', 'other'];

export const DEFAULT_EMAIL_MODES = {
  assignments: 'instant',
  reviews: 'instant',
  flags: 'instant',
  mentions: 'instant',
  comments: 'daily',
  other: 'daily',
};

// Which preference group a notification belongs to.
// (Mentions and flags are matched by Group 2/4 using their own type names.)
const TYPE_TO_CATEGORY = {
  task_assigned: 'assignments',
  task_status_changed: 'reviews',
  comment_added: 'comments',
  mention: 'mentions',
  problem_flag: 'flags',
};

export const categoryForType = (type) => TYPE_TO_CATEGORY[type] || 'other';

// Stored values are only the person's own choices; everything else uses the defaults.
export const resolveEmailPrefs = (user) => {
  const stored = (user && user.notificationPrefs) || {};
  const out = {};
  for (const key of PREF_CATEGORIES) {
    const v = typeof stored.toObject === 'function' ? stored.toObject()[key] : stored[key];
    out[key] = EMAIL_MODES.includes(v) ? v : DEFAULT_EMAIL_MODES[key];
  }
  return out;
};

export const emailModeFor = (user, type) => resolveEmailPrefs(user)[categoryForType(type)];

// Which email choice applies to a notification. `kind` (what it is about) wins over `type`.
const KIND_TO_CATEGORY = {
  assigned: 'assignments',
  unblocked: 'assignments',
  review_requested: 'reviews',
  review_result: 'reviews',
  flag_raised: 'flags',
  flag_answered: 'flags',
  flag_escalated: 'flags',
  comment: 'comments',
  mention: 'mentions',
  invitation: 'other',
  points: 'other',
};

export const categoryForNotification = (n) => KIND_TO_CATEGORY[n?.kind] || categoryForType(n?.type);
