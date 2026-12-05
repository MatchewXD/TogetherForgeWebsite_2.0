import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));

vi.mock('../lib/supabase', () => ({ supabase: { rpc: mocks.rpc } }));

import { fetchClientErrorTimeline, fetchClientErrors } from '../services/siteErrorsService';

describe('siteErrorsService', () => {
  beforeEach(() => mocks.rpc.mockReset());

  it('calls the staff timeline RPC with the range', async () => {
    mocks.rpc.mockResolvedValue({ data: [{ bucket_start: 'x', errors: 1 }], error: null });
    const out = await fetchClientErrorTimeline(72);
    expect(mocks.rpc).toHaveBeenCalledWith('get_client_error_timeline', { p_hours: 72 });
    expect(out).toEqual({ rows: [{ bucket_start: 'x', errors: 1 }], missing: false });
  });

  it('reports a missing RPC instead of throwing', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } });
    expect(await fetchClientErrorTimeline(24)).toEqual({ rows: [], missing: true });
    expect(await fetchClientErrors(24)).toEqual({ rows: [], missing: true });
  });

  it('throws other errors (e.g. not staff)', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'STAFF_ONLY' } });
    await expect(fetchClientErrorTimeline(24)).rejects.toMatchObject({ message: 'STAFF_ONLY' });
  });

  it('loads grouped errors with a limit', async () => {
    mocks.rpc.mockResolvedValue({ data: [], error: null });
    await fetchClientErrors(168);
    expect(mocks.rpc).toHaveBeenCalledWith('get_client_errors', { p_hours: 168, p_limit: 100 });
  });
});
