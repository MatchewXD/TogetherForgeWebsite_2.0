import { describe, it, expect } from 'vitest';
import {
  RUSH_AUTO_DEFAULTS,
  decideRushMode,
  mapRushAutoSettings,
  normalizeRushControl,
  validateRushAutoSettings,
} from '../utils/rushModeSettings';

const MIN = 60000;

describe('rushModeSettings', () => {
  it('normalizes the control, defaulting to auto', () => {
    expect(normalizeRushControl('ON')).toBe('on');
    expect(normalizeRushControl('off')).toBe('off');
    expect(normalizeRushControl('maybe')).toBe('auto');
    expect(normalizeRushControl(null)).toBe('auto');
  });

  it('maps RPC thresholds and falls back to defaults', () => {
    expect(mapRushAutoSettings({})).toEqual(RUSH_AUTO_DEFAULTS);
    expect(
      mapRushAutoSettings({
        auto_on_visitors: 800,
        auto_off_visitors: 300,
        auto_off_minutes: 45,
        auto_jump_factor: '2.5',
        auto_jump_min_visitors: 100,
      })
    ).toEqual({ onVisitors: 800, offVisitors: 300, offMinutes: 45, jumpFactor: 2.5, jumpMinVisitors: 100 });
  });

  it('validates thresholds', () => {
    expect(validateRushAutoSettings(RUSH_AUTO_DEFAULTS).ok).toBe(true);
    expect(validateRushAutoSettings({ ...RUSH_AUTO_DEFAULTS, offVisitors: 500 }).ok).toBe(false);
    expect(validateRushAutoSettings({ ...RUSH_AUTO_DEFAULTS, onVisitors: 5 }).ok).toBe(false);
    expect(validateRushAutoSettings({ ...RUSH_AUTO_DEFAULTS, offMinutes: 0 }).ok).toBe(false);
    expect(validateRushAutoSettings({ ...RUSH_AUTO_DEFAULTS, jumpFactor: 1.2 }).ok).toBe(false);
    expect(validateRushAutoSettings({ ...RUSH_AUTO_DEFAULTS, jumpFactor: 0 }).ok).toBe(true);
    expect(validateRushAutoSettings({ ...RUSH_AUTO_DEFAULTS, onVisitors: '' }).ok).toBe(false);
    const r = validateRushAutoSettings({ ...RUSH_AUTO_DEFAULTS, onVisitors: '600', jumpFactor: '2.555' });
    expect(r.value).toMatchObject({ onVisitors: 600, jumpFactor: 2.56 });
  });

  it('turns on at the threshold or on a sharp jump with a floor', () => {
    expect(decideRushMode({ active: false, visitors: 500, hourAvg: 400 }).decision).toBe('on');
    expect(decideRushMode({ active: false, visitors: 499, hourAvg: 400 }).decision).toBe(null);
    // 3x jump from a quiet hour
    expect(decideRushMode({ active: false, visitors: 200, hourAvg: 50 }).decision).toBe('on');
    // jump but under the floor (150)
    expect(decideRushMode({ active: false, visitors: 30, hourAvg: 2 }).decision).toBe(null);
    // no history: only the absolute threshold applies
    expect(decideRushMode({ active: false, visitors: 300, hourAvg: null }).decision).toBe(null);
    // jump rule off
    expect(
      decideRushMode({ active: false, visitors: 300, hourAvg: 10, settings: { jumpFactor: 0 } }).decision
    ).toBe(null);
  });

  it('turns off only after staying below the lower threshold long enough (no flapping)', () => {
    const now = 100 * MIN;
    const first = decideRushMode({ active: true, visitors: 200, hourAvg: 900, now });
    expect(first).toEqual({ decision: null, belowSince: now });
    // between the thresholds: stays on and the timer resets
    expect(decideRushMode({ active: true, visitors: 300, hourAvg: 900, belowSince: now, now: now + MIN })).toEqual({
      decision: null,
      belowSince: null,
    });
    expect(
      decideRushMode({ active: true, visitors: 200, hourAvg: 900, belowSince: now, now: now + 29 * MIN }).decision
    ).toBe(null);
    expect(
      decideRushMode({ active: true, visitors: 200, hourAvg: 900, belowSince: now, now: now + 30 * MIN }).decision
    ).toBe('off');
  });
});
