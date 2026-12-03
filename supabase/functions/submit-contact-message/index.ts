/**
 * Contact page messages (Forge #422).
 * Stores each message in public.contact_messages (service role) and emails
 * the contact inbox through Resend, with Reply-To set to the sender.
 *
 * POST JSON: name, email, message, captchaToken?, website? (honeypot)
 * Requires a signed-in member (the Contact page only shows the form to them).
 *
 * Secrets:
 *   RESEND_API_KEY (same as submit-concern-report)
 *   CONTACT_EMAIL        default contact@togetherforge.net
 *   CONTACT_FROM_EMAIL   optional; falls back to REPORTS_FROM_EMAIL, then the
 *                        Resend onboarding sender
 *   TURNSTILE_SECRET_KEY optional (shared with the other forms)
 * Table: supabase/sql/supabase_contact_messages.sql
 *
 * Succeeds when the message is stored or emailed (staff see stored messages
 * in the Moderator dashboard). Fails when neither worked.
 *
 * Deploy: supabase functions deploy submit-contact-message --no-verify-jwt
 */

// deno-lint-ignore-file
// @ts-nocheck
import { verifyTurnstile, CAPTCHA_FAILED_ERROR } from '../_shared/turnstile.ts';
import { enforceRateLimitDurable, RATE_LIMITS } from '../_shared/rateLimit.ts';
import { withCors } from '../_shared/origins.ts';
import {
  adminClient,
  serviceKey,
  supabaseUrl,
  userFromRequest,
} from '../_shared/edgeAuth.ts';
import {
  validateContactMessage,
  buildContactEmail,
  isValidEmail,
  oneLine,
  DEFAULT_CONTACT_EMAIL,
} from '../_shared/contactMessage.ts';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const GENERIC_ERROR =
  'Your message could not be sent right now. Please try again in a few minutes.';

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' },
  });
}

// One admin client per function instance, not per request
let admin = null;
function db() {
  if (!supabaseUrl || !serviceKey) return null;
  if (!admin) admin = adminClient();
  return admin;
}

async function storeMessage(msg, userId, emailed) {
  const client = db();
  if (!client) return { saved: false };
  try {
    const { error } = await client.from('contact_messages').insert({
      name: msg.name,
      email: msg.email,
      message: msg.message,
      user_id: userId,
      emailed,
    });
    if (error) {
      console.error('[submit-contact-message] store', error.message);
      return { saved: false };
    }
    return { saved: true };
  } catch (e) {
    console.error('[submit-contact-message] store', e?.message || e);
    return { saved: false };
  }
}

async function emailMessage(msg, userId) {
  const to = oneLine(Deno.env.get('CONTACT_EMAIL') || DEFAULT_CONTACT_EMAIL, 254);
  const resendKey = String(Deno.env.get('RESEND_API_KEY') || '').trim();
  const from = oneLine(
    Deno.env.get('CONTACT_FROM_EMAIL') ||
      Deno.env.get('REPORTS_FROM_EMAIL') ||
      'Together Forge Contact <onboarding@resend.dev>',
    200
  );
  if (!resendKey || !isValidEmail(to)) {
    console.error('[submit-contact-message] RESEND_API_KEY or CONTACT_EMAIL missing');
    return false;
  }
  const { subject, text } = buildContactEmail(msg, {
    timestampIso: new Date().toISOString(),
    userId,
  });
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: [to],
        reply_to: msg.email,
        subject,
        text,
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      console.error('[submit-contact-message] resend', res.status, body.slice(0, 400));
      return false;
    }
    return true;
  } catch (e) {
    console.error('[submit-contact-message] resend', e?.message || e);
    return false;
  }
}

Deno.serve(withCors(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: cors });
  }
  if (req.method !== 'POST') {
    return json({ error: 'Method not allowed' }, 405);
  }

  try {
    const user = await userFromRequest(req).catch(() => null);
    if (!user?.id) {
      return json({ error: 'Sign in to send a message.', code: 'AUTH_REQUIRED' }, 401);
    }

    const limited = await enforceRateLimitDurable(req, {
      ...RATE_LIMITS.contactMessage,
      userId: user.id,
      cors,
    });
    if (limited) return limited;

    const body = await req.json().catch(() => ({}));
    const v = validateContactMessage(body);
    if (v.honeypot) return json({ ok: true });
    if (v.error) return json({ error: v.error }, 400);

    const captcha = await verifyTurnstile(req, body?.captchaToken);
    if (!captcha.ok) {
      return json({ error: CAPTCHA_FAILED_ERROR, code: 'CAPTCHA_FAILED' }, 400);
    }

    const emailed = await emailMessage(v.message, user.id);
    const { saved } = await storeMessage(v.message, user.id, emailed);

    if (saved || emailed) {
      return json({ ok: true, emailed, stored: saved });
    }
    return json({ error: GENERIC_ERROR }, 503);
  } catch (e) {
    console.error('[submit-contact-message]', e?.message || e);
    return json({ error: GENERIC_ERROR }, 500);
  }
}));
