import { describe, it, expect, beforeEach, vi } from 'vitest';

const rpc = vi.fn();
vi.mock('../lib/supabase', () => ({
  supabase: { rpc: (...args) => rpc(...args) },
}));

import {
  getSiteLoadSettings,
  getTrafficActiveNow,
  listRushModeEvents,
  recordTrafficHeartbeat,
  setRushAutoSettings,
  setSiteRushControl,
  setSiteSpikeMode,
} from '../services/trafficService';
import { isSpikeMode, resetSiteLoadModeForTests } from '../utils/siteLoadMode';

describe('trafficService rush mode', () => {
  beforeEach(() => {
    rpc.mockReset();
    resetSiteLoadModeForTests();
  });

  it('heartbeat reply switches the tab into rush mode', async () => {
    rpc.mockResolvedValue({ data: { ok: true, spike: true, beat_ms: 300000 }, error: null });
    await recordTrafficHeartbeat({ path: '/', isPageview: true });
    expect(rpc).toHaveBeenCalledWith('record_traffic_heartbeat', expect.objectContaining({ p_path: '/' }));
    expect(isSpikeMode({})).toBe(true);
  });

  it('a heartbeat error never throws and keeps the mode', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'missing' } });
    await expect(recordTrafficHeartbeat({ path: '/' })).resolves.toBeNull();
    rpc.mockRejectedValue(new Error('offline'));
    await expect(recordTrafficHeartbeat({ path: '/' })).resolves.toBeNull();
    expect(isSpikeMode({})).toBe(false);
  });

  it('staff switch maps the reply and reports missing SQL / non-staff', async () => {
    rpc.mockResolvedValueOnce({
      data: { spike_mode: true, beat_ms: 40000, active_count: 12, updated_at: 'x' },
      error: null,
    });
    await expect(setSiteSpikeMode(true)).resolves.toMatchObject({ spikeMode: true, activeCount: 12 });
    expect(rpc).toHaveBeenCalledWith('set_site_spike_mode', { p_on: true });

    rpc.mockResolvedValueOnce({ data: null, error: { code: 'PGRST202', message: 'x' } });
    await expect(getSiteLoadSettings()).rejects.toMatchObject({ code: 'TABLE_MISSING' });
    rpc.mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'STAFF_ONLY' } });
    await expect(getSiteLoadSettings()).rejects.toMatchObject({ code: 'STAFF_ONLY' });
  });

  it('maps the automatic rush settings and sends the control', async () => {
    rpc.mockResolvedValueOnce({
      data: {
        spike_mode: true,
        beat_ms: 40000,
        active_count: 900,
        rush_control: 'auto',
        auto_active: true,
        below_since: null,
        alerts_ready: true,
        auto_on_visitors: 500,
        auto_off_visitors: 250,
        auto_off_minutes: 30,
        auto_jump_factor: 3,
        auto_jump_min_visitors: 150,
      },
      error: null,
    });
    const s = await setSiteRushControl('AUTO');
    expect(rpc).toHaveBeenCalledWith('set_site_rush_control', { p_mode: 'auto' });
    expect(s).toMatchObject({ autoReady: true, rushControl: 'auto', autoActive: true, alertsReady: true });
    expect(s.auto.onVisitors).toBe(500);
    expect(isSpikeMode({})).toBe(true);
  });

  it('marks settings from the #457-only database as not auto-ready', async () => {
    rpc.mockResolvedValueOnce({ data: { spike_mode: false, beat_ms: 40000 }, error: null });
    const s = await getSiteLoadSettings();
    expect(s.autoReady).toBe(false);
    expect(s.rushControl).toBe('auto');
  });

  it('validates thresholds before calling the server', async () => {
    await expect(
      setRushAutoSettings({ onVisitors: 100, offVisitors: 200, offMinutes: 30, jumpFactor: 3, jumpMinVisitors: 150 })
    ).rejects.toMatchObject({ code: 'INVALID' });
    expect(rpc).not.toHaveBeenCalled();
    rpc.mockResolvedValueOnce({ data: { rush_control: 'auto', auto_on_visitors: 800 }, error: null });
    await setRushAutoSettings({ onVisitors: 800, offVisitors: 200, offMinutes: 20, jumpFactor: 2.5, jumpMinVisitors: 100 });
    expect(rpc).toHaveBeenCalledWith('set_rush_auto_settings', {
      p_on_visitors: 800,
      p_off_visitors: 200,
      p_off_minutes: 20,
      p_jump_factor: 2.5,
      p_jump_min_visitors: 100,
    });
  });

  it('lists rush events and returns [] when the SQL is missing', async () => {
    rpc.mockResolvedValueOnce({
      data: [{ id: 3, started_at: 'a', ended_at: null, started_by_auto: true, peak_visitors: 1200, end_visitors: null }],
      error: null,
    });
    const events = await listRushModeEvents(5);
    expect(events[0]).toMatchObject({ id: 3, startedByAuto: true, peakVisitors: 1200, endVisitors: null });
    rpc.mockResolvedValueOnce({ data: null, error: { code: 'PGRST202', message: 'x' } });
    await expect(listRushModeEvents()).resolves.toEqual([]);
  });

  it('passes the estimate flag from Active now', async () => {
    rpc.mockResolvedValueOnce({ data: { active_now: 1200, signed_in: 40, guests: 1160, estimated: true }, error: null });
    await expect(getTrafficActiveNow()).resolves.toMatchObject({ activeNow: 1200, estimated: true });
  });
});
