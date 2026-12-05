import { describe, it, expect, vi } from 'vitest';
import {
  basicHealth,
  buildId,
  deepHealth,
  parseHealthMode,
} from '../../api/_lib/health.js';
import handler from '../../api/health.js';

const ENV = {
  VITE_SUPABASE_URL: 'https://example.supabase.co/',
  VITE_SUPABASE_ANON_KEY: 'anon-key',
  VERCEL_GIT_COMMIT_SHA: 'abcdef1234567',
};

function fakeRes() {
  const res = { headers: {}, statusCode: 0, body: '' };
  res.setHeader = (k, v) => {
    res.headers[k.toLowerCase()] = v;
  };
  res.end = (b) => {
    res.body = b;
  };
  return res;
}

describe('health mode parsing', () => {
  it('accepts only the plain and deep forms', () => {
    expect(parseHealthMode('/api/health')).toBe('basic');
    expect(parseHealthMode('/api/health?deep=1')).toBe('deep');
    // Anything else would create new CDN cache keys and bypass the cache
    expect(parseHealthMode('/api/health?deep=1&x=2')).toBeNull();
    expect(parseHealthMode('/api/health?deep=true')).toBeNull();
    expect(parseHealthMode('/api/health?cachebust=123')).toBeNull();
  });
});

describe('basic health', () => {
  it('reports the short build id and never needs Supabase', () => {
    const body = basicHealth(ENV, new Date('2026-12-05T12:00:00Z'));
    expect(body).toMatchObject({ ok: true, build: 'abcdef1', time: '2026-12-05T12:00:00.000Z' });
    expect(buildId({})).toBe('dev');
  });

  it('handler answers 200 without fetching and is not cached', async () => {
    const spy = vi.spyOn(globalThis, 'fetch');
    const res = fakeRes();
    await handler({ url: '/api/health' }, res);
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(JSON.parse(res.body).ok).toBe(true);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it('handler refuses unknown query strings with 400', async () => {
    const res = fakeRes();
    await handler({ url: '/api/health?nocache=1' }, res);
    expect(res.statusCode).toBe(400);
  });
});

describe('deep health', () => {
  it('passes when Auth and the database answer', async () => {
    const fetchImpl = vi.fn(async () => ({ ok: true, status: 200 }));
    const { status, body } = await deepHealth(ENV, fetchImpl);
    expect(status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.checks.auth.ok).toBe(true);
    expect(body.checks.database.ok).toBe(true);
    const urls = fetchImpl.mock.calls.map((c) => c[0]);
    expect(urls).toContain('https://example.supabase.co/auth/v1/health');
    expect(urls).toContain('https://example.supabase.co/rest/v1/projects?select=id&limit=1');
    expect(fetchImpl.mock.calls[0][1].headers.apikey).toBe('anon-key');
  });

  it('returns 503 when the database fails or times out', async () => {
    const fetchImpl = vi.fn(async (url) => {
      if (url.includes('/rest/v1/')) {
        const e = new Error('timed out');
        e.name = 'TimeoutError';
        throw e;
      }
      return { ok: true, status: 200 };
    });
    const { status, body } = await deepHealth(ENV, fetchImpl);
    expect(status).toBe(503);
    expect(body.ok).toBe(false);
    expect(body.checks.database).toEqual({ ok: false, error: 'timeout' });
  });

  it('returns 503 with a non-OK upstream status', async () => {
    const fetchImpl = vi.fn(async () => ({ ok: false, status: 502 }));
    const { status, body } = await deepHealth(ENV, fetchImpl);
    expect(status).toBe(503);
    expect(body.checks.auth).toEqual({ ok: false, status: 502 });
  });

  it('returns 503 without config and does not leak the key', async () => {
    const fetchImpl = vi.fn();
    const { status, body } = await deepHealth({}, fetchImpl);
    expect(status).toBe(503);
    expect(fetchImpl).not.toHaveBeenCalled();
    const ok = await deepHealth(ENV, async () => ({ ok: true }));
    expect(JSON.stringify(ok.body)).not.toContain('anon-key');
    expect(JSON.stringify(body)).not.toContain('anon-key');
  });
});
