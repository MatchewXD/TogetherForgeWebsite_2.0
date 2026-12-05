/**
 * Launch spike burst test (Forge #457). STAGING ONLY.
 *
 * Simulates a streamer rush: N signed-out visitors arriving within a few
 * minutes (front-loaded), each reading 1-4 pages (Home, Get Involved, Ideas,
 * Tether hub) with the same Supabase requests the browser makes, plus the
 * traffic heartbeat while they stay. Optionally a sign-up burst with test
 * accounts that are deleted afterwards.
 *
 * Usage (repo root):
 *   node scripts/staging-spike-test.mjs [--visitors 1500] [--ramp 180]
 *     [--mix before|after] [--max-inflight 300] [--seed 457] [--label name]
 *     [--signups 0]
 *
 *   --mix before   the old client: heartbeat every 40 s, Home stats every view
 *   --mix after    the new client: heartbeat interval from the server reply
 *                  (beat_ms), rush mode respected, Home stats cached 60 s
 *   --signups N    create N confirmed test users through the Auth admin API
 *                  (no emails are sent), sign 20 of them in, then delete them
 *                  all. Needs STAGING_SERVICE_ROLE_KEY in the environment
 *                  (never in a file). Skipped without it.
 *
 * Reads .env.staging. Refuses anything that is not the staging project URL.
 * Writes: traffic heartbeat rows on staging with session keys starting
 * "spiketest" (cleanup SQL is printed at the end), and the test accounts.
 * Results: .local/spike/<label>.json (git-ignored).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  assertStagingUrl,
  buildVisitors,
  firstFailure,
  pageRequests,
  peakConcurrent,
  summarizeSamples,
  timeline,
} from './lib/spikeLoad.mjs';

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  if (i < 0 || i + 1 >= process.argv.length) return fallback;
  return process.argv[i + 1];
}

const VISITORS = Math.max(1, Number(arg('visitors', 1500)));
const RAMP_MS = Math.max(10, Number(arg('ramp', 180))) * 1000;
const MIX = arg('mix', 'after') === 'before' ? 'before' : 'after';
const MAX_INFLIGHT = Math.max(10, Number(arg('max-inflight', 300)));
const SEED = Number(arg('seed', 457));
const SIGNUPS = Math.max(0, Number(arg('signups', 0)));
const LABEL = String(arg('label', `${MIX}-${VISITORS}`)).replace(/[^a-z0-9_-]/gi, '');
const RUN_ID = Date.now().toString(36);

function loadEnvFile(path) {
  const out = {};
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const eq = t.indexOf('=');
    if (eq < 1) continue;
    let val = t.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    out[t.slice(0, eq).trim()] = val;
  }
  return out;
}

const env = loadEnvFile(resolve(process.cwd(), '.env.staging'));
let base;
try {
  base = assertStagingUrl(env.VITE_SUPABASE_URL);
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
const anon = String(env.VITE_SUPABASE_ANON_KEY || '');
if (!anon) {
  console.error('Missing VITE_SUPABASE_ANON_KEY in .env.staging');
  process.exit(1);
}
const serviceKey = process.env.STAGING_SERVICE_ROLE_KEY || '';

const rest = `${base}/rest/v1`;
const authUrl = `${base}/auth/v1`;
const anonHeaders = { apikey: anon, Authorization: `Bearer ${anon}`, Accept: 'application/json' };

// --- global in-flight limit (the local machine, not the server) -----------
let inflight = 0;
const waiters = [];
async function acquire() {
  if (inflight < MAX_INFLIGHT) {
    inflight += 1;
    return;
  }
  await new Promise((r) => waiters.push(r));
  inflight += 1;
}
function release() {
  inflight -= 1;
  const next = waiters.shift();
  if (next) next();
}

const t0 = Date.now();
const samples = [];

async function send(req, { headers = anonHeaders, record = true } = {}) {
  await acquire();
  const startedAt = Date.now() - t0;
  const start = performance.now();
  let status = 0;
  let body = null;
  let detail = '';
  try {
    const res = await fetch(req.url || `${rest}${req.path}`, {
      method: req.method,
      headers: {
        ...headers,
        ...(req.method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
        ...(req.headers || {}),
      },
      ...(req.body != null ? { body: JSON.stringify(req.body) } : {}),
      signal: AbortSignal.timeout(30_000),
    });
    status = res.status;
    const text = await res.text();
    if (!res.ok) detail = text.slice(0, 160);
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
  } catch (e) {
    detail = e?.message || String(e);
  } finally {
    release();
  }
  const ms = Math.round(performance.now() - start);
  const sample = { name: req.name, ms, status, ok: status >= 200 && status < 400, startedAt, detail };
  if (record) samples.push(sample);
  return { ...sample, body };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));

// --- discovery + preflight --------------------------------------------------
async function discover() {
  const get = async (path) => {
    const r = await send({ name: 'discover', method: 'GET', path }, { record: false });
    return Array.isArray(r.body) ? r.body : [];
  };
  const projects = await get('/projects?select=id,slug&slug=eq.tether');
  const fallbackProjects = projects.length ? projects : await get('/projects?select=id,slug&limit=1');
  const project = fallbackProjects[0] || {};
  const tasks = project.id ? await get(`/tasks?select=id&project_id=eq.${project.id}&limit=12`) : [];
  const users = await get('/profiles?select=id&limit=6');
  return {
    projectId: project.id || null,
    projectSlug: project.slug || 'tether',
    taskIds: tasks.map((t) => t.id),
    sampleUserIds: users.map((u) => u.id),
  };
}

const ctx = await discover();
const dropped = new Set();
for (const page of ['home', 'getInvolved', 'ideas', 'tether']) {
  for (const req of pageRequests(page, ctx)) {
    const r = await send(req, { record: false });
    if (!r.ok) {
      dropped.add(req.name);
      console.warn(`preflight: dropping "${req.name}" (${r.status}) ${r.detail}`);
    }
  }
}

const schedule = buildVisitors({ visitors: VISITORS, rampMs: RAMP_MS, seed: SEED });
const peak = peakConcurrent(schedule);
console.log(JSON.stringify({ target: base, mix: MIX, visitors: VISITORS, rampS: RAMP_MS / 1000, peakConcurrentPlanned: peak, maxInflight: MAX_INFLIGHT, ctx: { ...ctx, sampleUserIds: ctx.sampleUserIds.length, taskIds: ctx.taskIds.length }, signups: SIGNUPS && serviceKey ? SIGNUPS : 0 }, null, 2));

// --- visitors ---------------------------------------------------------------
const heartbeatStats = { sent: 0, spikeReplies: 0, beatMsSeen: new Set() };
let onSite = 0;
let peakOnSite = 0;

async function heartbeat(sessionKey, path, isPageview) {
  heartbeatStats.sent += 1;
  const r = await send({
    name: 'heartbeat',
    method: 'POST',
    path: '/rpc/record_traffic_heartbeat',
    body: { p_session_key: sessionKey, p_path: path, p_is_pageview: isPageview },
  });
  const reply = r.body && typeof r.body === 'object' ? r.body : {};
  if (reply.beat_ms) heartbeatStats.beatMsSeen.add(reply.beat_ms);
  if (reply.spike === true) heartbeatStats.spikeReplies += 1;
  return reply;
}

const PATHS = { home: '/', getInvolved: '/get-involved', ideas: '/ideas', tether: '/projects/tether' };

async function runVisitor(v) {
  await sleep(v.arriveAt - (Date.now() - t0));
  onSite += 1;
  peakOnSite = Math.max(peakOnSite, onSite);
  const sessionKey = `spiketest${RUN_ID}x${v.id}`.padEnd(16, '0');
  let statsAt = -Infinity;
  let beatMs = 40_000;
  let spike = false;
  let spikeCheckedAt = -Infinity;
  try {
    for (const { page, dwellMs } of v.pages) {
      const now = Date.now();
      const cachedStats = MIX === 'after' && now - statsAt < 60_000;
      const reqs = pageRequests(page, ctx, { cachedStats }).filter((r) => !dropped.has(r.name));
      if (page === 'home' && !cachedStats) statsAt = now;
      const beats = [];
      const canBeat = MIX === 'before' || !spike || now - spikeCheckedAt >= 300_000;
      if (canBeat) beats.push(heartbeat(sessionKey, PATHS[page], true));
      const replies = await Promise.all([...beats, ...reqs.map((r) => send(r))]);
      if (beats.length && MIX === 'after') {
        const reply = replies[0] || {};
        spike = reply.spike === true;
        if (spike) spikeCheckedAt = Date.now();
        beatMs = Math.min(600_000, Math.max(40_000, Number(reply.beat_ms) || 40_000));
      }
      // Stay on the page; heartbeats while visible.
      const leaveAt = Date.now() + dwellMs;
      for (;;) {
        const interval = MIX === 'before' ? 40_000 : spike ? 300_000 : beatMs;
        const nextAt = Date.now() + interval;
        if (nextAt >= leaveAt) break;
        await sleep(interval);
        const reply = await heartbeat(sessionKey, PATHS[page], false);
        if (MIX === 'after') {
          spike = reply.spike === true;
          beatMs = Math.min(600_000, Math.max(40_000, Number(reply.beat_ms) || 40_000));
        }
      }
      await sleep(leaveAt - Date.now());
    }
  } finally {
    onSite -= 1;
  }
}

// --- sign-up burst (admin API: no emails) ------------------------------------
const signupResults = { created: 0, failed: 0, signedIn: 0, signInFailed: 0, deleted: 0, deleteFailed: 0 };
const createdIds = [];

async function runSignups() {
  if (!SIGNUPS) return;
  if (!serviceKey) {
    console.warn('signups: STAGING_SERVICE_ROLE_KEY not set, skipping the sign-up burst.');
    return;
  }
  const adminHeaders = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, Accept: 'application/json' };
  const password = `Spike-${RUN_ID}-${Math.random().toString(36).slice(2)}!`;
  const jobs = [];
  for (let i = 0; i < SIGNUPS; i += 1) {
    const at = Math.round(RAMP_MS * (i / SIGNUPS) ** 1.3);
    jobs.push((async () => {
      await sleep(at - (Date.now() - t0));
      const email = `spike-test-${RUN_ID}-${i}@spike-test.example.com`;
      const r = await send(
        { name: 'signup (admin create)', method: 'POST', url: `${authUrl}/admin/users`, body: { email, password, email_confirm: true, user_metadata: { spike_test: RUN_ID } } },
        { headers: adminHeaders }
      );
      if (r.ok && r.body?.id) {
        createdIds.push(r.body.id);
        signupResults.created += 1;
        if (signupResults.signedIn + signupResults.signInFailed < 20) {
          const s = await send(
            { name: 'sign-in (password)', method: 'POST', url: `${authUrl}/token?grant_type=password`, body: { email, password } },
            { headers: { apikey: anon, Accept: 'application/json' } }
          );
          if (s.ok) signupResults.signedIn += 1;
          else signupResults.signInFailed += 1;
        }
      } else {
        signupResults.failed += 1;
      }
    })());
  }
  await Promise.all(jobs);
}

async function cleanupSignups() {
  if (!createdIds.length) return;
  const adminHeaders = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, Accept: 'application/json' };
  for (const id of createdIds) {
    const r = await send({ name: 'cleanup', method: 'DELETE', url: `${authUrl}/admin/users/${id}` }, { headers: adminHeaders, record: false });
    if (r.ok) signupResults.deleted += 1;
    else signupResults.deleteFailed += 1;
  }
}

const progress = setInterval(() => {
  const s = Math.round((Date.now() - t0) / 1000);
  const recent = samples.filter((x) => x.startedAt > Date.now() - t0 - 10_000);
  const errs = recent.filter((x) => !x.ok).length;
  console.log(`t=${s}s on-site=${onSite} inflight=${inflight} queued=${waiters.length} last10s=${recent.length} req (${errs} errors)`);
}, 10_000);

try {
  await Promise.all([...schedule.map((v) => runVisitor(v)), runSignups()]);
} finally {
  clearInterval(progress);
  await cleanupSignups();
}

const summary = summarizeSamples(samples);
const result = {
  label: LABEL,
  runId: RUN_ID,
  mix: MIX,
  visitors: VISITORS,
  rampS: RAMP_MS / 1000,
  durationS: Math.round((Date.now() - t0) / 1000),
  peakOnSite,
  maxInflight: MAX_INFLIGHT,
  dropped: [...dropped],
  overall: summary.overall,
  per: summary.per,
  firstFailure: firstFailure(samples),
  heartbeat: { ...heartbeatStats, beatMsSeen: [...heartbeatStats.beatMsSeen] },
  signups: SIGNUPS ? signupResults : null,
  timeline: timeline(samples),
};

mkdirSync(resolve(process.cwd(), '.local/spike'), { recursive: true });
writeFileSync(resolve(process.cwd(), `.local/spike/${LABEL}.json`), JSON.stringify(result, null, 2));

console.log('\n--- per request ---');
for (const [name, s] of Object.entries(summary.per).sort((a, b) => (b[1].p95 ?? 0) - (a[1].p95 ?? 0))) {
  console.log(`${name.padEnd(26)} n=${String(s.n).padStart(6)} p50=${String(s.p50).padStart(5)} p95=${String(s.p95).padStart(5)} p99=${String(s.p99).padStart(5)} max=${String(s.max).padStart(6)} err=${(s.errorRate * 100).toFixed(2)}% ${JSON.stringify(s.statuses)}`);
}
console.log('\n--- timeline (30 s windows) ---');
for (const w of result.timeline) {
  console.log(`${String(w.fromS).padStart(4)}s  ${String(w.rps).padStart(6)} rps  p50=${String(w.p50).padStart(5)} p95=${String(w.p95).padStart(5)} errors=${w.errors}`);
}
console.log('\n--- summary ---');
console.log(JSON.stringify({ overall: result.overall, firstFailure: result.firstFailure, peakOnSite, heartbeat: result.heartbeat, signups: result.signups, durationS: result.durationS }, null, 2));
console.log(`\nSaved .local/spike/${LABEL}.json`);
console.log(`Cleanup (staging SQL Editor):\n  delete from public.traffic_pageviews where session_key like 'spiketest${RUN_ID}%';\n  delete from public.traffic_presence where session_key like 'spiketest${RUN_ID}%';`);
