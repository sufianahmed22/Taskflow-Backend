import { Feedback } from '../models/Feedback.js';
import { User } from '../models/User.js';
import { Membership } from '../models/Membership.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { AppError } from '../utils/appError.js';
import { queueEmail } from '../services/emailService.js';

const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

export const createFeedback = async (req, res, next) => {
  try {
    if (req.user.isSuperAdmin) throw new AppError('Super Admin is in read-only observation mode and cannot send feedback.', 403);
    const { kind, note, pagePath, workspaceId } = req.body;
    let ws = null;
    if (workspaceId) {
      if (!(await Membership.exists({ workspaceId, userId: req.user._id }))) throw new AppError('You are not a member of this workspace', 403);
      ws = workspaceId;
    }
    const item = await Feedback.create({ userId: req.user._id, workspaceId: ws, kind, note, pagePath: pagePath || '' });

    // Optional: tell the person who runs the site. Name and note only, never an email address of the sender.
    const to = String(process.env.FEEDBACK_NOTIFY_EMAIL || '').trim();
    if (EMAIL_RE.test(to)) {
      queueEmail({ to, subject: `New TaskFlow feedback (${kind})`, text: `${req.user.name} wrote (${kind}${pagePath ? `, page ${pagePath}` : ''}):\n\n${note}` });
    }
    return sendSuccess(res, 201, 'Thank you! Your note was sent.', { id: String(item._id) });
  } catch (e) { next(e); }
};

// SuperAdmin only (read-only list). Names, never email addresses.
export const listFeedback = async (req, res, next) => {
  try {
    if (!req.user.isSuperAdmin) return next(new AppError('Access forbidden: SuperAdmin credentials required', 403));
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20));
    const filter = {};
    if (['idea', 'problem', 'other'].includes(req.query.kind)) filter.kind = req.query.kind;
    const [total, items] = await Promise.all([
      Feedback.countDocuments(filter),
      Feedback.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    ]);
    const users = await User.find({ _id: { $in: items.map((i) => i.userId) } }).select('name').lean();
    const names = new Map(users.map((u) => [String(u._id), u.name]));
    return sendSuccess(res, 200, 'Feedback retrieved successfully', {
      items: items.map((i) => ({ id: String(i._id), kind: i.kind, note: i.note, pagePath: i.pagePath, name: names.get(String(i.userId)) || 'Former member', createdAt: i.createdAt })),
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) || 1 },
    });
  } catch (e) { next(e); }
};
