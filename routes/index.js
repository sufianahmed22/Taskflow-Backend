import { Router } from 'express';
import healthRoutes from './healthRoutes.js';
import authRoutes from './authRoutes.js';
import userRoutes from './userRoutes.js';
import workspaceRoutes from './workspaceRoutes.js';
import projectRoutes from './projectRoutes.js';
import taskRoutes from './taskRoutes.js';
import commentRoutes from './commentRoutes.js';
import notificationRoutes from './notificationRoutes.js';
import adminRoutes from './adminRoutes.js';
import developerRoutes from './developerRoutes.js';
import flagRoutes from './flagRoutes.js';
import invitationRoutes from './invitationRoutes.js';
import emailRoutes from './emailRoutes.js';
import calendarRoutes from './calendarRoutes.js';
import feedbackRoutes from './feedbackRoutes.js';

const apiRouter = Router();

apiRouter.use('/health', healthRoutes);
apiRouter.use('/auth', authRoutes);
apiRouter.use('/users', userRoutes);
apiRouter.use('/workspaces', workspaceRoutes);
apiRouter.use('/projects', projectRoutes);
apiRouter.use('/tasks', taskRoutes);
apiRouter.use('/comments', commentRoutes);
apiRouter.use('/notifications', notificationRoutes);
apiRouter.use('/admin', adminRoutes);
apiRouter.use('/developer', developerRoutes);
apiRouter.use('/flags', flagRoutes);
apiRouter.use('/invitations', invitationRoutes);
apiRouter.use('/email', emailRoutes);
apiRouter.use('/calendar', calendarRoutes);
apiRouter.use('/feedback', feedbackRoutes);

export default apiRouter;
