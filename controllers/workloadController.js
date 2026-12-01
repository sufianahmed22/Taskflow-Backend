import { Workspace } from '../models/Workspace.js';
import { Activity } from '../models/Activity.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { ACTIVITY_ACTIONS } from '../utils/constants.js';
import { buildWorkload } from '../services/workload.js';
import { resolveTimeZone } from '../utils/timeUtils.js';

export const getWorkload = async (req, res, next) => {
  try {
    const data = await buildWorkload({ workspace: req.workspace, user: req.user, membership: req.membership, timeZone: resolveTimeZone(req.user.timeZone) });
    return sendSuccess(res, 200, 'Workload retrieved successfully', data);
  } catch (e) { next(e); }
};

// Owner only (the route checks the role)
export const setWorkloadLimit = async (req, res, next) => {
  try {
    await Workspace.updateOne({ _id: req.workspace._id }, { $set: { workloadLimit: req.body.limit } });
    await Activity.create({ workspaceId: req.workspace._id, actorId: req.user._id, action: ACTIVITY_ACTIONS.WORKSPACE_SETTINGS_UPDATED, metadata: { changes: { workloadLimit: req.body.limit } } });
    return sendSuccess(res, 200, 'Workload limit saved', { limit: req.body.limit });
  } catch (e) { next(e); }
};
