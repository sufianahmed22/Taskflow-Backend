import { Server } from 'socket.io';
import jwt from 'jsonwebtoken';
import { checkSession } from './services/sessions.js';
import { User } from './models/User.js';
import mongoose from 'mongoose';
import { Membership } from './models/Membership.js';
import { Task } from './models/Task.js';
import { getJwtSecret } from './utils/jwtSecret.js';
import { getAllowedOrigins } from './config/origins.js';

let io = null;

export const initSocket = (httpServer) => {
  io = new Server(httpServer, {
    cors: {
      origin: getAllowedOrigins(),
      credentials: true,
      methods: ['GET', 'POST'],
    },
    // Block cross-site WebSocket hijacking: the cookie would otherwise authenticate a socket opened
    // from any website. Non-browser clients send no Origin header and are allowed.
    allowRequest: (req, callback) => {
      const origin = req.headers.origin;
      callback(null, !origin || getAllowedOrigins().includes(origin));
    },
  });

  // Authentication middleware using JWT from cookies
  io.use(async (socket, next) => {
    try {
      const cookieHeader = socket.handshake.headers.cookie;
      let token = null;

      if (cookieHeader) {
        const cookies = Object.fromEntries(
          cookieHeader.split('; ').map((c) => {
            const [k, ...v] = c.split('=');
            return [k, decodeURIComponent(v.join('='))];
          })
        );
        token = cookies.token;
      }

      // Also support auth.token in handshake
      if (!token && socket.handshake.auth?.token) {
        token = socket.handshake.auth.token;
      }

      if (!token) {
        return next(new Error('Authentication required for real-time socket'));
      }

      // Tokens are signed as { id } (see utils/jwt.js)
      const decoded = jwt.verify(token, getJwtSecret());

      const user = await User.findById(decoded.id).select('-password');
      if (!user) {
        return next(new Error('User no longer exists'));
      }
      if (decoded.jti && !(await checkSession(decoded.jti))) {
        return next(new Error('This login was signed out'));
      }

      socket.user = user;
      next();
    } catch (err) {
      next(new Error('Invalid or expired socket token'));
    }
  });

  io.on('connection', (socket) => {
    // Join personal room for private notifications
    socket.join(`user:${socket.user._id}`);

    // SuperAdmin-only room (platform-wide observer events such as workspace:created)
    if (socket.user.isSuperAdmin) {
      socket.join('superadmin');
    }

    // Join workspace room with membership check
    socket.on('workspace:join', async (workspaceId) => {
      try {
        if (!workspaceId || !mongoose.Types.ObjectId.isValid(workspaceId)) return;

        if (socket.user.isSuperAdmin) {
          socket.join(`workspace:${workspaceId}`);
          return;
        }

        const isMember = await Membership.findOne({
          workspaceId,
          userId: socket.user._id,
        });

        if (isMember) {
          socket.join(`workspace:${workspaceId}`);
        }
      } catch (err) {
        console.error('Error joining workspace socket room:', err);
      }
    });

    socket.on('workspace:leave', (workspaceId) => {
      if (workspaceId) {
        socket.leave(`workspace:${workspaceId}`);
      }
    });

    // Join task room for live discussion and editing
    // Membership of the task's workspace is verified first (otherwise any logged-in user could
    // subscribe to live comments of tasks in other workspaces).
    socket.on('task:join', async (taskId) => {
      try {
        if (!taskId || !mongoose.Types.ObjectId.isValid(taskId)) return;

        const task = await Task.findById(taskId).select('workspaceId');
        if (!task) return;

        if (!socket.user.isSuperAdmin) {
          const isMember = await Membership.exists({
            workspaceId: task.workspaceId,
            userId: socket.user._id,
          });
          if (!isMember) return;
        }

        socket.join(`task:${taskId}`);
      } catch (err) {
        console.error('Error joining task socket room:', err);
      }
    });

    socket.on('task:leave', (taskId) => {
      if (taskId) {
        socket.leave(`task:${taskId}`);
      }
    });

    socket.on('disconnect', () => {
      // Automatic cleanup on disconnect
    });
  });

  return io;
};

export const getIO = () => io;

export const emitToWorkspace = (workspaceId, event, data) => {
  if (io && workspaceId) {
    io.to(`workspace:${workspaceId}`).emit(event, data);
  }
};

export const emitToSuperAdmins = (event, data) => {
  if (io) {
    io.to('superadmin').emit(event, data);
  }
};

export const emitToUser = (userId, event, data) => {
  if (io && userId) {
    io.to(`user:${userId}`).emit(event, data);
  }
};

export const emitToTask = (taskId, event, data) => {
  if (io && taskId) {
    io.to(`task:${taskId}`).emit(event, data);
  }
};
