/**
 * Automatic rush mode (Forge #467): control values, threshold defaults and
 * validation for Moderator → Traffic. The server
 * (supabase_rush_mode_auto.sql) applies the same rules and is the authority.
 */

export const RUSH_CONTROLS = ['auto', 'on', 'off'];

export const RUSH_CONTROL_LABELS = {
  auto: 'Auto',
  on: 'On',
  off: 'Off',
};

export const RUSH_AUTO_DEFAULTS = {
  onVisitors: 500,
  offVisitors: 250,
  offMinutes: 30,
  jumpFactor: 3,
  jumpMinVisitors: 150,
};

export function normalizeRushControl(raw) {
  const v = String(raw || '').trim().toLowerCase();
  return RUSH_CONTROLS.includes(v) ? v : 'auto';
}

function num(raw, fallback) {
  if (raw === null || raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

/** Map the RPC's snake_case threshold fields (missing → defaults). */
export function mapRushAutoSettings(row = {}) {
  const d = RUSH_AUTO_DEFAULTS;
  return {
    onVisitors: Math.round(num(row.auto_on_visitors, d.onVisitors)),
    offVisitors: Math.round(num(row.auto_off_visitors, d.offVisitors)),
    offMinutes: Math.round(num(row.auto_off_minutes, d.offMinutes)),
    jumpFactor: num(row.auto_jump_factor, d.jumpFactor),
    jumpMinVisitors: Math.round(num(row.auto_jump_min_visitors, d.jumpMinVisitors)),
  };
}

/**
 * Check thresholds before sending them. Returns { ok, error, value } where
 * value holds whole numbers (jump factor to 2 decimals).
 */
export function validateRushAutoSettings(input = {}) {
  const value = {
    onVisitors: Math.round(num(input.onVisitors, NaN)),
    offVisitors: Math.round(num(input.offVisitors, NaN)),
    offMinutes: Math.round(num(input.offMinutes, NaN)),
    jumpFactor: Math.round(num(input.jumpFactor, NaN) * 100) / 100,
    jumpMinVisitors: Math.round(num(input.jumpMinVisitors, NaN)),
  };
  const bad = (error) => ({ ok: false, error, value });
  if (!Number.isFinite(value.onVisitors) || value.onVisitors < 20 || value.onVisitors > 1000000) {
    return bad('"Turn on at" must be between 20 and 1,000,000 visitors.');
  }
  if (!Number.isFinite(value.offVisitors) || value.offVisitors < 0) {
    return bad('"Turn off below" must be 0 or more visitors.');
  }
  if (value.offVisitors >= value.onVisitors) {
    return bad('"Turn off below" must be lower than "Turn on at", or it would flap.');
  }
  if (!Number.isFinite(value.offMinutes) || value.offMinutes < 1 || value.offMinutes > 1440) {
    return bad('The calm-down time must be between 1 and 1,440 minutes.');
  }
  if (
    !Number.isFinite(value.jumpFactor) ||
    value.jumpFactor < 0 ||
    value.jumpFactor > 100 ||
    (value.jumpFactor > 0 && value.jumpFactor < 1.5)
  ) {
    return bad('The jump factor must be 0 (off) or between 1.5 and 100.');
  }
  if (
    !Number.isFinite(value.jumpMinVisitors) ||
    value.jumpMinVisitors < 0 ||
    value.jumpMinVisitors > 1000000
  ) {
    return bad('The jump minimum must be between 0 and 1,000,000 visitors.');
  }
  return { ok: true, error: '', value };
}

/**
 * The same on/off rule the server uses (rush_mode_decide), for tests and
 * for explaining the state in the UI.
 * @returns {{ decision: 'on'|'off'|null, belowSince: number|null }}
 */
export function decideRushMode({
  active,
  visitors,
  hourAvg,
  settings,
  belowSince = null,
  now = Date.now(),
}) {
  const s = { ...RUSH_AUTO_DEFAULTS, ...(settings || {}) };
  if (!active) {
    if (visitors >= s.onVisitors) return { decision: 'on', belowSince: null };
    if (
      s.jumpFactor > 0 &&
      visitors >= Math.max(s.jumpMinVisitors, 1) &&
      hourAvg !== null &&
      hourAvg !== undefined &&
      visitors >= s.jumpFactor * Math.max(hourAvg, 1)
    ) {
      return { decision: 'on', belowSince: null };
    }
    return { decision: null, belowSince: null };
  }
  if (visitors < s.offVisitors) {
    const since = belowSince ?? now;
    if (since <= now - s.offMinutes * 60000) return { decision: 'off', belowSince: null };
    return { decision: null, belowSince: since };
  }
  return { decision: null, belowSince: null };
}
