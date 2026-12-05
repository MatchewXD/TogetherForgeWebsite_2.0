import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  applyHeartbeatReply,
  clampBeatMs,
  getSiteLoadMode,
  isSpikeMode,
  isSpikeModeForcedByEnv,
  nextHeartbeatDelayMs,
  parseLoadReply,
  resetSiteLoadModeForTests,
  shouldSendHeartbeat,
  subscribeSiteLoadMode,
  SITE_LOAD_MODE_STORAGE_KEY,
} from '../utils/siteLoadMode';
import {
  TRAFFIC_HEARTBEAT_MAX_MS,
  TRAFFIC_HEARTBEAT_MS,
  TRAFFIC_SPIKE_RECHECK_MS,
} from '../constants/traffic';

const NORMAL_ENV = {};
const FORCED_ENV = { VITE_SPIKE_MODE: 'true' };

describe('siteLoadMode', () => {
  beforeEach(() => {
    resetSiteLoadModeForTests();
  });

  it('parses the env flag safely (default off)', () => {
    expect(isSpikeModeForcedByEnv({})).toBe(false);
    expect(isSpikeModeForcedByEnv({ VITE_SPIKE_MODE: 'off' })).toBe(false);
    expect(isSpikeModeForcedByEnv({ VITE_SPIKE_MODE: 'maybe' })).toBe(false);
    expect(isSpikeModeForcedByEnv({ VITE_SPIKE_MODE: 'on' })).toBe(true);
    expect(isSpikeModeForcedByEnv({ VITE_SPIKE_MODE: '1' })).toBe(true);
  });

  it('treats an old reply (no spike / beat_ms) as normal 40 s', () => {
    expect(parseLoadReply({ ok: true })).toEqual({ spike: false, beatMs: TRAFFIC_HEARTBEAT_MS });
    expect(parseLoadReply(null)).toEqual({ spike: false, beatMs: TRAFFIC_HEARTBEAT_MS });
    expect(parseLoadReply({ spike: 'yes' }).spike).toBe(false);
  });

  it('clamps the server interval', () => {
    expect(clampBeatMs(5)).toBe(TRAFFIC_HEARTBEAT_MS);
    expect(clampBeatMs(90_000)).toBe(90_000);
    expect(clampBeatMs(10 * 3600_000)).toBe(TRAFFIC_HEARTBEAT_MAX_MS);
    expect(clampBeatMs('abc')).toBe(TRAFFIC_HEARTBEAT_MS);
  });

  it('starts normal and follows the server interval', () => {
    expect(isSpikeMode(NORMAL_ENV)).toBe(false);
    expect(nextHeartbeatDelayMs(NORMAL_ENV)).toBe(TRAFFIC_HEARTBEAT_MS);
    applyHeartbeatReply({ ok: true, spike: false, beat_ms: 180_000 }, 1000);
    expect(nextHeartbeatDelayMs(NORMAL_ENV)).toBe(180_000);
    expect(shouldSendHeartbeat(1001, NORMAL_ENV)).toBe(true);
  });

  it('rush mode: no heartbeats until the recheck is due', () => {
    applyHeartbeatReply({ ok: true, spike: true, beat_ms: 300_000 }, 1000);
    expect(isSpikeMode(NORMAL_ENV)).toBe(true);
    expect(shouldSendHeartbeat(1000 + 60_000, NORMAL_ENV)).toBe(false);
    expect(shouldSendHeartbeat(1000 + TRAFFIC_SPIKE_RECHECK_MS, NORMAL_ENV)).toBe(true);
    expect(nextHeartbeatDelayMs(NORMAL_ENV)).toBe(TRAFFIC_SPIKE_RECHECK_MS);
  });

  it('env-forced rush mode never sends a heartbeat', () => {
    expect(getSiteLoadMode(FORCED_ENV).spike).toBe(true);
    expect(shouldSendHeartbeat(Date.now() + 10 * TRAFFIC_SPIKE_RECHECK_MS, FORCED_ENV)).toBe(false);
  });

  it('remembers the mode for the tab session', () => {
    applyHeartbeatReply({ spike: true, beat_ms: 300_000 }, 5);
    const stored = JSON.parse(window.sessionStorage.getItem(SITE_LOAD_MODE_STORAGE_KEY));
    expect(stored).toMatchObject({ spike: true, checkedAt: 5 });
  });

  it('notifies subscribers only on change', () => {
    const fn = vi.fn();
    const off = subscribeSiteLoadMode(fn);
    applyHeartbeatReply({ spike: false, beat_ms: 40_000 });
    expect(fn).not.toHaveBeenCalled();
    applyHeartbeatReply({ spike: true, beat_ms: 300_000 });
    expect(fn).toHaveBeenCalledTimes(1);
    off();
    applyHeartbeatReply({ spike: false });
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
