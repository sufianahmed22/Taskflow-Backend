import mongoose from 'mongoose';
import { Attachment } from '../models/Attachment.js';
import { Task } from '../models/Task.js';
import { Project } from '../models/Project.js';
import { Activity } from '../models/Activity.js';
import { Notification } from '../models/Notification.js';
import { ROLES, NOTIFICATION_TYPES, ACTIVITY_ACTIONS } from '../utils/constants.js';
import { AppError } from '../utils/appError.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { emitToTask, emitToUser } from '../socket.js';
import { getStorage } from '../services/storage/index.js';
import { LIMITS, UploadRejected, checkUpload, makeStorageKey } from '../services/attachmentRules.js';
import { queueStorageDeletes } from '../jobs/storageCleanupJob.js';

const NOT_SET_UP = 'File uploads are not set up';

const publicShape = (a) => ({
  _id: a._id,
  taskId: a.taskId,
  name: a.originalName,
  mimeType: a.mimeType,
  size: a.size,
  uploadedBy: a.uploadedBy,
  createdAt: a.createdAt,
});

export const listAttachments = async (req, res, next) => {
  try {
    const rows = await Attachment.find({ taskId: req.task._id }).sort({ createdAt: 1 }).populate('uploadedBy', 'name avatar');
    return sendSuccess(res, 200, 'Files retrieved', {
      attachments: rows.map(publicShape),
      limits: { maxFileBytes: LIMITS.maxFileBytes, maxFilesPerRequest: LIMITS.maxFilesPerRequest, maxFilesPerTask: LIMITS.maxFilesPerTask },
      uploadsAvailable: Boolean(getStorage()),
    });
  } catch (error) {
    next(error);
  }
};

export const uploadAttachments = async (req, res, next) => {
  let claimed = 0;
  const stored = [];
  try {
    if (req.user.isSuperAdmin) return next(new AppError('Super Admin is in read-only observation mode.', 403));
    const task = req.task;

    const storage = getStorage();
    if (!storage) return next(new AppError(NOT_SET_UP, 503));

    const project = await Project.findById(task.projectId).select('status');
    if (!project || project.status === 'archived') {
      return next(new AppError('This project is archived. Restore the project before adding files.', 409));
    }

    const files = req.files || [];
    if (!files.length) return next(new AppError('Choose at least one file to add.', 400));

    // 1) Check every file first. If one is not allowed, nothing is added.
    const checked = [];
    for (const f of files) {
      try {
        checked.push({ file: f, info: await checkUpload(f) });
      } catch (err) {
        if (err instanceof UploadRejected) return next(new AppError(err.message, err.status));
        throw err;
      }
    }
    const batchBytes = checked.reduce((sum, c) => sum + c.info.size, 0);

    // 2) Room in the workspace (1 GB)
    const agg = await Attachment.aggregate([
      { $match: { workspaceId: task.workspaceId } },
      { $group: { _id: null, total: { $sum: '$size' } } },
    ]);
    const used = agg[0]?.total || 0;
    if (used + batchBytes > LIMITS.maxBytesPerWorkspace) {
      return next(new AppError('Your workspace has used all of its file space (1 GB). Remove some files first.', 413));
    }

    // 3) Room on the task (25 files). One atomic step, so two people adding at once cannot go over.
    const n = checked.length;
    const slot = await Task.updateOne(
      { _id: task._id, $or: [{ attachmentCount: { $exists: false } }, { attachmentCount: { $lte: LIMITS.maxFilesPerTask - n } }] },
      { $inc: { attachmentCount: n } }
    );
    if (!slot.modifiedCount) {
      return next(new AppError(`A task can have at most ${LIMITS.maxFilesPerTask} files. Remove one first.`, 409));
    }
    claimed = n;

    // 4) Store the bytes
    for (const c of checked) {
      const key = makeStorageKey({ workspaceId: task.workspaceId, projectId: task.projectId, taskId: task._id, name: c.info.name });
      await storage.put(key, c.file.buffer, { contentType: c.info.mimeType });
      stored.push({ key, info: c.info });
    }

    // 5) Save the records
    const created = [];
    for (const s of stored) {
      created.push(
        await Attachment.create({
          workspaceId: task.workspaceId,
          projectId: task.projectId,
          taskId: task._id,
          uploadedBy: req.user._id,
          originalName: s.info.name,
          mimeType: s.info.mimeType,
          size: s.info.size,
          storageKey: s.key,
        })
      );
    }
    claimed = 0; // everything worked, nothing to give back

    await Activity.create({
      workspaceId: task.workspaceId,
      projectId: task.projectId,
      taskId: task._id,
      actorId: req.user._id,
      action: ACTIVITY_ACTIONS.ATTACHMENT_ADDED,
      metadata: { taskTitle: task.title, fileNames: created.map((c) => c.originalName).slice(0, 5), count: created.length },
    });

    // Tell the task creator and the people assigned (not the uploader)
    const recipients = new Set();
    const creatorId = String(task.createdBy?._id || task.createdBy || '');
    if (creatorId) recipients.add(creatorId);
    for (const a of task.assigneeIds || []) recipients.add(String(a._id || a));
    recipients.delete(String(req.user._id));
    const what = created.length === 1 ? `"${created[0].originalName}"` : `${created.length} files`;
    for (const recipientId of recipients) {
      const note = await Notification.create({
        recipientId,
        senderId: req.user._id,
        taskId: task._id,
        workspaceId: task.workspaceId,
        type: NOTIFICATION_TYPES.ATTACHMENT_ADDED,
        kind: 'comment',
        title: 'New file on task',
        message: `${req.user.name} added ${what} to "${task.title}".`,
      });
      emitToUser(recipientId, 'notification:new', { title: note.title });
    }
    emitToTask(task._id, 'attachment:added', { taskId: task._id, count: created.length });

    const populated = await Attachment.find({ _id: { $in: created.map((c) => c._id) } }).populate('uploadedBy', 'name avatar');
    return sendSuccess(res, 201, created.length === 1 ? 'File added' : 'Files added', { attachments: populated.map(publicShape) });
  } catch (error) {
    // Undo whatever was done so a failed upload leaves nothing behind
    if (stored.length) await queueStorageDeletes(stored.map((s) => s.key)).catch(() => {});
    if (stored.length) await Attachment.deleteMany({ taskId: req.task._id, storageKey: { $in: stored.map((s) => s.key) } }).catch(() => {});
    if (claimed) await Task.updateOne({ _id: req.task._id }, { $inc: { attachmentCount: -claimed } }).catch(() => {});
    if (error.isOperational) return next(error);
    console.error('[attachments] upload failed:', error.message);
    return next(new AppError('We could not save your files. Nothing was added. Please try again.', 502));
  }
};

export const downloadAttachment = async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.attachmentId)) return next(new AppError('File not found', 404));
    const attachment = await Attachment.findOne({ _id: req.params.attachmentId, taskId: req.task._id }).select('+storageKey');
    if (!attachment) return next(new AppError('File not found', 404));
    const storage = getStorage();
    if (!storage) return next(new AppError(NOT_SET_UP, 503));

    res.set('Cache-Control', 'private, no-store');
    res.set('X-Content-Type-Options', 'nosniff');

    if (storage.supportsSignedUrls) {
      // A link that works for 5 minutes. The file itself never passes through this server.
      const url = await storage.signedUrl(attachment.storageKey, 300, attachment.originalName);
      return res.redirect(302, url);
    }

    const buffer = await storage.read(attachment.storageKey);
    const ascii = attachment.originalName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
    res.set('Content-Type', attachment.mimeType);
    res.set('Content-Disposition', `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(attachment.originalName)}`);
    res.set('Content-Length', String(buffer.length));
    return res.status(200).send(buffer);
  } catch (error) {
    if (error.code === 'ENOENT') return next(new AppError('This file is missing from storage.', 404));
    console.error('[attachments] download failed:', error.message);
    return next(new AppError('We could not get that file right now. Please try again.', 502));
  }
};

export const deleteAttachment = async (req, res, next) => {
  try {
    if (req.user.isSuperAdmin) return next(new AppError('Super Admin is in read-only observation mode.', 403));
    const task = req.task;
    if (!mongoose.isValidObjectId(req.params.attachmentId)) return next(new AppError('File not found', 404));
    const attachment = await Attachment.findOne({ _id: req.params.attachmentId, taskId: task._id }).select('+storageKey');
    if (!attachment) return next(new AppError('File not found', 404));

    const isUploader = String(attachment.uploadedBy) === String(req.user._id);
    const isManager = [ROLES.OWNER, ROLES.ADMIN].includes(req.membership.role);
    let isSupervisor = false;
    if (!isUploader && !isManager) {
      const project = await Project.findById(task.projectId).select('supervisorId');
      isSupervisor = Boolean(project?.supervisorId && String(project.supervisorId) === String(req.user._id));
    }
    if (!isUploader && !isManager && !isSupervisor) {
      return next(new AppError('Only the person who added a file, the project supervisor, or an Owner/Admin can remove it.', 403));
    }

    const removed = await Attachment.deleteOne({ _id: attachment._id });
    if (!removed.deletedCount) return next(new AppError('File not found', 404));
    await Task.updateOne({ _id: task._id, attachmentCount: { $gt: 0 } }, { $inc: { attachmentCount: -1 } });
    // Storage may be down: remember the key and retry later instead of failing the person
    await queueStorageDeletes([attachment.storageKey]);

    await Activity.create({
      workspaceId: task.workspaceId,
      projectId: task.projectId,
      taskId: task._id,
      actorId: req.user._id,
      action: ACTIVITY_ACTIONS.ATTACHMENT_REMOVED,
      metadata: { taskTitle: task.title, fileName: attachment.originalName },
    });
    emitToTask(task._id, 'attachment:removed', { taskId: task._id, attachmentId: attachment._id });
    return sendSuccess(res, 200, 'File removed', null);
  } catch (error) {
    next(error);
  }
};
