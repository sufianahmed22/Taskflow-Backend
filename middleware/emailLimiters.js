// Limits for the endpoints that send email. They count EVERY request (not only failures),
// so the answer never reveals whether an address has an account.
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';

const HOUR = 60 * 60 * 1000;
const tooMany = { success: false, message: 'Too many requests. Please wait a while and try again.' };
const base = { windowMs: HOUR, standardHeaders: true, legacyHeaders: false, message: tooMany };

const cleanEmail = (req) => (typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase().slice(0, 200) : '');

export const forgotPasswordIpLimiter = rateLimit({ ...base, max: 20 });
export const forgotPasswordEmailLimiter = rateLimit({
  ...base,
  max: 3,
  keyGenerator: (req) => `${ipKeyGenerator(req.ip)}|${cleanEmail(req)}`,
});

// Per signed-in person
export const resendVerificationLimiter = rateLimit({
  ...base,
  max: 3,
  keyGenerator: (req) => `user:${req.user?._id || ipKeyGenerator(req.ip)}`,
});

// Repeat preview: cheap, but still limited per signed-in person
export const previewLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: tooMany,
  keyGenerator: (req) => `preview:${req.user?._id || ipKeyGenerator(req.ip)}`,
});

// Reports: reading is limited per person, files are limited more strictly
export const reportLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: tooMany,
  keyGenerator: (req) => `report:${req.user?._id || ipKeyGenerator(req.ip)}`,
});
export const reportExportLimiter = rateLimit({
  ...base,
  max: 30,
  keyGenerator: (req) => `export:${req.user?._id || ipKeyGenerator(req.ip)}`,
});

// Security settings (two-step sign-in, devices): per signed-in person
export const securityLimiter = rateLimit({
  windowMs: HOUR,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: tooMany,
  keyGenerator: (req) => `security:${req.user?._id || ipKeyGenerator(req.ip)}`,
});

// Bulk changes: one request can touch 50 tasks, so keep it modest per person
export const bulkLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: tooMany,
  keyGenerator: (req) => `bulk:${req.user?._id || ipKeyGenerator(req.ip)}`,
});

// Saved views: small writes, limited per person
export const viewLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: tooMany,
  keyGenerator: (req) => `view:${req.user?._id || ipKeyGenerator(req.ip)}`,
});

// Project team changes: the picker sends one request per person, so allow a few dozen a minute
export const projectTeamLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: tooMany,
  keyGenerator: (req) => `projectteam:${req.user?._id || ipKeyGenerator(req.ip)}`,
});

// Start / complete a project: 30 a minute per person
export const projectProgressLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: tooMany,
  keyGenerator: (req) => `projectprogress:${req.user?._id || ipKeyGenerator(req.ip)}`,
});

// Feedback button: 5 notes an hour per person
export const feedbackLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'You sent several notes already. Please try again in an hour.' },
  keyGenerator: (req) => `feedback:${req.user?._id || ipKeyGenerator(req.ip)}`,
});
