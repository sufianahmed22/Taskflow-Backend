// Must be the very first import: ES module imports are hoisted, so loading .env later
// (as dotenv.config() in the body did) leaves modules like pushService reading empty env vars.
import 'dotenv/config';
import express from 'express';
import http from 'http';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';

import { connectDB } from './config/db.js';
import apiRouter from './routes/index.js';
import { errorHandler } from './middleware/errorHandler.js';
import { sanitizeInputs } from './middleware/sanitizeMiddleware.js';
import { AppError } from './utils/appError.js';
import { initSocket } from './socket.js';
import { startDailyPenaltyJob } from './jobs/dailyPenaltyJob.js';
import { startEmailDigestJob } from './jobs/emailDigestJob.js';
import { startStorageCleanupJob } from './jobs/storageCleanupJob.js';
import { startRecurringTasksJob } from './jobs/recurringTasksJob.js';
import { startWeeklySummaryJob } from './jobs/weeklySummaryJob.js';
import './services/notificationEmails.js'; // turns notifications into emails
import { assertJwtSecret } from './utils/jwtSecret.js';
import { originGuard } from './middleware/originGuard.js';
import { getAllowedOrigins } from './config/origins.js';

assertJwtSecret();

const app = express();
const httpServer = http.createServer(app);
initSocket(httpServer);

// Behind a reverse proxy (Render, Heroku, ...) the real client IP is in X-Forwarded-For.
// Without this every user shares the proxy's IP and rate limiting punishes everybody at once.
if (process.env.TRUST_PROXY) {
  app.set('trust proxy', Number.isNaN(Number(process.env.TRUST_PROXY)) ? process.env.TRUST_PROXY : Number(process.env.TRUST_PROXY));
} else if (process.env.NODE_ENV === 'production') {
  app.set('trust proxy', 1);
}

// Security HTTP headers
app.use(helmet());

// CORS configuration (origins come from CLIENT_URL, comma-separated)
app.use(
  cors({
    origin: (origin, callback) => {
      // No Origin header = non-browser client (curl, server-to-server, tests)
      if (!origin || getAllowedOrigins().includes(origin)) {
        callback(null, true);
      } else {
        // Do not throw: just omit the CORS headers so the browser blocks the response
        callback(null, false);
      }
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'X-Timezone'],
  })
);

// Global rate limiting (API only). Tune it with RATE_LIMIT_MAX and RATE_LIMIT_WINDOW_MINUTES, or turn it
// off with RATE_LIMIT_DISABLED=true (for example on a private network or a busy test site).
// The failed-login limits further down are separate and always stay on.
const positiveInt = (value, fallback) => {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};
const RATE_LIMIT_DISABLED = String(process.env.RATE_LIMIT_DISABLED || '').toLowerCase() === 'true';
const RATE_LIMIT_MAX = positiveInt(process.env.RATE_LIMIT_MAX, 200);
const RATE_LIMIT_WINDOW_MINUTES = positiveInt(process.env.RATE_LIMIT_WINDOW_MINUTES, 15);

if (RATE_LIMIT_DISABLED) {
  if (process.env.NODE_ENV === 'production') {
    console.warn('[security] RATE_LIMIT_DISABLED=true: the general request limit is OFF in production.');
  }
} else {
  const limiter = rateLimit({
    windowMs: RATE_LIMIT_WINDOW_MINUTES * 60 * 1000,
    max: RATE_LIMIT_MAX,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      success: false,
      message: `Too many requests from this IP. Please try again after ${RATE_LIMIT_WINDOW_MINUTES} minutes.`,
    },
  });
  app.use('/api', limiter);
}

// Body parsers (JSON only - the API has no form endpoints, and dropping urlencoded closes the
// classic "<form method=POST>" CSRF vector)
app.use(express.json({ limit: '10kb' }));
app.use(cookieParser());

// CSRF: reject state-changing requests coming from foreign origins
app.use('/api', originGuard);

app.use(sanitizeInputs);

// Brute-force protection for credential endpoints. Only FAILED attempts are counted, so normal
// users are never locked out by their own successful logins.
const authFailureMessage = {
  success: false,
  message: 'Too many failed authentication attempts. Please try again later.',
};
const authIpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: authFailureMessage,
});
const authAccountLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    return `${ipKeyGenerator(req.ip)}|${email}`;
  },
  message: authFailureMessage,
});
for (const route of ['/api/auth/login', '/api/auth/register', '/api/auth/google']) {
  app.use(route, authIpLimiter, authAccountLimiter);
}
// Secret-link endpoints have no email in the request, so only the per-address-of-caller limit applies
for (const route of ['/api/auth/reset-password', '/api/auth/verify-email', '/api/auth/2fa/verify']) {
  app.use(route, authIpLimiter);
}

// Mount API routes under /api only
app.use('/api', apiRouter);

// 404 handler for undefined routes
app.use((req, res, next) => {
  next(new AppError(`Cannot find ${req.method} ${req.originalUrl} on this server`, 404));
});

// Centralized error handling middleware
app.use(errorHandler);

// Connect to MongoDB
connectDB();

const PORT = process.env.PORT || 5000;
let server;

// Start listening if not running in test mode
if (process.env.NODE_ENV !== 'test') {
  server = httpServer.listen(PORT, () => {
    console.log(`🚀 TaskFlow Server running in ${process.env.NODE_ENV || 'development'} mode on port ${PORT}`);
    console.log(`📡 Health Check endpoint: http://localhost:${PORT}/api/health`);
    console.log(`⚡ Real-Time Socket.IO initialized`);
  });
  // Overdue 24h task penalties run on a schedule (never inside GET requests)
  startDailyPenaltyJob();
  // Daily summary emails and the safety net for instant emails
  startEmailDigestJob();
  // Removes files from storage that could not be removed at once
  startStorageCleanupJob();
  if (String(process.env.TWO_FACTOR_ENCRYPTION_KEY || '').length < 32) {
    console.warn('ℹ️  Two-step sign-in is switched off: set TWO_FACTOR_ENCRYPTION_KEY (32+ characters) in .env to allow it.');
  }
  // Makes the copies of repeating tasks
  startRecurringTasksJob();
  startWeeklySummaryJob();
}

// Process exception handlers
process.on('unhandledRejection', (err) => {
  console.error(`❌ Unhandled Rejection: ${err.message}`);
  if (process.env.NODE_ENV === 'production' && server) {
    server.close(() => process.exit(1));
  }
});

process.on('uncaughtException', (err) => {
  console.error(`❌ Uncaught Exception: ${err.message}`);
  if (process.env.NODE_ENV === 'production') {
    process.exit(1);
  }
});

export { app, server };
export default app;
