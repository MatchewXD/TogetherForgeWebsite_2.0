import { describe, it, expect } from 'vitest';
import {
  fillErrorTimeline,
  summarizeErrorTimeline,
  timelineUnit,
  truncateUtc,
} from '../utils/errorTimeline';

const NOW = Date.parse('2026-12-05T14:30:00Z');

describe('errorTimeline', () => {
  it('uses hours up to 3 days and days beyond', () => {
    expect(timelineUnit(24)).toBe('hour');
    expect(timelineUnit(72)).toBe('hour');
    expect(timelineUnit(168)).toBe('day');
  });

  it('truncates to the UTC hour and day', () => {
    expect(new Date(truncateUtc(NOW, 'hour')).toISOString()).toBe('2026-12-05T14:00:00.000Z');
    expect(new Date(truncateUtc(NOW, 'day')).toISOString()).toBe('2026-12-05T00:00:00.000Z');
  });

  it('fills quiet hours with zeros, oldest first, ending at the current hour', () => {
    const buckets = fillErrorTimeline(
      [
        { bucket_start: '2026-12-05T14:00:00+00:00', errors: '7', sessions: '3', auth_email_failures: '1' },
        { bucket_start: '2026-12-05T10:00:00Z', errors: 2, sessions: 2, auth_email_failures: 0 },
      ],
      24,
      NOW
    );
    expect(buckets).toHaveLength(25);
    expect(new Date(buckets[0].start).toISOString()).toBe('2026-12-04T14:00:00.000Z');
    expect(buckets.at(-1)).toMatchObject({ errors: 7, sessions: 3, authEmail: 1 });
    expect(buckets.at(-5).errors).toBe(2);
    expect(buckets.filter((b) => b.errors > 0)).toHaveLength(2);
  });

  it('uses day buckets for the 7 day range and ignores bad rows', () => {
    const buckets = fillErrorTimeline(
      [{ bucket_start: 'nonsense', errors: 5 }, null, { bucket_start: '2026-12-01T00:00:00Z', errors: 4 }],
      168,
      NOW
    );
    expect(buckets).toHaveLength(8);
    expect(buckets.reduce((n, b) => n + b.errors, 0)).toBe(4);
  });

  it('summarizes totals and the busiest bucket', () => {
    const s = summarizeErrorTimeline([
      { start: 1, errors: 2, sessions: 1, authEmail: 0 },
      { start: 2, errors: 9, sessions: 4, authEmail: 2 },
      { start: 3, errors: 0, sessions: 0, authEmail: 0 },
    ]);
    expect(s).toEqual({ errors: 11, authEmail: 2, peak: { start: 2, errors: 9, sessions: 4, authEmail: 2 } });
    expect(summarizeErrorTimeline([]).peak).toBeNull();
  });
});
