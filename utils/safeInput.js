import { AppError } from './appError.js';

// Escape user text before it is used inside a MongoDB $regex (prevents regex injection / ReDoS).
export const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Coerce a query-string value to a trimmed string.
// Arrays / objects (e.g. ?q=a&q=b) are rejected with a 400 instead of crashing with a 500.
export const asSafeString = (value, { field = 'query', maxLength = 100 } = {}) => {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') {
    throw new AppError(`Invalid ${field}: a single text value is required.`, 400);
  }
  const trimmed = value.trim();
  if (trimmed.length > maxLength) {
    throw new AppError(`${field} is too long (maximum ${maxLength} characters).`, 400);
  }
  return trimmed;
};
