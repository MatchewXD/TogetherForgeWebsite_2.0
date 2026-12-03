/**
 * Contact page messages: validation and email text for submit-contact-message.
 * Pure functions (no Deno APIs) so the site's Vitest suite can test them.
 */

// deno-lint-ignore-file
// @ts-nocheck

export const CONTACT_LIMITS = {
  name: 80,
  email: 254,
  message: 2000,
};

export const DEFAULT_CONTACT_EMAIL = 'contact@togetherforge.net';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function clean(value, max) {
  return String(value ?? '')
    .split(String.fromCharCode(0))
    .join('')
    .trim()
    .slice(0, max);
}

/** Single-line value for headers / subjects: no CR/LF. */
export function oneLine(value, max = 200) {
  return clean(String(value ?? '').replace(/[\r\n]+/g, ' '), max);
}

export function isValidEmail(value) {
  const v = String(value || '').trim();
  return v.length >= 3 && v.length <= CONTACT_LIMITS.email && EMAIL_RE.test(v);
}

/**
 * @param {any} body request JSON
 * @returns {{ honeypot: true } | { error: string } | { message: { name: string, email: string, message: string } }}
 */
export function validateContactMessage(body) {
  const b = body && typeof body === 'object' ? body : {};
  const honeypot = clean(b.website || b.company || b.honeypot, 200);
  if (honeypot) return { honeypot: true };

  const name = oneLine(b.name, CONTACT_LIMITS.name);
  const email = oneLine(b.email, CONTACT_LIMITS.email);
  const message = clean(b.message, CONTACT_LIMITS.message);

  if (!name) return { error: 'Please enter your name.' };
  if (!isValidEmail(email)) {
    return { error: 'Please enter an email address we can reply to.' };
  }
  if (!message) return { error: 'Please enter a message.' };

  return { message: { name, email, message } };
}

export function buildContactEmail(msg, { timestampIso, userId } = {}) {
  const when = timestampIso || new Date().toISOString();
  const subject = `[TF Contact] ${oneLine(msg.name, 60)}: ${oneLine(msg.message, 60)}`;
  const text = [
    'Together Forge: new Contact page message',
    '',
    `Timestamp (UTC): ${when}`,
    `Name: ${msg.name}`,
    `Email: ${msg.email}`,
    `Account id: ${userId || '(not signed in)'}`,
    '',
    'Message:',
    msg.message,
    '',
    '-',
    'Reply to this email to answer the sender directly.',
    'Also listed in the Moderator dashboard, Contact tab.',
  ].join('\n');
  return { subject, text };
}
