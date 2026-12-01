import { AppError } from '../utils/appError.js';

export const errorHandler = (err, req, res, next) => {
  let error = { ...err };
  error.message = err.message;
  error.statusCode = err.statusCode || 500;

  // Handle Mongoose Bad ObjectId (CastError)
  if (err.name === 'CastError') {
    const message = `Invalid format for resource ID: ${err.value}`;
    error = new AppError(message, 400);
  }

  // Handle Mongoose Duplicate Key Error (E11000)
  if (err.code === 11000) {
    const fields = Object.keys(err.keyValue || {});
    const fieldString = fields.length ? fields.join(', ') : 'field';
    const message = `Duplicate value entered for ${fieldString}. Please use another value.`;
    error = new AppError(message, 409);
  }

  // Handle Mongoose Validation Error
  if (err.name === 'ValidationError') {
    const messages = Object.values(err.errors).map((val) => val.message);
    const message = `Validation error: ${messages.join('. ')}`;
    error = new AppError(message, 400);
  }

  // Handle JWT Errors
  if (err.name === 'JsonWebTokenError') {
    error = new AppError('Invalid authentication token. Please log in again.', 401);
  }

  if (err.name === 'TokenExpiredError') {
    error = new AppError('Your session has expired. Please log in again.', 401);
  }

  // Handle Zod Validation Error (if error.issues exists)
  if (err.issues && Array.isArray(err.issues)) {
    const formattedErrors = err.issues.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message,
    }));
    return res.status(400).json({
      success: false,
      message: 'Validation failed',
      errors: formattedErrors,
    });
  }

  const statusCode = error.statusCode || 500;
  const isProduction = process.env.NODE_ENV === 'production';

  // Only errors we raised on purpose (AppError / converted known errors) or http-errors flagged `expose`
  // may show their message to clients. Anything else (driver errors, bugs) is replaced in production.
  const isSafeToExpose = error.isOperational === true || err.expose === true;
  const message =
    isProduction && !isSafeToExpose
      ? 'Something went wrong. Please try again later.'
      : error.message || 'Internal Server Error';

  if (!isSafeToExpose) {
    console.error(`❌ ${req.method} ${String(req.originalUrl).replace(/(\/api\/calendar\/)[^?#]*/, '$1[hidden]')} -> ${statusCode}: ${err.message}`);
  }

  res.status(statusCode).json({
    success: false,
    message,
    ...(isProduction ? {} : { stack: err.stack }),
  });
};
