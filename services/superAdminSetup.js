// Creates the one and only SuperAdmin. Used by `npm run create-superadmin`.
// It never prints or stores the password anywhere except as a bcrypt hash in the database.
import { User } from '../models/User.js';

export class SetupError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}

const EMAIL_RE = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

// Returns a list of plain-language problems (empty list = the password is fine).
export const checkSuperAdminPassword = (password, email = '') => {
  const problems = [];
  const pw = String(password || '');
  if (pw.length < 12) problems.push('Use at least 12 characters.');
  if (!/[a-z]/.test(pw)) problems.push('Add a lowercase letter.');
  if (!/[A-Z]/.test(pw)) problems.push('Add a capital letter.');
  if (!/[0-9]/.test(pw)) problems.push('Add a number.');
  const local = String(email).split('@')[0].toLowerCase();
  if (local.length >= 4 && pw.toLowerCase().includes(local)) problems.push('Do not use your email name inside the password.');
  return problems;
};

export const createSuperAdmin = async ({ email, password, name = 'Super Admin', nodeEnv = process.env.NODE_ENV, confirm = false }) => {
  if (nodeEnv === 'production' && !confirm) {
    throw new SetupError('This is a production system. Run again with --confirm if you really want to create the SuperAdmin here.', 'NEEDS_CONFIRM');
  }

  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!EMAIL_RE.test(cleanEmail)) throw new SetupError('Please give a valid email address.', 'BAD_EMAIL');

  const problems = checkSuperAdminPassword(password, cleanEmail);
  if (problems.length) throw new SetupError(`The password is too weak. ${problems.join(' ')}`, 'WEAK_PASSWORD');

  const cleanName = String(name || '').trim();
  if (cleanName.length < 2 || cleanName.length > 50) throw new SetupError('The name must be 2 to 50 characters.', 'BAD_NAME');

  if (await User.findOne({ isSuperAdmin: true })) {
    throw new SetupError('A SuperAdmin already exists. Only one is allowed.', 'ALREADY_EXISTS');
  }
  if (await User.findOne({ email: cleanEmail })) {
    throw new SetupError('An account with this email already exists. Use a different email for the SuperAdmin.', 'EMAIL_TAKEN');
  }

  const user = await User.create({
    name: cleanName,
    email: cleanEmail,
    password,
    isSuperAdmin: true,
    emailVerified: true,
    accountType: 'owner',
  });
  return { id: String(user._id), email: user.email };
};
