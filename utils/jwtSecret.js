// Single source of truth for the JWT signing secret.
// There is intentionally NO hard-coded fallback: a guessable default secret lets anyone forge tokens.
const MIN_LENGTH = 32;

export const getJwtSecret = () => {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error('JWT_SECRET is not set. Define a random secret of at least 32 characters in server/.env');
  }
  return secret;
};

// Called once at startup (server.js).
export const assertJwtSecret = () => {
  const secret = process.env.JWT_SECRET;
  const isProduction = process.env.NODE_ENV === 'production';

  if (!secret) {
    if (isProduction) {
      throw new Error('FATAL: JWT_SECRET is missing. Refusing to start in production.');
    }
    console.error('⚠️  JWT_SECRET is not set. Authentication will fail until you define it in server/.env');
    return;
  }
  if (secret.length < MIN_LENGTH) {
    const msg = `JWT_SECRET is only ${secret.length} characters; use at least ${MIN_LENGTH} random characters.`;
    if (isProduction) throw new Error(`FATAL: ${msg}`);
    console.warn(`⚠️  ${msg}`);
  }
};
