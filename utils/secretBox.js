// Encrypts small secrets before they go into the database (AES-256-GCM).
// The key comes from TWO_FACTOR_ENCRYPTION_KEY (at least 32 characters). Losing the key means people must set up
// two-step sign-in again, so keep a copy in your password manager.
import crypto from 'crypto';
import { AppError } from './appError.js';

export const hasEncryptionKey = () => String(process.env.TWO_FACTOR_ENCRYPTION_KEY || '').length >= 32;

const key = () => {
  const raw = String(process.env.TWO_FACTOR_ENCRYPTION_KEY || '');
  if (raw.length < 32) throw new AppError('Two-step sign-in is not turned on for this site yet. Ask the person who runs the site.', 503);
  return crypto.createHash('sha256').update(raw).digest();
};

export const encryptSecret = (plain) => {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const enc = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), enc]).toString('base64');
};

export const decryptSecret = (box) => {
  const buf = Buffer.from(String(box), 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key(), buf.subarray(0, 12));
  decipher.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]).toString('utf8');
};
