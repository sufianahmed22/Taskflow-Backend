// Creates the copies of repeating tasks. Runs every 15 minutes and is safe to run any number of times:
//  - one copy per (series, date), enforced by a unique index
//  - after a long break only ONE catch-up copy is made (never a flood)
//  - archived projects are skipped (the copy comes after the project is restored)
import { Task } from '../models/Task.js';
import { dueAndNext } from '../utils/recurrence.js';
import { createOccurrence } from '../services/recurringTasks.js';

export const runRecurringTasks = async (now = new Date(), limit = 200) => {
  const parents = await Task.find({ 'recurrence.active': true, 'recurrence.nextRunAt': { $lte: now } }).limit(limit);
  let created = 0;
  for (const parent of parents) {
    try {
      const rec = parent.recurrence.toObject ? parent.recurrence.toObject() : parent.recurrence;
      const { latest, next } = dueAndNext(rec, now);
      if (latest) {
        const task = await createOccurrence(parent, latest.ymd);
        if (task) created += 1;
        // Archived project: leave everything as it is and try again later
        if (!task && !(await Task.exists({ recurrenceParentId: parent._id, occurrenceDate: latest.ymd }))) continue;
      }
      await Task.updateOne(
        { _id: parent._id, 'recurrence.nextRunAt': parent.recurrence.nextRunAt },
        { $set: { 'recurrence.nextRunAt': next ? next.at : null, 'recurrence.active': Boolean(next) } }
      );
    } catch (err) {
      console.error('[recurring] one series failed:', err.message);
    }
  }
  return created;
};

let timer = null;
export const startRecurringTasksJob = (intervalMs = 15 * 60 * 1000) => {
  if (timer) return timer;
  const tick = () => runRecurringTasks().catch((e) => console.error('Recurring tasks job failed:', e.message));
  timer = setInterval(tick, intervalMs);
  timer.unref?.();
  tick();
  return timer;
};
export const stopRecurringTasksJob = () => {
  if (timer) clearInterval(timer);
  timer = null;
};
