/**
 * Contact messages (Forge #422): client service + Edge validation helpers.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  rpc: vi.fn(),
  getSession: vi.fn(),
  getCaptchaToken: vi.fn(),
  select: vi.fn(),
}));

vi.mock('../lib/supabase', () => ({
  supabase: {
    from: mocks.from,
    rpc: mocks.rpc,
    auth: { getSession: mocks.getSession },
  },
}));

vi.mock('../lib/turnstile', () => ({
  getCaptchaToken: mocks.getCaptchaToken,
}));

import {
  submitContactMessage,
  listContactMessages,
  setContactMessageHandled,
  sortContactMessages,
  CONTACT_MESSAGE_COLUMNS,
} from '../services/contactService';
import {
  validateContactMessage,
  buildContactEmail,
  CONTACT_LIMITS,
} from '../../supabase/functions/_shared/contactMessage.ts';

const form = { name: 'Ada', email: 'ada@example.com', message: 'Hello there' };

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

describe('submitContactMessage', () => {
  let fetchMock;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    mocks.getSession.mockResolvedValue({
      data: { session: { access_token: 'user-jwt' } },
    });
    mocks.getCaptchaToken.mockResolvedValue('captcha-1');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('posts to the Edge Function with the user token and captcha', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ ok: true }));
    const result = await submitContactMessage(form);
    expect(result).toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/functions\/v1\/submit-contact-message$/);
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBe('Bearer user-jwt');
    const body = JSON.parse(init.body);
    expect(body).toMatchObject({
      name: 'Ada',
      email: 'ada@example.com',
      message: 'Hello there',
      captchaToken: 'captcha-1',
      website: '',
    });
  });

  it('never writes to localStorage', async () => {
    const spy = vi.spyOn(Storage.prototype, 'setItem');
    fetchMock.mockResolvedValue(jsonResponse({ ok: true }));
    await submitContactMessage(form);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it('caps field lengths before sending', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ ok: true }));
    await submitContactMessage({ ...form, message: 'x'.repeat(5000), name: 'n'.repeat(200) });
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.message).toHaveLength(2000);
    expect(body.name).toHaveLength(80);
  });

  it('validates locally without calling the function', async () => {
    expect(await submitContactMessage({ ...form, message: '   ' })).toEqual({
      ok: false,
      error: 'Please enter a message.',
    });
    expect((await submitContactMessage({ ...form, name: '' })).ok).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('quietly succeeds for the honeypot without sending', async () => {
    expect(await submitContactMessage({ ...form, honeypot: 'spam.example' })).toEqual({
      ok: true,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('passes through validation and rate limit messages', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ error: 'Too many messages.' }, 429));
    expect(await submitContactMessage(form)).toEqual({
      ok: false,
      error: 'Too many messages.',
    });
  });

  it('asks the user to sign in again on 401', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ error: 'x' }, 401));
    const result = await submitContactMessage(form);
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/sign in again/i);
  });

  it('fails with a calm message when the server or network fails', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ error: 'internal detail' }, 503));
    const a = await submitContactMessage(form);
    expect(a.ok).toBe(false);
    expect(a.error).toMatch(/could not be sent/i);
    expect(a.error).not.toMatch(/internal detail/);

    fetchMock.mockRejectedValue(new Error('offline'));
    const b = await submitContactMessage(form);
    expect(b.ok).toBe(false);
    expect(b.error).toMatch(/could not be sent/i);
  });

  it('returns the captcha error without sending', async () => {
    mocks.getCaptchaToken.mockRejectedValue(new Error('Verification timed out.'));
    expect(await submitContactMessage(form)).toEqual({
      ok: false,
      error: 'Verification timed out.',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('staff contact messages', () => {
  afterEach(() => vi.clearAllMocks());

  function chain(result) {
    const q = {
      select: (cols) => {
        mocks.select(cols);
        return q;
      },
      order: () => q,
      limit: () => q,
      then: (resolve, reject) => Promise.resolve(result).then(resolve, reject),
    };
    return q;
  }

  it('lists with explicit columns, unhandled first then newest', async () => {
    mocks.from.mockImplementation(() =>
      chain({
        data: [
          { id: 'a', name: 'A', email: 'a@x.io', message: 'm', created_at: '2026-12-03T10:00:00Z', handled_at: '2026-12-03T11:00:00Z' },
          { id: 'b', name: 'B', email: 'b@x.io', message: 'm', created_at: '2026-12-01T10:00:00Z', handled_at: null },
          { id: 'c', name: 'C', email: 'c@x.io', message: 'm', created_at: '2026-12-02T10:00:00Z', handled_at: null },
        ],
        error: null,
      })
    );
    const rows = await listContactMessages();
    expect(mocks.from).toHaveBeenCalledWith('contact_messages');
    expect(mocks.select).toHaveBeenCalledWith(CONTACT_MESSAGE_COLUMNS);
    expect(rows.map((r) => r.id)).toEqual(['c', 'b', 'a']);
  });

  it('reports a missing table with a setup hint', async () => {
    mocks.from.mockImplementation(() =>
      chain({ data: null, error: { code: '42P01', message: 'relation "contact_messages" does not exist' } })
    );
    await expect(listContactMessages()).rejects.toMatchObject({ code: 'MISSING_TABLE' });
  });

  it('marks handled through the staff RPC', async () => {
    mocks.rpc.mockResolvedValue({
      data: { id: 'b', name: 'B', email: 'b@x.io', message: 'm', handled_at: '2026-12-03T12:00:00Z' },
      error: null,
    });
    const row = await setContactMessageHandled('b', true);
    expect(mocks.rpc).toHaveBeenCalledWith('set_contact_message_handled', {
      p_id: 'b',
      p_handled: true,
    });
    expect(row.handledAt).toBe('2026-12-03T12:00:00Z');
  });

  it('surfaces RPC errors', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: 'Only staff can update contact messages.' } });
    await expect(setContactMessageHandled('b')).rejects.toThrow(/only staff/i);
  });

  it('sortContactMessages does not mutate its input', () => {
    const list = [
      { id: '1', createdAt: '2026-01-01', handledAt: null },
      { id: '2', createdAt: '2026-01-02', handledAt: null },
    ];
    expect(sortContactMessages(list).map((m) => m.id)).toEqual(['2', '1']);
    expect(list[0].id).toBe('1');
  });
});

describe('Edge validation (submit-contact-message)', () => {
  it('accepts a normal message and trims it', () => {
    expect(validateContactMessage({ name: ' Ada ', email: 'ada@example.com', message: ' Hi ' })).toEqual({
      message: { name: 'Ada', email: 'ada@example.com', message: 'Hi' },
    });
  });

  it('rejects missing name, bad email and empty message', () => {
    expect(validateContactMessage({ email: 'a@b.co', message: 'x' }).error).toBeTruthy();
    expect(validateContactMessage({ name: 'A', email: 'not-an-email', message: 'x' }).error).toBeTruthy();
    expect(validateContactMessage({ name: 'A', email: 'a@b.co', message: '  ' }).error).toBeTruthy();
    expect(validateContactMessage(null).error).toBeTruthy();
  });

  it('caps lengths and strips line breaks from name and email', () => {
    const v = validateContactMessage({
      name: 'Ada\r\nBcc: x@y.z' + 'n'.repeat(200),
      email: 'ada@example.com',
      message: 'm'.repeat(9000),
    });
    expect(v.message.name).not.toMatch(/[\r\n]/);
    expect(v.message.name.length).toBeLessThanOrEqual(CONTACT_LIMITS.name);
    expect(v.message.message).toHaveLength(CONTACT_LIMITS.message);
  });

  it('flags the honeypot', () => {
    expect(validateContactMessage({ ...form, website: 'x' })).toEqual({ honeypot: true });
  });

  it('builds a one-line subject and a text body with the sender', () => {
    const { subject, text } = buildContactEmail(
      { name: 'Ada', email: 'ada@example.com', message: 'Line one\nLine two' },
      { timestampIso: '2026-12-03T10:00:00.000Z', userId: 'u1' }
    );
    expect(subject).not.toMatch(/[\r\n]/);
    expect(subject).toMatch(/^\[TF Contact\] Ada: /);
    expect(text).toContain('Email: ada@example.com');
    expect(text).toContain('Account id: u1');
    expect(text).toContain('Line one\nLine two');
  });
});
