// A tiny switchboard: the Notification model calls `fireNotificationCreated` for every new notification,
// and the email service registers itself here. This keeps the model free of imports from services.
let handler = null;
export const setNotificationCreatedHandler = (fn) => {
  handler = typeof fn === 'function' ? fn : null;
};
export const fireNotificationCreated = (doc) => {
  if (!handler) return;
  // After the current request is finished; errors can never reach the person who triggered it.
  setImmediate(() => {
    Promise.resolve()
      .then(() => handler(doc))
      .catch((err) => console.error('[email] notification hook failed:', err.message));
  });
};
