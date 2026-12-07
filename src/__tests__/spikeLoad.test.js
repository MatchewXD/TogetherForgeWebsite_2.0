import { describe, it, expect } from 'vitest';
import {
  assertStagingUrl,
  buildVisitors,
  firstFailure,
  pageRequests,
  peakConcurrent,
  percentile,
  summarizeSamples,
  STAGING_REF,
  PRODUCTION_REF,
} from '../../scripts/lib/spikeLoad.mjs';

describe('spike test target check', () => {
  it('accepts only the staging project', () => {
    expect(assertStagingUrl(`https://${STAGING_REF}.supabase.co/`)).toBe(
      `https://${STAGING_REF}.supabase.co`
    );
  });

  it('refuses production, other hosts and junk', () => {
    expect(() => assertStagingUrl(`https://${PRODUCTION_REF}.supabase.co`)).toThrow(/production/);
    expect(() => assertStagingUrl('https://togetherforge.net')).toThrow(/only/);
    expect(() => assertStagingUrl(`https://${STAGING_REF}.supabase.co.evil.example`)).toThrow();
    expect(() => assertStagingUrl(`http://${STAGING_REF}.supabase.co`)).toThrow();
    expect(() => assertStagingUrl('')).toThrow();
    expect(() => assertStagingUrl(undefined)).toThrow();
  });
});

describe('visitor model', () => {
  it('is deterministic and front-loaded within the ramp', () => {
    const a = buildVisitors({ visitors: 500, rampMs: 180_000, seed: 1 });
    const b = buildVisitors({ visitors: 500, rampMs: 180_000, seed: 1 });
    expect(a).toEqual(b);
    expect(a).toHaveLength(500);
    expect(a.every((v) => v.arriveAt >= 0 && v.arriveAt <= 180_000)).toBe(true);
    const firstHalf = a.filter((v) => v.arriveAt < 90_000).length;
    expect(firstHalf).toBeGreaterThan(250);
    expect(a.every((v) => v.pages.length >= 1 && v.pages.length <= 4)).toBe(true);
  });

  it('peak concurrency counts overlapping stays', () => {
    const schedule = [
      { arriveAt: 0, pages: [{ dwellMs: 100 }] },
      { arriveAt: 50, pages: [{ dwellMs: 100 }] },
      { arriveAt: 200, pages: [{ dwellMs: 10 }] },
    ];
    expect(peakConcurrent(schedule)).toBe(2);
  });
});

describe('page request mixes', () => {
  const ctx = { projectId: 'p1', projectSlug: 'tether', sampleUserIds: ['u1'], taskIds: ['t1'] };
  it('Home asks for stats unless the tab cache has them', () => {
    expect(pageRequests('home', ctx).some((r) => r.path === '/rpc/get_public_community_stats')).toBe(true);
    expect(pageRequests('home', ctx, { cachedStats: true }).some((r) => r.path === '/rpc/get_public_community_stats')).toBe(false);
  });
  it('Home reads one open question for Happening now; a cached tab reads nothing', () => {
    expect(pageRequests('home', ctx).filter((r) => r.path.startsWith('/open_questions'))).toHaveLength(1);
    expect(pageRequests('home', ctx, { cachedStats: true })).toEqual([]);
  });
  it('Get Involved has no data calls; the hub has the board calls', () => {
    expect(pageRequests('getInvolved', ctx)).toEqual([]);
    expect(pageRequests('tether', ctx).length).toBeGreaterThan(5);
    expect(pageRequests('tether', { projectSlug: 'tether' })).toHaveLength(1);
  });
});

describe('stats', () => {
  it('percentiles, summaries and the first failure', () => {
    expect(percentile([1, 2, 3, 4], 50)).toBe(2);
    expect(percentile([], 50)).toBeNull();
    const samples = [
      { name: 'a', ms: 10, status: 200, ok: true, startedAt: 0 },
      { name: 'a', ms: 30, status: 503, ok: false, startedAt: 20 },
      { name: 'b', ms: 20, status: 429, ok: false, startedAt: 10 },
    ];
    const s = summarizeSamples(samples);
    expect(s.overall.n).toBe(3);
    expect(s.per.a.errors).toBe(1);
    expect(firstFailure(samples)).toMatchObject({ name: 'b', status: 429 });
    expect(firstFailure([{ name: 'x', status: 200, ok: true, startedAt: 0 }])).toBeNull();
  });
});
