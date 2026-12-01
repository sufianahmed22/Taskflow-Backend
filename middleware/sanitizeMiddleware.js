// Strips keys starting with $ or containing . from the request body / params to prevent NoSQL operator
// injection.
//
// NOTE: req.query is intentionally NOT touched. In Express 5 `req.query` is a getter that re-parses the
// URL on every access, so mutating it had no effect (false sense of security). With the default
// "simple" query parser nested operator objects cannot be produced from a query string anyway, and every
// handler coerces query values with asSafeString() / explicit validation.
const sanitizeInPlace = (obj) => {
  if (!obj || typeof obj !== 'object') return;
  for (const key of Object.keys(obj)) {
    if (key.startsWith('$') || key.includes('.')) {
      delete obj[key];
    } else if (typeof obj[key] === 'object' && obj[key] !== null) {
      sanitizeInPlace(obj[key]);
    }
  }
};

export const sanitizeInputs = (req, res, next) => {
  if (req.body && typeof req.body === 'object') sanitizeInPlace(req.body);
  if (req.params && typeof req.params === 'object') sanitizeInPlace(req.params);
  next();
};
