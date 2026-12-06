import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const setSiteSpikeMode = vi.fn(async (on) => ({
  spikeMode: on,
  beatMs: 40000,
  activeCount: 0,
  updatedAt: null,
}));

const autoSettings = (over = {}) => ({
  spikeMode: false,
  beatMs: 40000,
  activeCount: 3,
  updatedAt: null,
  autoReady: true,
  rushControl: 'auto',
  autoActive: false,
  belowSince: null,
  alertsReady: true,
  auto: { onVisitors: 500, offVisitors: 250, offMinutes: 30, jumpFactor: 3, jumpMinVisitors: 150 },
  ...over,
});

const getSiteLoadSettings = vi.fn(async () => ({
  spikeMode: false,
  beatMs: 40000,
  activeCount: 3,
  updatedAt: null,
}));
const setSiteRushControl = vi.fn(async (mode) =>
  autoSettings({ rushControl: mode, spikeMode: mode === 'on' })
);
const setRushAutoSettings = vi.fn(async (v) => autoSettings({ auto: v }));
const listRushModeEvents = vi.fn(async () => [
  {
    id: 1,
    startedAt: '2026-12-05T20:00:00Z',
    endedAt: '2026-12-05T21:10:00Z',
    startedByAuto: true,
    endedByAuto: true,
    startVisitors: 520,
    peakVisitors: 2400,
    endVisitors: 200,
  },
]);

vi.mock('../services/trafficService', () => ({
  getSiteLoadSettings: (...args) => getSiteLoadSettings(...args),
  setSiteSpikeMode: (...args) => setSiteSpikeMode(...args),
  setSiteRushControl: (...args) => setSiteRushControl(...args),
  setRushAutoSettings: (...args) => setRushAutoSettings(...args),
  listRushModeEvents: (...args) => listRushModeEvents(...args),
  getTrafficActiveNow: vi.fn(async () => ({
    activeNow: 3,
    signedIn: 1,
    guests: 2,
  })),
  getTrafficReport: vi.fn(async () => ({
    range: '7d',
    bucket: '1 hour',
    activeNow: 3,
    uniqueVisitors: 8,
    pageviews: 21,
    signedInVisitors: 2,
    guestVisitors: 6,
    signedInPageviews: 5,
    guestPageviews: 16,
    series: [
      { t: '2026-08-01T00:00:00Z', concurrent: 1, pageviews: 2 },
      { t: '2026-08-01T01:00:00Z', concurrent: 3, pageviews: 4 },
    ],
    topPages: [
      { path: '/about', pageviews: 3 },
      { path: '/ideas', pageviews: 10 },
    ],
  })),
}));

import TrafficPanel from '../components/moderation/TrafficPanel';

describe('TrafficPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows live count, range default, and a Pages list', async () => {
    render(
      <MemoryRouter>
        <TrafficPanel />
      </MemoryRouter>
    );

    expect(await screen.findByText('Active now')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Traffic' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Pages' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '7 days' })).toBeInTheDocument();
    expect(screen.getByText('Ideas')).toBeInTheDocument();
    expect(screen.getByText('About')).toBeInTheDocument();
    expect(screen.queryByText(/@/)).not.toBeInTheDocument();
    expect(screen.queryByText(/user_id/i)).not.toBeInTheDocument();
    expect(
      screen.queryByText(/First-party counts for planning spikes/i)
    ).not.toBeInTheDocument();
  });

  it('turns rush mode on after a confirm', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(
      <MemoryRouter>
        <TrafficPanel />
      </MemoryRouter>
    );
    const button = await screen.findByRole('button', { name: 'Turn on rush mode' });
    fireEvent.click(button);
    expect(confirm).toHaveBeenCalled();
    expect(
      await screen.findByRole('button', { name: 'Turn off rush mode' })
    ).toBeInTheDocument();
    expect(setSiteSpikeMode).toHaveBeenCalledWith(true);
    confirm.mockRestore();
  });

  it('shows Auto / On / Off, logs past rushes and forces on after a confirm', async () => {
    getSiteLoadSettings.mockResolvedValueOnce(autoSettings());
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(
      <MemoryRouter>
        <TrafficPanel />
      </MemoryRouter>
    );
    const auto = await screen.findByRole('button', { name: 'Auto' });
    expect(auto).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('rush-status')).toHaveTextContent('Off (automatic)');
    expect(await screen.findByText(/peak about 2,400 visitors/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'On' }));
    expect(confirm).toHaveBeenCalled();
    expect(await screen.findByText('On (forced)')).toBeInTheDocument();
    expect(setSiteRushControl).toHaveBeenCalledWith('on');
    confirm.mockRestore();
  });

  it('refuses an off threshold above the on threshold without calling the server', async () => {
    getSiteLoadSettings.mockResolvedValueOnce(autoSettings());
    render(
      <MemoryRouter>
        <TrafficPanel />
      </MemoryRouter>
    );
    const off = await screen.findByLabelText('Turn off below (visitors)');
    fireEvent.change(off, { target: { value: '900' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save thresholds' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/must be lower/);
    expect(setRushAutoSettings).not.toHaveBeenCalled();

    fireEvent.change(off, { target: { value: '200' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save thresholds' }));
    expect(await screen.findByText('Thresholds saved.')).toBeInTheDocument();
    expect(setRushAutoSettings).toHaveBeenCalledWith(
      expect.objectContaining({ onVisitors: 500, offVisitors: 200 })
    );
  });
});
