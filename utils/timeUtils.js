// Time zone helpers (no dependencies, uses Intl)
export const resolveTimeZone = (tz) => {
  if (typeof tz !== 'string' || !tz || tz.length > 64) return 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return tz;
  } catch {
    return 'UTC';
  }
};

export const partsIn = (date, timeZone) => {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  const o = {};
  for (const p of f.formatToParts(date)) o[p.type] = p.value;
  return { y: +o.year, m: +o.month, d: +o.day, h: +o.hour, mi: +o.minute, s: +o.second };
};

// Offset (ms) of `timeZone` from UTC at the given instant
const offsetMs = (date, timeZone) => {
  const p = partsIn(date, timeZone);
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s) - Math.floor(date.getTime() / 1000) * 1000;
};

// [start, end] of the calendar day containing `now` in `timeZone`, as real instants
export const dayBounds = (now, timeZone) => {
  const p = partsIn(now, timeZone);
  const guess = (y, m, d, h, mi, s, ms) => {
    const utc = Date.UTC(y, m - 1, d, h, mi, s, ms);
    let t = utc - offsetMs(new Date(utc), timeZone);
    t = utc - offsetMs(new Date(t), timeZone); // second pass handles DST edges
    return new Date(t);
  };
  return {
    start: guess(p.y, p.m, p.d, 0, 0, 0, 0),
    end: guess(p.y, p.m, p.d, 23, 59, 59, 999),
  };
};

// JWT_EXPIRES_IN ("7d", "12h", "30m", "45s", or plain seconds) -> milliseconds
export const parseDurationMs = (value, fallbackMs = 7 * 24 * 3600 * 1000) => {
  if (value === undefined || value === null || value === '') return fallbackMs;
  const m = String(value).trim().match(/^(\d+)\s*(ms|s|m|h|d|w)?$/i);
  if (!m) return fallbackMs;
  const n = Number(m[1]);
  const unit = (m[2] || 's').toLowerCase();
  const mult = { ms: 1, s: 1000, m: 60000, h: 3600000, d: 86400000, w: 604800000 }[unit];
  return n * mult || fallbackMs;
};

// The real instant for a wall-clock time in a time zone (handles DST; a time that does not exist
// that day, for example 02:30 on a "spring forward" night, becomes the next valid moment).
export const zonedTimeToInstant = (y, m, d, h, mi, timeZone) => {
  const utc = Date.UTC(y, m - 1, d, h, mi, 0, 0);
  let t = utc - offsetMs(new Date(utc), timeZone);
  t = utc - offsetMs(new Date(t), timeZone);
  return new Date(t);
};

// [start, end) of the Monday-to-Sunday week containing `now` in `timeZone`, as real instants
export const weekBounds = (now, timeZone) => {
  const p = partsIn(now, timeZone);
  const weekday = new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay(); // 0 = Sunday
  const back = (weekday + 6) % 7;
  return {
    start: zonedTimeToInstant(p.y, p.m, p.d - back, 0, 0, timeZone),
    end: zonedTimeToInstant(p.y, p.m, p.d - back + 7, 0, 0, timeZone),
  };
};
