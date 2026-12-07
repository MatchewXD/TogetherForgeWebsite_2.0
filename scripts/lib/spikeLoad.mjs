/**
 * Pure helpers for scripts/staging-spike-test.mjs (Forge #457): target
 * checks, the simulated visitor model, page request mixes and statistics.
 * Tested in src/__tests__/spikeLoad.test.js.
 */

export const STAGING_REF = 'qoriotympchrtxhjcfux';
export const PRODUCTION_REF = 'lbstantgrrrupzeasndg';

/**
 * Throws unless `url` is exactly the staging Supabase project.
 * Any other host (production, a custom domain, localhost) is refused.
 */
export function assertStagingUrl(url) {
  let parsed;
  try {
    parsed = new URL(String(url || ''));
  } catch {
    throw new Error('Refusing to run: VITE_SUPABASE_URL is missing or not a URL.');
  }
  const host = parsed.hostname.toLowerCase();
  if (host.includes(PRODUCTION_REF)) {
    throw new Error('Refusing to run: the URL points at production.');
  }
  if (parsed.protocol !== 'https:' || host !== `${STAGING_REF}.supabase.co`) {
    throw new Error(`Refusing to run: only https://${STAGING_REF}.supabase.co (staging) is allowed, got ${host}.`);
  }
  return `https://${host}`;
}

/** Deterministic PRNG (mulberry32) so runs are comparable. */
export function makeRng(seed = 457) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Where a streamer's viewers land, and how they move on. */
export const PAGE_WEIGHTS = [
  ['home', 0.45],
  ['getInvolved', 0.2],
  ['ideas', 0.15],
  ['tether', 0.2],
];

/** After landing, people mostly go to Get Involved or look around. */
export const NEXT_PAGE_WEIGHTS = [
  ['home', 0.25],
  ['getInvolved', 0.35],
  ['ideas', 0.2],
  ['tether', 0.2],
];

export function pickWeighted(rng, weights = PAGE_WEIGHTS) {
  const total = weights.reduce((a, [, w]) => a + w, 0);
  let r = rng() * total;
  for (const [key, w] of weights) {
    r -= w;
    if (r <= 0) return key;
  }
  return weights[weights.length - 1][0];
}

/**
 * Build the visitor schedule. Arrivals are front-loaded (a stream link is
 * clicked most in the first minutes): arrival = ramp * u^1.6.
 * Each visitor reads 1-4 pages for 30-90 s each.
 */
export function buildVisitors({ visitors, rampMs, seed = 457 }) {
  const rng = makeRng(seed);
  const out = [];
  for (let i = 0; i < visitors; i += 1) {
    const arriveAt = Math.round(rampMs * rng() ** 1.6);
    const pageCount = 1 + Math.floor(rng() * 4);
    const pages = [];
    for (let p = 0; p < pageCount; p += 1) {
      pages.push({
        page: pickWeighted(rng, p === 0 ? PAGE_WEIGHTS : NEXT_PAGE_WEIGHTS),
        dwellMs: 30_000 + Math.round(rng() * 60_000),
      });
    }
    out.push({ id: i, arriveAt, pages });
  }
  return out.sort((a, b) => a.arriveAt - b.arriveAt);
}

/** Peak number of visitors on the site at once for a schedule. */
export function peakConcurrent(schedule) {
  const events = [];
  for (const v of schedule) {
    const stay = v.pages.reduce((a, p) => a + p.dwellMs, 0);
    events.push([v.arriveAt, 1], [v.arriveAt + stay, -1]);
  }
  events.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let cur = 0;
  let peak = 0;
  for (const [, d] of events) {
    cur += d;
    peak = Math.max(peak, cur);
  }
  return peak;
}

const ACTIVITY_ACTIONS = '(claimed,completed,submitted_for_review,review_accepted,published,suggested_task)';

const TASK_SELECT =
  'id,project_id,parent_task_id,title,description,category,difficulty,status,estimated_effort,subtasks,created_by,completed_at,created_at,dependency_override,staff_only,hold_claim,board_scope,sort_order,published_task_id,published_at,archived_at,task_claims(id,user_id,claimed_at,progress_percent,last_activity_at,status,helpers,submitted_at,reviewed_at,profiles!user_id(username,avatar_url,pinned_badge_key))';

/**
 * Requests a signed-out visitor's browser makes for each page (mirrors the
 * services the pages call; see the #185 report). Static files come from the
 * Vercel CDN and are not part of this test.
 *
 * @param {{ projectId?: string|null, projectSlug?: string|null, sampleUserIds?: string[], taskIds?: string[] }} ctx
 * @param {{ cachedStats?: boolean }} opts  cachedStats: Home stats and feed served from the tab cache
 */
export function pageRequests(page, ctx = {}, opts = {}) {
  const enc = encodeURIComponent;
  const slug = ctx.projectSlug || 'tether';
  const pid = ctx.projectId;
  const userIn = `(${(ctx.sampleUserIds || []).slice(0, 6).join(',')})`;
  const taskIn = `(${(ctx.taskIds || []).slice(0, 12).join(',')})`;
  const get = (name, path, extra = {}) => ({ name, method: 'GET', path, ...extra });
  const rpc = (name, body = {}) => ({ name, method: 'POST', path: `/rpc/${name}`, body });

  switch (page) {
    case 'home': {
      // The tab keeps the stats and the activity feed for 60 s (Forge #536),
      // so a cached visit makes none of these.
      if (opts.cachedStats) return [];
      return [
        rpc('get_public_community_stats'),
        get('home activity_log', `/activity_log?select=id,project_id,user_id,action,target_type,target_id,target_title,created_at,profiles(username,avatar_url,pinned_badge_key)&action=in.${ACTIVITY_ACTIONS}&order=created_at.desc&limit=24`),
        get('home recent ideas', '/ideas?select=id,title,user_id,created_at,status&status=neq.Draft&order=created_at.desc&limit=6'),
        get('home task meta', `/tasks?select=id,board_scope,staff_only,archived_at&id=in.${taskIn}`),
        get('home profiles', `/profiles?select=id,username,avatar_url,pinned_badge_key&id=in.${userIn}`),
        // Happening now (polls are off in production, so the open question read)
        get('home open question', '/open_questions?select=id,title,status,closes_at&status=eq.open&order=created_at.desc&limit=5'),
      ];
    }
    case 'getInvolved':
      return [];
    case 'ideas':
      return [
        get('ideas page', '/ideas?select=*&or=(status.is.null,status.not.ilike.draft)&order=created_at.desc&offset=0&limit=24', { headers: { Prefer: 'count=exact' } }),
        get('ideas creators', `/profiles?select=id,username,avatar_url,pinned_badge_key&id=in.${userIn}`),
        get('ideas tags', '/idea_tags?select=name,slug,status,usage_count&order=usage_count.desc'),
      ];
    case 'tether': {
      const reqs = [get('hub project', `/projects?slug=eq.${enc(slug)}&select=*`)];
      if (pid) {
        reqs.push(
          get('hub tasks', `/tasks?project_id=eq.${pid}&select=${TASK_SELECT}&order=sort_order.asc`),
          get('hub dependencies', `/task_dependencies?select=task_id,blocks_on_task_id&task_id=in.${taskIn}`),
          get('hub scope requests', `/task_scope_requests?project_id=eq.${pid}&select=id,task_id,status,created_at&limit=50`),
          get('hub activity', `/activity_log?project_id=eq.${pid}&select=id,user_id,action,target_type,target_id,target_title,created_at,profiles(username,avatar_url,pinned_badge_key)&order=created_at.desc&limit=25`),
          get('hub contributions', `/project_contributions?project_id=eq.${pid}&select=*&limit=50`),
          get('hub ideas', `/ideas?project_id=in.(${enc(slug)},${pid})&select=*&order=created_at.desc`),
          get('hub profiles', `/profiles?select=id,username,avatar_url,pinned_badge_key&id=in.${userIn}`)
        );
      }
      return reqs;
    }
    default:
      return [];
  }
}

export function percentile(sorted, p) {
  if (!sorted.length) return null;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[i];
}

/** Summarise samples ({ name, ms, status, ok }) overall and per name. */
export function summarizeSamples(samples) {
  const byName = new Map();
  for (const s of samples) {
    if (!byName.has(s.name)) byName.set(s.name, []);
    byName.get(s.name).push(s);
  }
  const one = (list) => {
    const times = list.map((s) => s.ms).sort((a, b) => a - b);
    const errors = list.filter((s) => !s.ok).length;
    const statuses = {};
    for (const s of list) statuses[s.status] = (statuses[s.status] || 0) + 1;
    return {
      n: list.length,
      errors,
      errorRate: list.length ? errors / list.length : 0,
      p50: percentile(times, 50),
      p95: percentile(times, 95),
      p99: percentile(times, 99),
      max: times[times.length - 1] ?? null,
      statuses,
    };
  };
  const per = {};
  for (const [name, list] of byName) per[name] = one(list);
  return { overall: one(samples), per };
}

/**
 * The first component to fail: the earliest request (by start time) that got
 * a 5xx, 429 or network error, with how many requests had run before it.
 */
export function firstFailure(samples) {
  const bad = samples
    .filter((s) => s.status === 0 || s.status === 429 || s.status >= 500)
    .sort((a, b) => a.startedAt - b.startedAt);
  if (!bad.length) return null;
  const f = bad[0];
  return { name: f.name, status: f.status, atMs: f.startedAt, detail: f.detail || '' };
}

/** Per-window throughput/latency, to see when things got slow. */
export function timeline(samples, windowMs = 30_000) {
  const buckets = new Map();
  for (const s of samples) {
    const k = Math.floor(s.startedAt / windowMs);
    if (!buckets.has(k)) buckets.set(k, []);
    buckets.get(k).push(s);
  }
  return [...buckets.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([k, list]) => {
      const times = list.map((s) => s.ms).sort((a, b) => a - b);
      return {
        fromS: (k * windowMs) / 1000,
        requests: list.length,
        rps: Math.round((list.length / (windowMs / 1000)) * 10) / 10,
        errors: list.filter((s) => !s.ok).length,
        p50: percentile(times, 50),
        p95: percentile(times, 95),
      };
    });
}
