import { sendSuccess } from '../utils/apiResponse.js';

// Public liveness probe. It deliberately exposes NOTHING about the environment or database
// (host, name, uptime...) - that information only helps attackers.
export const getHealth = (req, res) => {
  return sendSuccess(res, 200, 'TaskFlow API is running smoothly', { status: 'ok' });
};
