// The email that goes to someone who has no account yet when they are invited by email.
import { buildAppUrl, queueTemplatedEmail } from './emailService.js';

const sentBy = new Map(); // inviter id -> times (ms) of recent invitation emails
const PER_HOUR = 20;

const allowed = (inviterId) => {
  const now = Date.now();
  const recent = (sentBy.get(String(inviterId)) || []).filter((t) => now - t < 60 * 60 * 1000);
  if (recent.length >= PER_HOUR) {
    sentBy.set(String(inviterId), recent);
    return false;
  }
  recent.push(now);
  sentBy.set(String(inviterId), recent);
  return true;
};
export const resetInvitationEmailLimit = () => sentBy.clear();

// Returns true when an email was queued (false = limit reached)
export const sendInvitationEmail = ({ invitation, inviter, workspace }) => {
  if (!invitation?.email || !allowed(inviter._id)) return false;
  queueTemplatedEmail({
    to: invitation.email,
    subject: `${inviter.name} invited you to "${workspace.name}" on TaskFlow`,
    heading: `You are invited to join "${workspace.name}"`,
    paragraphs: [
      `${inviter.name} invited you to work together in TaskFlow as ${invitation.role === 'admin' ? 'an Admin' : invitation.role === 'owner' ? 'an Owner' : 'a Team Member'}.`,
      'Press the button, sign in (or create an account with this same email address), then press "Accept & Join Workspace". The invitation works for 30 days.',
    ],
    button: { label: 'See the invitation', url: buildAppUrl(`/join?token=${encodeURIComponent(invitation.token)}`) },
    footer: 'If you do not know this person, you can ignore this email.',
  });
  return true;
};
