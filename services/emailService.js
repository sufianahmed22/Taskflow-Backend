// Sends emails. Three modes, picked by EMAIL_TRANSPORT (or automatically):
//   smtp    - real sending through an SMTP server (EMAIL_HOST, EMAIL_PORT, EMAIL_USER, EMAIL_PASS)
//   console - nothing is sent. A short summary is printed (the text of the mail only outside production)
//   json    - nothing is sent. Mails are kept in memory in `outbox` (used by the tests)
//
// A request must never wait for an email: use queueEmail() (sends after the response, never throws).
// sendEmail() does the work and RETURNS a result instead of throwing, so tests can await it.
import nodemailer from 'nodemailer';

export const outbox = [];

let retryDelaysMs = [1000, 4000]; // wait before the 2nd and 3rd try
export const setRetryDelays = (delays) => {
  retryDelaysMs = Array.isArray(delays) ? delays : [1000, 4000];
};
export const clearOutbox = () => {
  outbox.length = 0;
};

let transporterOverride = null; // tests can inject a fake transporter
export const setTransporterForTests = (t) => {
  transporterOverride = t;
  cached = null;
};

export const getTransportKind = () => {
  const wanted = String(process.env.EMAIL_TRANSPORT || '').toLowerCase();
  if (['smtp', 'console', 'json'].includes(wanted)) return wanted;
  if (process.env.EMAIL_HOST) return 'smtp';
  if (process.env.VITEST || process.env.NODE_ENV === 'test') return 'json';
  return 'console';
};

// True only when mails really leave the server (used to tell people the truth in the app).
export const isEmailConfigured = () => getTransportKind() === 'smtp' && Boolean(process.env.EMAIL_HOST);

let cached = null;
const getTransporter = () => {
  if (transporterOverride) return transporterOverride;
  const kind = getTransportKind();
  if (cached && cached.kind === kind) return cached.transporter;
  let transporter;
  if (kind === 'smtp') {
    const port = Number(process.env.EMAIL_PORT) || 587;
    transporter = nodemailer.createTransport({
      host: process.env.EMAIL_HOST,
      port,
      secure: port === 465,
      auth: process.env.EMAIL_USER ? { user: process.env.EMAIL_USER, pass: process.env.EMAIL_PASS || '' } : undefined,
    });
  } else {
    transporter = nodemailer.createTransport({ jsonTransport: true });
  }
  cached = { kind, transporter };
  return transporter;
};

/* ------------------------------ links ------------------------------ */

export const getAppUrl = () => {
  const fromApp = String(process.env.APP_URL || '').trim();
  const fromClient = String(process.env.CLIENT_URL || '').split(',')[0].trim();
  return (fromApp || fromClient || 'http://localhost:5173').replace(/\/+$/, '');
};

// Always build links from our own address, never from user input.
export const buildAppUrl = (path = '/') => `${getAppUrl()}${String(path).startsWith('/') ? '' : '/'}${path}`;

/* ---------------------------- templates ---------------------------- */

export const escapeHtml = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const isHttpUrl = (url) => /^https?:\/\//i.test(String(url || ''));

// Builds the HTML and the plain-text version of a simple, friendly email.
export const renderEmail = ({ heading, paragraphs = [], button = null, footer = '' }) => {
  const safeParas = paragraphs.filter(Boolean);
  const hasButton = button && button.label && isHttpUrl(button.url);

  const text = [
    heading,
    '',
    ...safeParas,
    ...(hasButton ? ['', `${button.label}: ${button.url}`] : []),
    ...(footer ? ['', '--', footer] : []),
  ].join('\n');

  const html = `<!doctype html>
<html><body style="margin:0;padding:0;background:#f1f5f9;font-family:Arial,Helvetica,sans-serif;color:#0f172a;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f5f9;padding:24px 12px;"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:16px;overflow:hidden;">
<tr><td style="background:#4f46e5;color:#ffffff;padding:16px 24px;font-weight:bold;font-size:18px;">TaskFlow</td></tr>
<tr><td style="padding:24px;">
<h1 style="margin:0 0 12px 0;font-size:20px;line-height:1.3;">${escapeHtml(heading)}</h1>
${safeParas.map((p) => `<p style="margin:0 0 12px 0;font-size:15px;line-height:1.5;">${escapeHtml(p)}</p>`).join('\n')}
${hasButton ? `<p style="margin:20px 0;"><a href="${escapeHtml(button.url)}" style="background:#4f46e5;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:10px;font-weight:bold;display:inline-block;">${escapeHtml(button.label)}</a></p>
<p style="margin:0 0 12px 0;font-size:12px;color:#475569;">If the button does not work, copy this address into your browser:<br>${escapeHtml(button.url)}</p>` : ''}
${footer ? `<p style="margin:16px 0 0 0;font-size:12px;color:#475569;border-top:1px solid #e2e8f0;padding-top:12px;">${escapeHtml(footer)}</p>` : ''}
</td></tr></table></td></tr></table></body></html>`;

  return { html, text };
};

/* ----------------------------- sending ----------------------------- */

const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]{2,}$/;

// Strip line breaks so nobody can inject extra mail headers through a subject or a name.
const oneLine = (s) => String(s ?? '').replace(/[\r\n]+/g, ' ').trim();

const isTemporary = (err) => {
  const code = err?.responseCode;
  if (typeof code === 'number') return code >= 400 && code < 500;
  return ['ECONNECTION', 'ETIMEDOUT', 'ESOCKET', 'ECONNRESET', 'EDNS', 'EAI_AGAIN'].includes(err?.code);
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const deliver = async (message) => {
  const kind = getTransportKind();
  if (kind === 'json') {
    outbox.push({ ...message, at: new Date() });
    if (outbox.length > 2000) outbox.splice(0, outbox.length - 2000); // keep memory small in long test runs
    return;
  }
  if (kind === 'console') {
    // Never print the body in production: it may hold a private link.
    if (process.env.NODE_ENV === 'production') {
      console.log(`[email:console] to=${message.to} subject="${message.subject}"`);
    } else {
      console.log(`[email:console] to=${message.to}\n  subject: ${message.subject}\n${message.text}\n`);
    }
    return;
  }
  await getTransporter().sendMail(message);
};

// Sends one email. Never throws. Returns { ok, attempts, error? }.
export const sendEmail = async ({ to, subject, text, html, headers }) => {
  const address = String(to || '').trim();
  if (!EMAIL_RE.test(address)) return { ok: false, attempts: 0, error: 'invalid recipient' };

  const message = {
    from: oneLine(process.env.EMAIL_FROM) || 'TaskFlow <no-reply@localhost>',
    to: address,
    subject: oneLine(subject) || 'TaskFlow',
    text: text || '',
    html: html || undefined,
    headers,
  };

  const maxAttempts = 3;
  let lastError = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      await deliver(message);
      return { ok: true, attempts: attempt };
    } catch (err) {
      lastError = err;
      if (!isTemporary(err) || attempt === maxAttempts) break;
      await sleep(retryDelaysMs[attempt - 1] ?? 1000);
    }
  }
  console.error(`[email] could not send "${oneLine(subject)}": ${lastError?.message || 'unknown error'}`);
  return { ok: false, attempts: maxAttempts, error: lastError?.message || 'unknown error' };
};

// Fire-and-forget: sends AFTER the current request has been answered. Never throws.
export const queueEmail = (message) => {
  setImmediate(() => {
    sendEmail(message).catch(() => {});
  });
};

// Convenience: build from a template and queue.
export const queueTemplatedEmail = ({ to, subject, heading, paragraphs, button, footer, headers }) => {
  const { html, text } = renderEmail({ heading: heading || subject, paragraphs, button, footer });
  queueEmail({ to, subject, text, html, headers });
};
