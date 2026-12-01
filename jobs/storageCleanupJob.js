// Removes files from storage that could not be removed at once. Safe to run any time, any number of times.
import { PendingStorageDelete } from '../models/PendingStorageDelete.js';
import { Attachment } from '../models/Attachment.js';
import { getStorage } from '../services/storage/index.js';

const MAX_ATTEMPTS = 20;

// Remember keys that must be removed (and try right away in the background)
export const queueStorageDeletes = async (keys) => {
  const unique = [...new Set((keys || []).filter(Boolean))];
  for (const storageKey of unique) {
    try {
      await PendingStorageDelete.updateOne({ storageKey }, { $setOnInsert: { storageKey, nextAttemptAt: new Date() } }, { upsert: true });
    } catch (err) {
      if (err.code !== 11000) throw err;
    }
  }
  if (unique.length) setImmediate(() => processPendingStorageDeletes().catch(() => {}));
};

// Queue every file of some tasks / a project / a workspace, then forget the records. Used by the cascades.
export const detachAttachments = async (filter) => {
  const rows = await Attachment.find(filter).select('+storageKey');
  if (!rows.length) return 0;
  await queueStorageDeletes(rows.map((r) => r.storageKey));
  await Attachment.deleteMany({ _id: { $in: rows.map((r) => r._id) } });
  return rows.length;
};

export const processPendingStorageDeletes = async (now = new Date(), limit = 50) => {
  const storage = getStorage();
  if (!storage) return 0;
  const due = await PendingStorageDelete.find({ gaveUp: false, nextAttemptAt: { $lte: now } }).limit(limit);
  let removed = 0;
  for (const row of due) {
    try {
      await storage.remove(row.storageKey);
      await PendingStorageDelete.deleteOne({ _id: row._id });
      removed += 1;
    } catch (err) {
      const attempts = row.attempts + 1;
      const waitMs = Math.min(2 ** attempts, 360) * 60 * 1000; // 2 min ... 6 hours
      await PendingStorageDelete.updateOne(
        { _id: row._id },
        { $set: { attempts, lastError: String(err.message || '').slice(0, 200), nextAttemptAt: new Date(now.getTime() + waitMs), gaveUp: attempts >= MAX_ATTEMPTS } }
      );
    }
  }
  return removed;
};

let timer = null;
export const startStorageCleanupJob = (intervalMs = 10 * 60 * 1000) => {
  if (timer) return timer;
  timer = setInterval(() => processPendingStorageDeletes().catch((e) => console.error('Storage cleanup failed:', e.message)), intervalMs);
  timer.unref?.();
  return timer;
};
export const stopStorageCleanupJob = () => {
  if (timer) clearInterval(timer);
  timer = null;
};
