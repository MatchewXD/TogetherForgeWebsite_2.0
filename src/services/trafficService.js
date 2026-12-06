/**
 * First-party traffic RPCs. Staff reads aggregates only.
 * Heartbeat never throws to the UI.
 */

import { supabase } from '../lib/supabase';
import { TRAFFIC_DEFAULT_RANGE, isTrafficRangeId } from '../constants/traffic';
import { sanitizeTrafficPath } from '../utils/trafficPath';
import { getTrafficSessionKey } from '../utils/trafficSession';
import { applyHeartbeatReply } from '../utils/siteLoadMode';
import {
  mapRushAutoSettings,
  normalizeRushControl,
  validateRushAutoSettings,
} from '../utils/rushModeSettings';

function isMissingRpc(error) {
  if (!error) return false;
  const code = String(error.code || '');
  const msg = String(error.message || error.details || '');
  return (
    code === 'PGRST202' ||
    code === '42883' ||
    /could not find the function|does not exist|schema cache/i.test(msg)
  );
}

function isStaffDenied(error) {
  if (!error) return false;
  const code = String(error.code || '');
  const msg = String(error.message || '');
  return code === '42501' || /STAFF_ONLY|permission denied/i.test(msg);
}

function asInt(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

export function mapTrafficActive(raw) {
  const row = raw && typeof raw === 'object' ? raw : {};
  return {
    activeNow: asInt(row.active_now),
    signedIn: asInt(row.signed_in),
    guests: asInt(row.guests),
    // Rush mode counts a 1-in-4 sample (Forge #467).
    estimated: row.estimated === true,
  };
}

export function mapTrafficReport(raw) {
  const row = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const series = Array.isArray(row.series)
    ? row.series.map((p) => ({
        t: p?.t || null,
        concurrent: asInt(p?.concurrent),
        pageviews: asInt(p?.pageviews),
      }))
    : [];
  const topPages = Array.isArray(row.top_pages)
    ? row.top_pages
        .map((p) => ({
          path: sanitizeTrafficPath(p?.path || '/'),
          pageviews: asInt(p?.pageviews),
          uniquePages: Math.max(1, asInt(p?.unique_pages) || 1),
        }))
        .sort((a, b) => b.pageviews - a.pageviews || a.path.localeCompare(b.path))
    : [];
  return {
    range: isTrafficRangeId(row.range) ? row.range : TRAFFIC_DEFAULT_RANGE,
    bucket: typeof row.bucket === 'string' ? row.bucket : '',
    from: row.from || null,
    to: row.to || null,
    activeNow: asInt(row.active_now),
    uniqueVisitors: asInt(row.unique_visitors),
    pageviews: asInt(row.pageviews),
    signedInVisitors: asInt(row.signed_in_visitors),
    guestVisitors: asInt(row.guest_visitors),
    signedInPageviews: asInt(row.signed_in_pageviews),
    guestPageviews: asInt(row.guest_pageviews),
    series,
    topPages,
  };
}

export async function recordTrafficHeartbeat({
  path,
  isPageview = false,
} = {}) {
  try {
    const sessionKey = getTrafficSessionKey();
    const { data, error } = await supabase.rpc('record_traffic_heartbeat', {
      p_session_key: sessionKey,
      p_path: sanitizeTrafficPath(path || '/'),
      p_is_pageview: Boolean(isPageview),
    });
    if (error) {
      if (!isMissingRpc(error)) {
        console.warn('[traffic] heartbeat', error.message || error);
      }
      return null;
    }
    // The reply carries rush mode and the interval the server wants.
    return applyHeartbeatReply(data);
  } catch {
    /* never break the site */
    return null;
  }
}

function asSiteLoadSettings(raw) {
  const row = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  return {
    spikeMode: row.spike_mode === true,
    beatMs: asInt(row.beat_ms) || 40000,
    activeCount: asInt(row.active_count),
    updatedAt: row.updated_at || null,
    // false until supabase_rush_mode_auto.sql is applied (only the #457 switch).
    autoReady: typeof row.rush_control === 'string',
    rushControl: normalizeRushControl(row.rush_control),
    autoActive: row.auto_active === true,
    belowSince: row.below_since || null,
    alertsReady: row.alerts_ready === true,
    auto: mapRushAutoSettings(row),
  };
}

function siteLoadError(error) {
  if (isMissingRpc(error)) {
    const err = new Error(
      'Rush mode is not set up yet. Apply supabase/sql/supabase_launch_spike.sql.'
    );
    err.code = 'TABLE_MISSING';
    return err;
  }
  if (isStaffDenied(error)) {
    const err = new Error('Staff only.');
    err.code = 'STAFF_ONLY';
    return err;
  }
  return new Error('Could not load rush mode.');
}

/** Staff: current rush-mode switch and heartbeat interval. */
export async function getSiteLoadSettings() {
  const { data, error } = await supabase.rpc('get_site_load_settings');
  if (error) throw siteLoadError(error);
  const settings = asSiteLoadSettings(data);
  applyHeartbeatReply({ spike: settings.spikeMode, beat_ms: settings.beatMs });
  return settings;
}

/** Staff: rush mode control, 'auto' | 'on' | 'off' (Forge #467). */
export async function setSiteRushControl(mode) {
  const { data, error } = await supabase.rpc('set_site_rush_control', {
    p_mode: normalizeRushControl(mode),
  });
  if (error) throw siteLoadError(error);
  const settings = asSiteLoadSettings(data);
  applyHeartbeatReply({ spike: settings.spikeMode, beat_ms: settings.beatMs });
  return settings;
}

/** Staff: automatic rush-mode thresholds. Validated here and on the server. */
export async function setRushAutoSettings(input) {
  const check = validateRushAutoSettings(input);
  if (!check.ok) {
    const err = new Error(check.error);
    err.code = 'INVALID';
    throw err;
  }
  const v = check.value;
  const { data, error } = await supabase.rpc('set_rush_auto_settings', {
    p_on_visitors: v.onVisitors,
    p_off_visitors: v.offVisitors,
    p_off_minutes: v.offMinutes,
    p_jump_factor: v.jumpFactor,
    p_jump_min_visitors: v.jumpMinVisitors,
  });
  if (error) {
    if (/INVALID_THRESHOLDS/i.test(String(error.message || ''))) {
      const err = new Error('The server refused those thresholds.');
      err.code = 'INVALID';
      throw err;
    }
    throw siteLoadError(error);
  }
  return asSiteLoadSettings(data);
}

export function mapRushModeEvents(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.map((e) => ({
    id: e?.id ?? null,
    startedAt: e?.started_at || null,
    endedAt: e?.ended_at || null,
    startedByAuto: e?.started_by_auto === true,
    endedByAuto: e?.ended_by_auto === true,
    startReason: typeof e?.start_reason === 'string' ? e.start_reason : '',
    endReason: typeof e?.end_reason === 'string' ? e.end_reason : '',
    startVisitors: asInt(e?.start_visitors),
    peakVisitors: asInt(e?.peak_visitors),
    peakAt: e?.peak_at || null,
    endVisitors: e?.end_visitors === null || e?.end_visitors === undefined ? null : asInt(e.end_visitors),
  }));
}

/** Staff: recent rush-mode periods, newest first. [] when not set up yet. */
export async function listRushModeEvents(limit = 10) {
  const { data, error } = await supabase.rpc('list_rush_mode_events', {
    p_limit: Math.min(100, Math.max(1, Number(limit) || 10)),
  });
  if (error) {
    if (isMissingRpc(error)) return [];
    throw siteLoadError(error);
  }
  return mapRushModeEvents(data);
}

/** Staff: turn rush mode on or off (older switch; off returns to Auto). */
export async function setSiteSpikeMode(on) {
  const { data, error } = await supabase.rpc('set_site_spike_mode', {
    p_on: Boolean(on),
  });
  if (error) throw siteLoadError(error);
  const settings = asSiteLoadSettings(data);
  applyHeartbeatReply({ spike: settings.spikeMode, beat_ms: settings.beatMs });
  return settings;
}

export async function getTrafficActiveNow() {
  const { data, error } = await supabase.rpc('get_traffic_active_now');
  if (error) {
    if (isMissingRpc(error)) {
      const err = new Error(
        'Traffic is not set up yet. Apply supabase/sql/supabase_traffic.sql.'
      );
      err.code = 'TABLE_MISSING';
      throw err;
    }
    if (isStaffDenied(error)) {
      const err = new Error('Staff only.');
      err.code = 'STAFF_ONLY';
      throw err;
    }
    throw new Error('Could not load live traffic.');
  }
  return mapTrafficActive(data);
}

export async function getTrafficReport(range = TRAFFIC_DEFAULT_RANGE) {
  const id = isTrafficRangeId(range) ? range : TRAFFIC_DEFAULT_RANGE;
  const { data, error } = await supabase.rpc('get_traffic_report', {
    p_range: id,
  });
  if (error) {
    if (isMissingRpc(error)) {
      const err = new Error(
        'Traffic is not set up yet. Apply supabase/sql/supabase_traffic.sql.'
      );
      err.code = 'TABLE_MISSING';
      throw err;
    }
    if (isStaffDenied(error)) {
      const err = new Error('Staff only.');
      err.code = 'STAFF_ONLY';
      throw err;
    }
    throw new Error('Could not load traffic report.');
  }
  return mapTrafficReport(data);
}

export const trafficService = {
  recordTrafficHeartbeat,
  getTrafficActiveNow,
  getSiteLoadSettings,
  setSiteSpikeMode,
  setSiteRushControl,
  setRushAutoSettings,
  listRushModeEvents,
  getTrafficReport,
};

export default trafficService;
