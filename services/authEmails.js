// The emails for sign-in and account safety. Links are always built from our own address.
import { buildAppUrl, queueTemplatedEmail } from './emailService.js';

const firstName = (user) => String(user?.name || '').trim().split(/\s+/)[0] || 'there';

export const sendPasswordResetEmail = (user, rawToken) =>
  queueTemplatedEmail({
    to: user.email,
    subject: 'Reset your TaskFlow password',
    heading: `Hi ${firstName(user)}, let's reset your password`,
    paragraphs: [
      'Someone asked to reset the password for your TaskFlow account. If it was you, press the button below and choose a new password.',
      'This link works for 60 minutes and only once.',
      'If it was not you, you can ignore this email. Your password stays the same.',
    ],
    button: { label: 'Choose a new password', url: buildAppUrl(`/reset-password?token=${encodeURIComponent(rawToken)}`) },
    footer: 'You got this email because a password reset was asked for this address.',
  });

export const sendGoogleOnlyEmail = (user) =>
  queueTemplatedEmail({
    to: user.email,
    subject: 'About your TaskFlow sign-in',
    heading: `Hi ${firstName(user)}, you sign in with Google`,
    paragraphs: [
      'Someone asked to reset a password for this address. But your TaskFlow account signs in with Google, so it has no password to reset.',
      'To get in, press "Continue with Google" on the sign-in page.',
      'If it was not you, you can ignore this email.',
    ],
    button: { label: 'Go to sign in', url: buildAppUrl('/login') },
  });

export const sendPasswordChangedEmail = (user) =>
  queueTemplatedEmail({
    to: user.email,
    subject: 'Your TaskFlow password was changed',
    heading: 'Your password was changed',
    paragraphs: [
      'The password for your TaskFlow account was just changed, and you were signed out on other devices.',
      'If this was you, there is nothing to do. If it was not you, reset your password right away.',
    ],
    button: { label: 'Reset my password', url: buildAppUrl('/forgot-password') },
  });

export const sendVerifyEmail = (user, rawToken) =>
  queueTemplatedEmail({
    to: user.email,
    subject: 'Please confirm your email for TaskFlow',
    heading: `Welcome, ${firstName(user)}! Please confirm your email`,
    paragraphs: [
      'Press the button to show this email address is really yours. This lets you invite people and helps us keep your account safe.',
      'This link works for 24 hours.',
    ],
    button: { label: 'Confirm my email', url: buildAppUrl(`/verify-email?token=${encodeURIComponent(rawToken)}`) },
    footer: 'If you did not create a TaskFlow account, you can ignore this email.',
  });

export const sendTwoFactorChangedEmail = (user, on) =>
  queueTemplatedEmail({
    to: user.email,
    subject: on ? 'Two-step sign-in is now on' : 'Two-step sign-in was turned off',
    heading: on ? 'Two-step sign-in is on' : 'Two-step sign-in was turned off',
    paragraphs: [
      on
        ? 'Your TaskFlow account now asks for a code from your authenticator app when you log in. Keep your recovery codes in a safe place.'
        : 'Your TaskFlow account no longer asks for a code when you log in.',
      'If this was not you, change your password right away and sign out other devices in Settings.',
    ],
    button: { label: 'Open settings', url: buildAppUrl('/settings') },
  });
