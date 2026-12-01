import multer from 'multer';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { AppError } from '../utils/appError.js';
import { LIMITS } from '../services/attachmentRules.js';

// Files are checked in memory (first bytes, size) before anything is stored.
const uploader = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: LIMITS.maxFileBytes, files: LIMITS.maxFilesPerRequest, fields: 5, fieldSize: 1024, parts: 20 },
});

export const receiveFiles = (req, res, next) => {
  uploader.array('files', LIMITS.maxFilesPerRequest)(req, res, (err) => {
    if (!err) return next();
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') return next(new AppError('One of the files is bigger than 10 MB.', 413));
      if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') {
        return next(new AppError(`You can add up to ${LIMITS.maxFilesPerRequest} files at a time.`, 400));
      }
      return next(new AppError('We could not read the files you sent. Please try again.', 400));
    }
    return next(new AppError('We could not read the files you sent. Please try again.', 400));
  });
};

// Per signed-in person (counts every try, so it also limits endless failed uploads)
export const uploadLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `upload:${req.user?._id || ipKeyGenerator(req.ip)}`,
  message: { success: false, message: 'Too many uploads. Please wait a while and try again.' },
});
