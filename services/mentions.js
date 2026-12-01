// @mentions in comments and project discussion.
// The browser sends the ids of the people picked from the list. We accept them only if:
//  - there are at most 10, each is a member of THIS workspace (never the SuperAdmin), and
//  - each one really appears in the text as "@Name" (nobody can be pinged invisibly).
import mongoose from 'mongoose';
import { Membership } from '../models/Membership.js';
import { Notification } from '../models/Notification.js';
import { NOTIFICATION_TYPES } from '../utils/constants.js';
import { AppError } from '../utils/appError.js';
import { emitToUser } from '../socket.js';

export const MAX_MENTIONS = 10;

export const resolveMentions = async ({ content, ids, workspaceId }) => {
  const unique = [...new Set((ids || []).map(String))];
  if (!unique.length) return [];
  if (unique.length > MAX_MENTIONS) throw new AppError(`You can mention up to ${MAX_MENTIONS} people in one message.`, 400);
  const bad = new AppError('You can only mention people who are members of this workspace.', 400);
  if (!unique.every((id) => mongoose.isValidObjectId(id))) throw bad;
  const memberships = await Membership.find({ workspaceId, userId: { $in: unique } }).populate('userId', 'name isSuperAdmin');
  if (memberships.length !== unique.length) throw bad;
  for (const m of memberships) {
    if (!m.userId || m.userId.isSuperAdmin) throw bad;
    if (!String(content).includes(`@${m.userId.name}`)) {
      throw new AppError(`"@${m.userId.name}" must also be written in the message to mention that person.`, 400);
    }
  }
  return unique.map((id) => new mongoose.Types.ObjectId(id));
};

const snippet = (text) => {
  const t = String(text).replace(/\s+/g, ' ').trim();
  return t.length > 140 ? `${t.slice(0, 140)}...` : t;
};

// Tell the mentioned people (not the author). `only` limits it to the newly added ones when a message is edited.
export const notifyMentions = async ({ mentioned, only, authorId, authorName, workspaceId, where, content, taskId = null, projectId = null }) => {
  const skip = new Set([String(authorId)]);
  const targets = (only || mentioned).map(String).filter((id) => !skip.has(id));
  const sent = [];
  for (const recipientId of [...new Set(targets)]) {
    const note = await Notification.create({
      recipientId,
      senderId: authorId,
      workspaceId,
      type: NOTIFICATION_TYPES.MENTION,
      kind: 'mention',
      title: `${authorName} mentioned you`,
      message: `${authorName} mentioned you ${where}: "${snippet(content)}"`,
      ...(taskId ? { taskId, resourceType: 'task', resourceId: taskId } : { resourceType: 'project', resourceId: projectId }),
    });
    emitToUser(recipientId, 'notification:new', note);
    sent.push(recipientId);
  }
  return sent;
};
