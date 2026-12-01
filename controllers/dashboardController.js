import mongoose from 'mongoose';
import { Project } from '../models/Project.js';
import { Task } from '../models/Task.js';
import { Activity } from '../models/Activity.js';
import { sendSuccess } from '../utils/apiResponse.js';

export const getWorkspaceDashboard = async (req, res, next) => {
  try {
    const workspaceId = req.workspace._id;
    const userId = req.user._id;
    const now = new Date();
    const next7Days = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

    // 1. Projects aggregation
    const allProjects = await Project.find({ workspaceId });
    const totalProjects = allProjects.length;
    const activeProjects = allProjects.filter(
      (p) => !p.isArchived && p.status === 'active'
    ).length;
    const completedProjects = allProjects.filter(
      (p) => !p.isArchived && p.status === 'completed'
    ).length;
    const archivedProjects = allProjects.filter((p) => p.isArchived).length;

    // 2. Tasks Aggregation by Status
    const statusCountsRaw = await Task.aggregate([
      { $match: { workspaceId } },
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]);

    const statusCounts = {
      todo: 0,
      'in-progress': 0,
      'in-review': 0,
      done: 0,
    };
    statusCountsRaw.forEach((item) => {
      if (statusCounts[item._id] !== undefined) {
        statusCounts[item._id] = item.count;
      }
    });

    const totalTasks =
      statusCounts.todo +
      statusCounts['in-progress'] +
      statusCounts['in-review'] +
      statusCounts.done;

    const completionRate =
      totalTasks > 0 ? Math.round((statusCounts.done / totalTasks) * 100) : 0;

    // 3. Tasks Aggregation by Priority
    const priorityCountsRaw = await Task.aggregate([
      { $match: { workspaceId } },
      { $group: { _id: '$priority', count: { $sum: 1 } } },
    ]);

    const priorityCounts = {
      low: 0,
      medium: 0,
      high: 0,
      urgent: 0,
    };
    priorityCountsRaw.forEach((item) => {
      if (priorityCounts[item._id] !== undefined) {
        priorityCounts[item._id] = item.count;
      }
    });

    // 4. Overdue tasks count
    const overdueTasksCount = await Task.countDocuments({
      workspaceId,
      status: { $ne: 'done' },
      dueDate: { $ne: null, $lt: now },
    });

    // 5. Tasks assigned to current user
    const myTasksCount = await Task.countDocuments({
      workspaceId,
      assigneeIds: userId,
      status: { $ne: 'done' },
    });

    // 6. Upcoming deadlines (next 7 days)
    const upcomingDeadlines = await Task.find({
      workspaceId,
      status: { $ne: 'done' },
      dueDate: { $gte: now, $lte: next7Days },
    })
      .populate('projectId', 'name color')
      .populate('assigneeIds', 'name avatar')
      .sort({ dueDate: 1 })
      .limit(6);

    // 7. My Assigned Tasks Preview
    const myAssignedTasks = await Task.find({
      workspaceId,
      assigneeIds: userId,
    })
      .populate('projectId', 'name color')
      .sort({ status: 1, dueDate: 1, createdAt: -1 })
      .limit(6);

    // 8. Project Progress Breakdown
    const projectProgress = await Promise.all(
      allProjects
        .filter((p) => !p.isArchived)
        .slice(0, 8)
        .map(async (p) => {
          const pTotal = await Task.countDocuments({ projectId: p._id });
          const pDone = await Task.countDocuments({
            projectId: p._id,
            status: 'done',
          });
          const progress = pTotal > 0 ? Math.round((pDone / pTotal) * 100) : 0;
          return {
            _id: p._id,
            name: p.name,
            color: p.color || '#6366f1',
            status: p.status,
            totalTasks: pTotal,
            completedTasks: pDone,
            progress,
          };
        })
    );

    // 9. Recent Workspace Activities
    const recentActivities = await Activity.find({ workspaceId })
      .populate('actorId', 'name avatar')
      .populate('projectId', 'name color')
      .populate('taskId', 'title')
      .sort({ createdAt: -1 })
      .limit(8);

    return sendSuccess(res, 200, 'Dashboard statistics retrieved successfully', {
      stats: {
        projects: {
          total: totalProjects,
          active: activeProjects,
          completed: completedProjects,
          archived: archivedProjects,
        },
        tasks: {
          total: totalTasks,
          todo: statusCounts.todo,
          inProgress: statusCounts['in-progress'],
          inReview: statusCounts['in-review'],
          done: statusCounts.done,
          overdue: overdueTasksCount,
          completionRate,
          assignedToMe: myTasksCount,
        },
        priorityCounts,
        statusCounts,
      },
      projectProgress,
      upcomingDeadlines,
      myAssignedTasks,
      recentActivities,
    });
  } catch (error) {
    next(error);
  }
};
