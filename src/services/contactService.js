/**
 * Contact page messages (Forge #422).
 * Sending goes through the submit-contact-message Edge Function, which stores
 * the message and emails contact@togetherforge.net. Staff read and mark
 * messages handled in the Moderator dashboard (contact_messages table + the
 * set_contact_message_handled RPC, both staff-only).
 */
import { getCaptchaToken } from '../lib/turnstile';
import { supabase } from '../lib/supabase';

export const CONTACT_NAME_MAX = 80;
export const CONTACT_EMAIL_MAX = 254;
export const CONTACT_MESSAGE_MAX = 2000;

export const CONTACT_MESSAGE_COLUMNS =
  'id, name, email, message, user_id, emailed, created_at, handled_at, handled_by';

const SEND_FAILED =
  'Your message could not be sent right now. Please try again in a few minutes, or reach us on Discord.';

function functionsUrl(name) {
  const base = String(import.meta.env.VITE_SUPABASE_URL || '').trim();
  if (!base) return '';
  return `${base.replace(/\/$/, '')}/functions/v1/${name}`;
}

async function requestHeaders() {
  const headers = { 'Content-Type': 'application/json' };
  const anon = import.meta.env.VITE_SUPABASE_ANON_KEY;
  if (anon) headers.apikey = anon;
  const { data } = await supabase.auth.getSession();
  const token = data?.session?.access_token;
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

/**
 * @param {{ name: string, email: string, message: string, honeypot?: string }} form
 * @returns {Promise<{ ok: true } | { ok: false, error: string }>}
 */
export async function submitContactMessage(form) {
  const payload = {
    name: String(form?.name || '').trim().slice(0, CONTACT_NAME_MAX),
    email: String(form?.email || '').trim().slice(0, CONTACT_EMAIL_MAX),
    message: String(form?.message || '').trim().slice(0, CONTACT_MESSAGE_MAX),
    website: String(form?.honeypot || '').trim(),
  };

  if (payload.website) return { ok: true };
  if (!payload.name) return { ok: false, error: 'Please enter your name.' };
  if (!payload.email) {
    return { ok: false, error: 'Please enter an email address we can reply to.' };
  }
  if (!payload.message) return { ok: false, error: 'Please enter a message.' };

  const url = functionsUrl('submit-contact-message');
  if (!url) return { ok: false, error: SEND_FAILED };

  try {
    payload.captchaToken = await getCaptchaToken();
  } catch (e) {
    return { ok: false, error: e?.message || 'Verification failed. Please try again.' };
  }

  let res;
  let data = {};
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: await requestHeaders(),
      body: JSON.stringify(payload),
    });
    data = await res.json().catch(() => ({}));
  } catch (e) {
    console.warn('[contactService] send', e?.message || e);
    return { ok: false, error: SEND_FAILED };
  }

  if (res.ok && data?.ok !== false) return { ok: true };
  if (res.status === 401) {
    return { ok: false, error: 'Your session has ended. Sign in again to send a message.' };
  }
  if ((res.status === 400 || res.status === 429) && data?.error) {
    return { ok: false, error: data.error };
  }
  return { ok: false, error: SEND_FAILED };
}

function mapMessage(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name || '',
    email: row.email || '',
    message: row.message || '',
    userId: row.user_id || null,
    emailed: Boolean(row.emailed),
    createdAt: row.created_at || null,
    handledAt: row.handled_at || null,
    handledBy: row.handled_by || null,
  };
}

function timeOf(iso) {
  const t = Date.parse(iso || '');
  return Number.isFinite(t) ? t : 0;
}

/** Unhandled first, then newest first within each group. */
export function sortContactMessages(list) {
  return [...(list || [])].sort((a, b) => {
    const ah = a.handledAt ? 1 : 0;
    const bh = b.handledAt ? 1 : 0;
    if (ah !== bh) return ah - bh;
    return timeOf(b.createdAt) - timeOf(a.createdAt);
  });
}

function isMissingTable(err) {
  return /42P01|PGRST205|contact_messages|does not exist|schema cache/i.test(
    `${err?.code || ''} ${err?.message || ''}`
  );
}

/**
 * Staff: contact messages, unhandled first, newest first.
 * @param {{ limit?: number }} [opts]
 */
export async function listContactMessages(opts = {}) {
  const limit = Math.min(500, Math.max(1, Number(opts.limit) || 200));
  const { data, error } = await supabase
    .from('contact_messages')
    .select(CONTACT_MESSAGE_COLUMNS)
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) {
    if (isMissingTable(error)) {
      const err = new Error(
        'Contact messages are not set up yet. Run supabase/sql/supabase_contact_messages.sql.'
      );
      err.code = 'MISSING_TABLE';
      throw err;
    }
    throw new Error(error.message || 'Could not load contact messages.');
  }
  return sortContactMessages((data || []).map(mapMessage));
}

/** Staff: mark a message handled (or open again with handled = false). */
export async function setContactMessageHandled(id, handled = true) {
  if (!id) throw new Error('Message not found.');
  const { data, error } = await supabase.rpc('set_contact_message_handled', {
    p_id: id,
    p_handled: Boolean(handled),
  });
  if (error) throw new Error(error.message || 'Could not update the message.');
  const row = Array.isArray(data) ? data[0] : data;
  return mapMessage(row);
}
