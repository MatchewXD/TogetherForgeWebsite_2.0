/**
 * Pure helpers for /api/health (kept here so they can be unit tested).
 *
 * /api/health           -> "the site and Vercel functions are up". Never touches
 *                          Supabase, so an uptime monitor pinging it adds no
 *                          database load.
 * /api/health?deep=1    -> also asks Supabase (Auth health + one tiny public
 *                          read). The response is cached at the Vercel edge for
 *                          60 seconds, and any other query string is refused, so
 *                          however often it is pinged Supabase sees at most about
 *                          one check a minute per edge region.
 */

export const DEEP_CACHE_SECONDS = 60;
export const DEEP_TIMEOUT_MS = 4000;

/** 'basic' | 'deep' | null (null = unsupported query, answer 400). */
export function parseHealthMode(rawUrl) {
  let params;
  try {
    params = new URL(rawUrl || '/', 'http://localhost').searchParams;
  } catch {
    return null;
  }
  const keys = [...params.keys()];
  if (keys.length === 0) return 'basic';
  if (keys.length === 1 && keys[0] === 'deep' && params.get('deep') === '1') {
    return 'deep';
  }
  return null;
}

export function buildId(env = {}) {
  const sha = String(env.VERCEL_GIT_COMMIT_SHA || '').trim();
  return sha ? sha.slice(0, 7) : 'dev';
}

export function basicHealth(env = {}, now = new Date()) {
  return {
    ok: true,
    service: 'togetherforge-web',
    build: buildId(env),
    region: env.VERCEL_REGION || null,
    time: now.toISOString(),
  };
}

/**
 * Runs the deep checks. `fetchImpl` is injected for tests.
 * Returns { status, body }: 200 when every check passed, 503 otherwise.
 */
export async function deepHealth(env = {}, fetchImpl = fetch, now = new Date()) {
  const base = String(env.VITE_SUPABASE_URL || env.SUPABASE_URL || '').replace(/\/+$/, '');
  const key = env.VITE_SUPABASE_ANON_KEY || env.SUPABASE_ANON_KEY || '';
  const body = { ...basicHealth(env, now), checks: {} };

  if (!base || !key) {
    body.ok = false;
    body.checks.config = 'missing Supabase URL or anon key';
    return { status: 503, body };
  }

  const headers = { apikey: key, Authorization: `Bearer ${key}` };
  const probes = {
    // Supabase Auth (GoTrue) answering at all
    auth: `${base}/auth/v1/health`,
    // Postgres + PostgREST: one id from a small public table, no counting
    database: `${base}/rest/v1/projects?select=id&limit=1`,
  };

  await Promise.all(
    Object.entries(probes).map(async ([name, url]) => {
      const started = Date.now();
      try {
        const res = await fetchImpl(url, {
          headers,
          signal: AbortSignal.timeout(DEEP_TIMEOUT_MS),
        });
        body.checks[name] = res.ok
          ? { ok: true, ms: Date.now() - started }
          : { ok: false, status: res.status };
      } catch (e) {
        body.checks[name] = {
          ok: false,
          error: e?.name === 'TimeoutError' ? 'timeout' : 'unreachable',
        };
      }
    })
  );

  body.ok = Object.values(body.checks).every((c) => c.ok);
  return { status: body.ok ? 200 : 503, body };
}
