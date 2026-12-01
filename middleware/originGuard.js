import { AppError } from '../utils/appError.js';
import { getAllowedOrigins } from '../config/origins.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

// CSRF defence for cookie-authenticated APIs (the cookie is SameSite=None in production, so the browser
// would otherwise attach it to requests triggered by ANY website).
// Every state-changing request that carries an Origin (or, as a fallback, a Referer) header must come from
// an allowed origin. Requests with neither header are not browser-initiated cross-site requests
// (curl, server-to-server, tests), so they cannot be CSRF and are let through.
export const originGuard = (req, res, next) => {
  if (SAFE_METHODS.has(req.method)) return next();

  let source = req.headers.origin;

  if (!source && req.headers.referer) {
    try {
      source = new URL(req.headers.referer).origin;
    } catch {
      source = 'invalid';
    }
  }

  if (!source) return next();

  const sameOrigin = `${req.protocol}://${req.get('host')}`;
  if (source === sameOrigin || getAllowedOrigins().includes(source)) return next();

  return next(new AppError('Cross-site request blocked: origin not allowed.', 403));
};
