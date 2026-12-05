import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  fetchClientErrors: vi.fn(),
  fetchClientErrorTimeline: vi.fn(),
}));

vi.mock('../services/siteErrorsService', () => mocks);

import ErrorsPanel from '../components/moderation/ErrorsPanel';

describe('ErrorsPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.fetchClientErrors.mockResolvedValue({
      rows: [
        {
          message: 'TypeError: boom',
          kind: 'error',
          occurrences: 4,
          sessions: 2,
          first_seen: new Date().toISOString(),
          last_seen: new Date().toISOString(),
        },
      ],
      missing: false,
    });
  });

  it('shows the errors-per-hour chart above the grouped list', async () => {
    const hour = new Date();
    hour.setUTCMinutes(0, 0, 0);
    mocks.fetchClientErrorTimeline.mockResolvedValue({
      rows: [{ bucket_start: hour.toISOString(), errors: 4, sessions: 2, auth_email_failures: 0 }],
      missing: false,
    });
    render(<ErrorsPanel />);
    expect(await screen.findByText('Errors per hour')).toBeTruthy();
    expect(screen.getByText('TypeError: boom')).toBeTruthy();
    expect(screen.getByText(/^4 total/)).toBeTruthy();
    // 3 day default range: 72 hourly bars plus the current hour
    expect(screen.getAllByTestId('error-timeline-bar')).toHaveLength(73);
    expect(mocks.fetchClientErrorTimeline).toHaveBeenCalledWith(72);
  });

  it('still shows the list when the timeline RPC is not installed', async () => {
    mocks.fetchClientErrorTimeline.mockResolvedValue({ rows: [], missing: true });
    render(<ErrorsPanel />);
    expect(await screen.findByText('TypeError: boom')).toBeTruthy();
    expect(screen.queryByText('Errors per hour')).toBeNull();
  });

  it('still shows the list when the timeline request fails', async () => {
    mocks.fetchClientErrorTimeline.mockRejectedValue(new Error('network'));
    render(<ErrorsPanel />);
    expect(await screen.findByText('TypeError: boom')).toBeTruthy();
    expect(screen.queryByText('Errors per hour')).toBeNull();
  });
});
