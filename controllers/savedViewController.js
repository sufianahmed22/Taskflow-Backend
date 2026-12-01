import { SavedView } from '../models/SavedView.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { AppError } from '../utils/appError.js';

export const MAX_VIEWS = 20;

// Ready-made views everybody gets. They cannot be changed or removed.
export const PRESET_VIEWS = [
  { id: 'preset-overdue', name: 'My overdue tasks', preset: true, filters: { onlyMine: true, overdue: true } },
  { id: 'preset-week', name: 'Due this week', preset: true, filters: { dueThisWeek: true } },
  { id: 'preset-review', name: 'Waiting for my review', preset: true, filters: { waitingForMyReview: true } },
];

const shape = (v) => ({ id: String(v._id), name: v.name, filters: v.filters || {}, preset: false });
const observerGuard = (req) => {
  if (req.user.isSuperAdmin) throw new AppError('Super Admin is in read-only observation mode and cannot save views.', 403);
};
const findMine = async (req) => {
  const view = await SavedView.findOne({ _id: req.params.viewId, workspaceId: req.workspace._id });
  // someone else's view looks exactly like a missing one
  if (!view || String(view.userId) !== String(req.user._id)) throw new AppError('View not found', 404);
  return view;
};

export const listViews = async (req, res, next) => {
  try {
    const mine = req.user.isSuperAdmin ? [] : await SavedView.find({ workspaceId: req.workspace._id, userId: req.user._id }).sort({ createdAt: 1 });
    return sendSuccess(res, 200, 'Views retrieved successfully', { presets: PRESET_VIEWS, views: mine.map(shape), max: MAX_VIEWS });
  } catch (e) { next(e); }
};

export const createView = async (req, res, next) => {
  try {
    observerGuard(req);
    const count = await SavedView.countDocuments({ workspaceId: req.workspace._id, userId: req.user._id });
    if (count >= MAX_VIEWS) throw new AppError(`You can save up to ${MAX_VIEWS} views. Remove one first.`, 409);
    const view = await SavedView.create({ userId: req.user._id, workspaceId: req.workspace._id, name: req.body.name, filters: req.body.filters });
    return sendSuccess(res, 201, 'View saved', { view: shape(view) });
  } catch (e) { next(e); }
};

export const updateView = async (req, res, next) => {
  try {
    observerGuard(req);
    const view = await findMine(req);
    if (req.body.name !== undefined) view.name = req.body.name;
    if (req.body.filters !== undefined) { view.filters = req.body.filters; view.markModified('filters'); }
    await view.save();
    return sendSuccess(res, 200, 'View updated', { view: shape(view) });
  } catch (e) { next(e); }
};

export const deleteView = async (req, res, next) => {
  try {
    observerGuard(req);
    const view = await findMine(req);
    await SavedView.deleteOne({ _id: view._id });
    return sendSuccess(res, 200, 'View removed', null);
  } catch (e) { next(e); }
};
