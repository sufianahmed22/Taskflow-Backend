// Dates for repeating tasks. Everything works on CALENDAR DATES in the owner's time zone ("2026-03-08"),
// and only the very last step turns "that date at 08:00 in that time zone" into a real moment.
// That is why daylight-saving changes and month ends behave: "every month on the 31st" means the last day
// of short months, and a time that does not exist on a clock-change night moves to the next valid moment.
import { partsIn, zonedTimeToInstant } from './timeUtils.js';

export const FREQUENCIES = ['daily', 'weekly', 'monthly', 'yearly'];
export const DEFAULT_TIME = '08:00';
const MAX_SCAN_DAYS = 3700;

const pad = (n) => String(n).padStart(2, '0');
export const toYmd = ({ y, m, d }) => `${y}-${pad(m)}-${pad(d)}`;

export const parseYmd = (s) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const check = new Date(Date.UTC(y, mo - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null;
  return { y, m: mo, d };
};

export const dayNum = ({ y, m, d }) => Math.floor(Date.UTC(y, m - 1, d) / 86400000);
export const fromDayNum = (n) => {
  const dt = new Date(n * 86400000);
  return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() };
};
export const daysInMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
export const weekdayOf = ({ y, m, d }) => new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = Sunday
const mondayNum = (date) => dayNum(date) - ((weekdayOf(date) + 6) % 7);

export const localYmd = (instant, timeZone) => {
  const p = partsIn(instant, timeZone);
  return { y: p.y, m: p.m, d: p.d };
};

// Does the series have an occurrence on this calendar date?
export const occursOn = (rec, date) => {
  const start = parseYmd(rec.startDate);
  if (!start) return false;
  const n = dayNum(date);
  const s = dayNum(start);
  if (n < s) return false;
  const interval = Math.max(1, rec.interval || 1);
  if (rec.endDate) {
    const end = parseYmd(rec.endDate);
    if (end && n > dayNum(end)) return false;
  }
  switch (rec.frequency) {
    case 'daily':
      return (n - s) % interval === 0;
    case 'weekly': {
      const days = rec.weekdays?.length ? rec.weekdays : [weekdayOf(start)];
      if (!days.includes(weekdayOf(date))) return false;
      return ((mondayNum(date) - mondayNum(start)) / 7) % interval === 0;
    }
    case 'monthly': {
      const months = (date.y - start.y) * 12 + (date.m - start.m);
      if (months < 0 || months % interval !== 0) return false;
      return date.d === Math.min(rec.dayOfMonth || start.d, daysInMonth(date.y, date.m));
    }
    case 'yearly': {
      const years = date.y - start.y;
      if (years < 0 || years % interval !== 0 || date.m !== start.m) return false;
      return date.d === Math.min(start.d, daysInMonth(date.y, date.m));
    }
    default:
      return false;
  }
};

const instantOf = (rec, date) => {
  const [hh, mm] = String(rec.time || DEFAULT_TIME).split(':').map(Number);
  return zonedTimeToInstant(date.y, date.m, date.d, hh, mm, rec.timeZone || 'UTC');
};
export const occurrenceInstant = instantOf;

// The next `count` dates (as "YYYY-MM-DD") AFTER `afterDate` (a {y,m,d})
export const nextDates = (rec, afterDate, count = 5) => {
  const out = [];
  let n = dayNum(afterDate) + 1;
  for (let i = 0; i < MAX_SCAN_DAYS && out.length < count; i += 1, n += 1) {
    const date = fromDayNum(n);
    if (occursOn(rec, date)) out.push(toYmd(date));
  }
  return out;
};

// First occurrence whose moment is later than `now`
export const nextOccurrence = (rec, now, afterYmd = null) => {
  let n = dayNum(localYmd(now, rec.timeZone || 'UTC'));
  if (afterYmd) n = Math.max(n, dayNum(parseYmd(afterYmd)) + 1);
  for (let i = 0; i < MAX_SCAN_DAYS; i += 1, n += 1) {
    const date = fromDayNum(n);
    if (!occursOn(rec, date)) continue;
    const at = instantOf(rec, date);
    if (at.getTime() > now.getTime()) return { ymd: toYmd(date), at };
  }
  return null;
};

// What the generator should do for a series whose next occurrence was due at rec.nextRunAt.
//  latest: the most recent occurrence that is due now (at most ONE is created, even after a long break)
//  next:   the occurrence to wait for afterwards (null = the series is over)
export const dueAndNext = (rec, now) => {
  const tz = rec.timeZone || 'UTC';
  const from = rec.nextRunAt ? dayNum(localYmd(new Date(rec.nextRunAt), tz)) : dayNum(localYmd(now, tz));
  const today = dayNum(localYmd(now, tz));
  let latest = null;
  for (let n = from; n <= today && n - from < MAX_SCAN_DAYS; n += 1) {
    const date = fromDayNum(n);
    if (!occursOn(rec, date)) continue;
    const at = instantOf(rec, date);
    if (at.getTime() <= now.getTime()) latest = { ymd: toYmd(date), at };
  }
  return { latest, next: nextOccurrence(rec, now) };
};
