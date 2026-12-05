/**
 * Vercel Function: health check for uptime monitors (UptimeRobot etc.).
 * See docs/MONITORING_AND_BACKUPS.md and api/_lib/health.js.
 *
 * GET /api/health         200 {"ok":true,...}  no database work, never cached
 * GET /api/health?deep=1  200 / 503 with Supabase checks, edge-cached 60s
 */

import { DEEP_CACHE_SECONDS, basicHealth, deepHealth, parseHealthMode } from './_lib/health.js';

function send(res, status, body, cacheControl) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', cacheControl);
  res.setHeader('X-Robots-Tag', 'noindex');
  res.end(JSON.stringify(body));
}

export default async function handler(req, res) {
  const mode = parseHealthMode(req.url);

  if (mode === null) {
    send(res, 400, { ok: false, error: 'Use /api/health or /api/health?deep=1' }, 'no-store');
    return;
  }

  if (mode === 'basic') {
    send(res, 200, basicHealth(process.env), 'no-store');
    return;
  }

  let result;
  try {
    result = await deepHealth(process.env);
  } catch {
    result = { status: 503, body: { ok: false, error: 'health check failed' } };
  }
  // Cache failures too, so a monitor hammering a struggling database
  // cannot add to its load. Failures are cached for a shorter time.
  const maxAge = result.status === 200 ? DEEP_CACHE_SECONDS : 30;
  send(res, result.status, result.body, `public, max-age=0, s-maxage=${maxAge}`);
}
