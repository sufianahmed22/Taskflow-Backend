import jwt from 'jsonwebtoken';
import { User } from '../models/User.js';
import { AppError } from '../utils/appError.js';
import { getJwtSecret } from '../utils/jwtSecret.js';
import { checkSession } from '../services/sessions.js';

export const protect = async (req, res, next) => {
  try {
    let token;

    // 1. Get token from HTTP-only cookie or Authorization header
    if (req.cookies && req.cookies.token) {
      token = req.cookies.token;
    } else if (
      req.headers.authorization &&
      req.headers.authorization.startsWith('Bearer')
    ) {
      token = req.headers.authorization.split(' ')[1];
    }

    if (!token) {
      return next(new AppError('You are not logged in. Please log in to gain access.', 401));
    }

    // 2. Verify token
    const decoded = jwt.verify(token, getJwtSecret());

    // 3. Check if user still exists
    const currentUser = await User.findById(decoded.id);
    if (!currentUser) {
      return next(
        new AppError('The user belonging to this token no longer exists.', 401)
      );
    }

    // 3b. A password change (or reset) ends every older login
    if (currentUser.passwordChangedAt && decoded.iat < Math.floor(currentUser.passwordChangedAt.getTime() / 1000)) {
      return next(new AppError('Your password was changed. Please log in again.', 401));
    }

    // 3c. A login that was signed out (from the sessions list) stops working at once.
    // Logins made before sessions existed have no jti and keep working until they expire.
    if (decoded.jti && !(await checkSession(decoded.jti))) {
      return next(new AppError('You were signed out. Please log in again.', 401));
    }

    // 4. Grant access to protected route
    req.user = currentUser;
    req.sessionJti = decoded.jti || null;
    next();
  } catch (error) {
    next(error);
  }
};
