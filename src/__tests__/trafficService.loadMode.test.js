import { describe, it, expect, beforeEach, vi } from 'vitest';

const rpc = vi.fn();
vi.mock('../lib/supabase', () => ({
  supabase: { rpc: (...args) => rpc(...args) },
}));

import {
  getSiteLoadSettings,
  recordTrafficHeartbeat,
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
});
