/**
 * Site load mode ("rush mode") for the browser.
 *
 * Rush mode turns off the per-visitor extras during a traffic spike: the
 * traffic heartbeat, the staff "Active now" fast poll and the signed-in
 * notices poll. Pages, sign-up and Get Involved never depend on it.
 *
 * Two ways to turn it on:
 *  - Staff switch (Moderator → Traffic → Rush mode), stored in
 *    public.site_load_settings. Every heartbeat reply carries it
 *    ({ spike, beat_ms }), so open tabs pick it up within one heartbeat and
 *    new visitors on their first page.
 *  - VITE_SPIKE_MODE=true at build time (forces it on; needs a redeploy).
 *
 * A reply without spike/beat_ms (SQL not applied yet) means normal mode.
 */

import { parseEnableFlag } from '../constants/donationsEnabled';
import {
  TRAFFIC_HEARTBEAT_MAX_MS,
  TRAFFIC_HEARTBEAT_MIN_MS,
  TRAFFIC_HEARTBEAT_MS,
  TRAFFIC_SPIKE_RECHECK_MS,
} from '../constants/traffic';

export const SITE_LOAD_MODE_STORAGE_KEY = 'tf_site_load_mode';

export function isSpikeModeForcedByEnv(env = import.meta.env) {
  return parseEnableFlag(env?.VITE_SPIKE_MODE) === true;
}

export function clampBeatMs(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return TRAFFIC_HEARTBEAT_MS;
  return Math.min(TRAFFIC_HEARTBEAT_MAX_MS, Math.max(TRAFFIC_HEARTBEAT_MIN_MS, Math.round(n)));
}

/**
 * Normalise a record_traffic_heartbeat reply.
 * @returns {{ spike: boolean, beatMs: number }}
 */
export function parseLoadReply(raw) {
  const row = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  return {
    spike: row.spike === true,
    beatMs: clampBeatMs(row.beat_ms),
  };
}

function readStored() {
  try {
    const raw = window.sessionStorage.getItem(SITE_LOAD_MODE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      spike: parsed.spike === true,
      beatMs: clampBeatMs(parsed.beatMs),
      checkedAt: Number(parsed.checkedAt) || 0,
    };
  } catch {
    return null;
  }
}

function writeStored(value) {
  try {
    window.sessionStorage.setItem(SITE_LOAD_MODE_STORAGE_KEY, JSON.stringify(value));
  } catch {
    /* private mode / quota: memory only */
  }
}

const listeners = new Set();
let state = null;

function initialState() {
  const stored = typeof window !== 'undefined' ? readStored() : null;
  return stored || { spike: false, beatMs: TRAFFIC_HEARTBEAT_MS, checkedAt: 0 };
}

function current() {
  if (!state) state = initialState();
  return state;
}

/** @returns {{ spike: boolean, beatMs: number, checkedAt: number }} */
export function getSiteLoadMode(env = import.meta.env) {
  const s = current();
  return isSpikeModeForcedByEnv(env) ? { ...s, spike: true } : { ...s };
}

export function isSpikeMode(env = import.meta.env) {
  return getSiteLoadMode(env).spike;
}

/** Store the mode from a heartbeat reply and notify subscribers on change. */
export function applyHeartbeatReply(raw, now = Date.now()) {
  const prev = current();
  const parsed = parseLoadReply(raw);
  state = { ...parsed, checkedAt: now };
  writeStored(state);
  if (prev.spike !== state.spike || prev.beatMs !== state.beatMs) {
    for (const fn of listeners) {
      try {
        fn(getSiteLoadMode());
      } catch {
        /* a listener must not break the others */
      }
    }
  }
  return state;
}

/** Delay before the next heartbeat. */
export function nextHeartbeatDelayMs(env = import.meta.env) {
  const s = getSiteLoadMode(env);
  return s.spike ? TRAFFIC_SPIKE_RECHECK_MS : s.beatMs;
}

/**
 * Whether a heartbeat should be sent now. In rush mode only one check every
 * TRAFFIC_SPIKE_RECHECK_MS (page changes included); forced-by-env never sends.
 */
export function shouldSendHeartbeat(now = Date.now(), env = import.meta.env) {
  if (isSpikeModeForcedByEnv(env)) return false;
  const s = current();
  if (!s.spike) return true;
  return now - s.checkedAt >= TRAFFIC_SPIKE_RECHECK_MS;
}

export function subscribeSiteLoadMode(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Tests only. */
export function resetSiteLoadModeForTests() {
  state = null;
  listeners.clear();
  try {
    window.sessionStorage.removeItem(SITE_LOAD_MODE_STORAGE_KEY);
  } catch {
    /* ignore */
  }
}
