import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const heartbeat = vi.fn();

vi.mock('../services/trafficService', () => ({
  recordTrafficHeartbeat: (...args) => heartbeat(...args),
}));

import TrafficBeacon from '../components/traffic/TrafficBeacon';
import {
  applyHeartbeatReply,
  resetSiteLoadModeForTests,
} from '../utils/siteLoadMode';
import { TRAFFIC_HEARTBEAT_MS, TRAFFIC_SPIKE_RECHECK_MS } from '../constants/traffic';

function renderBeacon() {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <TrafficBeacon />
    </MemoryRouter>
  );
}

describe('TrafficBeacon', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetSiteLoadModeForTests();
    heartbeat.mockReset();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('sends a pageview, then beats at the server interval', async () => {
    heartbeat.mockImplementation(async () =>
      applyHeartbeatReply({ ok: true, spike: false, beat_ms: 90_000 })
    );
    renderBeacon();
    expect(heartbeat).toHaveBeenCalledTimes(1);
    expect(heartbeat.mock.calls[0][0]).toMatchObject({ isPageview: true });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TRAFFIC_HEARTBEAT_MS);
    });
    expect(heartbeat).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(90_000 - TRAFFIC_HEARTBEAT_MS);
    });
    expect(heartbeat).toHaveBeenCalledTimes(2);
    expect(heartbeat.mock.calls[1][0]).toMatchObject({ isPageview: false });
  });

  it('in rush mode only checks back every few minutes', async () => {
    heartbeat.mockImplementation(async () =>
      applyHeartbeatReply({ ok: true, spike: true, beat_ms: 300_000 })
    );
    renderBeacon();
    expect(heartbeat).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TRAFFIC_SPIKE_RECHECK_MS - 1000);
    });
    expect(heartbeat).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(heartbeat).toHaveBeenCalledTimes(2);
  });

  it('skips the first beat when rush mode was seen moments ago', () => {
    applyHeartbeatReply({ spike: true, beat_ms: 300_000 }, Date.now());
    renderBeacon();
    expect(heartbeat).not.toHaveBeenCalled();
  });
});
