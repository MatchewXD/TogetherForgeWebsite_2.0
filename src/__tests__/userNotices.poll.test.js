import { describe, it, expect } from 'vitest';
import { NOTICES_POLL_MS } from '../context/UserNoticesContext';

describe('notices poll', () => {
  it('polls every 120 s (Realtime covers dashboard notices)', () => {
    expect(NOTICES_POLL_MS).toBe(120_000);
  });
});
