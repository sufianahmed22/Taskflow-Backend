// Allowed browser origins for CORS, Socket.IO and the CSRF origin guard.
// CLIENT_URL may contain several comma-separated origins (e.g. production + Netlify preview).
export const getAllowedOrigins = () => {
  const fromEnv = (process.env.CLIENT_URL || 'http://localhost:5173')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  // Local development origins are only trusted outside production
  const dev =
    process.env.NODE_ENV === 'production'
      ? []
      : ['http://localhost:5173', 'http://localhost:3000', 'http://127.0.0.1:5173'];

  return [...new Set([...fromEnv, ...dev])];
};
