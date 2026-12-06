import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../services/donationsService', () => ({
  getPublicSupportSummary: vi.fn(async () => ({
    studioTotalCents: 0,
    studioPaymentCount: 0,
    source: 'empty',
  })),
  getPublicRecentDonations: vi.fn(async () => ({ items: [], source: 'empty' })),
  getPublicStudioSupporterCount: vi.fn(async () => null),
  formatTimeAgo: () => 'just now',
  formatUsdFromCents: (c) => `$${c / 100}`,
}));
vi.mock('../services/decisionLogsService', () => ({
  listPublicDecisionLogs: vi.fn(async () => ({ items: [] })),
}));
vi.mock('../services/studioExpensesService', () => ({
  listPublicStudioExpenses: vi.fn(async () => ({ items: [] })),
  sumStudioExpenses: () => ({ totalCents: 0, byCategory: {} }),
}));
vi.mock('../hooks/useStaffRole', () => ({
  default: () => ({ isStaff: false, userId: null, loading: false }),
}));
vi.mock('../components/ui/BannerImage', () => ({ default: () => null }));

import TransparencyHub from '../pages/TransparencyHub';

function renderPage() {
  return render(
    <MemoryRouter>
      <TransparencyHub />
    </MemoryRouter>
  );
}

describe('TransparencyHub round 1', () => {
  it('uses the new intro and names the company', async () => {
    renderPage();
    expect(
      screen.getByText(/Who runs the studio, where support comes from/i)
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Together Forge LLC, based in Washington State, USA/)
    ).toBeInTheDocument();
    expect(await screen.findByText('Community support')).toBeInTheDocument();
  });

  it('lists what public reporting publishes', async () => {
    renderPage();
    expect(screen.getByText('Every expense over a set threshold.')).toBeInTheDocument();
    expect(screen.getByText('Leadership pay.')).toBeInTheDocument();
    expect(
      screen.getByText(/payment to leadership or anyone connected to them/i)
    ).toBeInTheDocument();
    expect(screen.getByText(/Quarterly studio finances/i)).toBeInTheDocument();
    await screen.findByText('Community support');
  });

  it('no longer shows the stale reinvestment reports', async () => {
    renderPage();
    await screen.findByText('Community support');
    expect(screen.queryByText(/Reinvestment reports/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/July 2026/)).not.toBeInTheDocument();
  });
});
