// Signed "stop these emails" links. Anyone holding the link can switch off ONE group of emails for ONE person.
// They cannot do anything else, so they never expire.
import crypto from 'crypto';
import { getJwtSecret } from '../utils/jwtSecret.js';
import { PREF_CATEGORIES } from '../utils/notificationPrefs.js';
import { buildAppUrl } from './emailService.js';

const sign = (userId, category) =>
  crypto.createHmac('sha256', `${getJwtSecret()}|unsubscribe`).update(`${userId}|${category}`).digest('hex');

export const verifyUnsubscribe = (userId, category, sig) => {
  if (![...PREF_CATEGORIES, 'weekly'].includes(category) || !/^[a-f0-9]{24}$/i.test(String(userId)) || !/^[a-f0-9]{64}$/.test(String(sig))) return false;
  const a = Buffer.from(sign(userId, category));
  const b = Buffer.from(String(sig));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

const query = (userId, category) => `u=${userId}&c=${category}&sig=${sign(userId, category)}`;

// Page in the web app that shows a button (a link click alone never changes anything)
export const unsubscribePageUrl = (userId, category) => buildAppUrl(`/unsubscribe?${query(userId, category)}`);

// Address for the "one-click" button inside mail programs (needs API_URL)
export const unsubscribeApiUrl = (userId, category) => {
  const base = String(process.env.API_URL || '').trim().replace(/\/+$/, '');
  return base ? `${base}/api/email/unsubscribe?${query(userId, category)}` : '';
};

export const unsubscribeHeaders = (userId, category) => {
  const api = unsubscribeApiUrl(userId, category);
  if (!api || !/^https:\/\//i.test(api)) return undefined; // mail programs only trust secure addresses
  return { 'List-Unsubscribe': `<${api}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' };
};
