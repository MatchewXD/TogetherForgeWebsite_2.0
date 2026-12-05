/**
 * Helpers for the Moderator "Site errors" timeline chart.
 * The RPC (get_client_error_timeline) only returns buckets that had errors;
 * these fill the gaps so the chart shows quiet hours as empty bars.
 */

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** Same rule as the SQL: up to 3 days one bar per hour, longer one per day. */
export function timelineUnit(hours) {
  return Number(hours) <= 72 ? 'hour' : 'day';
}

/** Start of the UTC hour/day containing `ms` (Postgres date_trunc in UTC). */
export function truncateUtc(ms, unit) {
  const size = unit === 'day' ? DAY_MS : HOUR_MS;
  return Math.floor(ms / size) * size;
}

/**
 * Returns one entry per bucket from (now - hours) up to now, oldest first:
 * { start: ms, errors, sessions, authEmail }.
 */
export function fillErrorTimeline(rows, hours, now = Date.now()) {
  const unit = timelineUnit(hours);
  const size = unit === 'day' ? DAY_MS : HOUR_MS;
  const nowMs = now instanceof Date ? now.getTime() : Number(now);
  const first = truncateUtc(nowMs - Number(hours) * HOUR_MS, unit);
  const last = truncateUtc(nowMs, unit);

  const byStart = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const t = Date.parse(row?.bucket_start);
    if (Number.isNaN(t)) continue;
    byStart.set(truncateUtc(t, unit), row);
  }

  const out = [];
  for (let start = first; start <= last; start += size) {
    const row = byStart.get(start);
    out.push({
      start,
      errors: Number(row?.errors) || 0,
      sessions: Number(row?.sessions) || 0,
      authEmail: Number(row?.auth_email_failures) || 0,
    });
  }
  return out;
}

/** Totals and the busiest bucket, for the summary line above the chart. */
export function summarizeErrorTimeline(buckets) {
  let errors = 0;
  let authEmail = 0;
  let peak = null;
  for (const b of buckets) {
    errors += b.errors;
    authEmail += b.authEmail;
    if (b.errors > 0 && (!peak || b.errors > peak.errors)) peak = b;
  }
  return { errors, authEmail, peak };
}
