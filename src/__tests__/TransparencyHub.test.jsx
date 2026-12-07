import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../services/donationsService', () => ({
  getPublicSupportSummary: vi.fn(async () => ({
    studioTotalCents: 0,
    studioPaymentCount: 0,
    source: 'empty',
  })),
  getPublicRecentDonations: vi.fn(async () => ({ items: [], source: 'empty' })),
  getPublicMonthlySupport: vi.fn(async () => null),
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
const staffRole = vi.hoisted(() => ({
  current: { isStaff: false, userId: null, loading: false },
}));
vi.mock('../hooks/useStaffRole', () => ({
  default: () => staffRole.current,
}));
vi.mock('../components/transparency/StudioExpensesManager', () => ({
  default: () => <div>Studio expenses manager</div>,
}));
vi.mock('../components/transparency/DecisionLogsManager', () => ({
  default: () => <div>Decision logs manager</div>,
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

describe('TransparencyHub staff tools', () => {
  it('shows visitors no staff tools or staff buttons', async () => {
    staffRole.current = { isStaff: false, userId: null, loading: false };
    renderPage();
    await screen.findByText('Community support');
    expect(screen.queryByText(/Staff ·/)).not.toBeInTheDocument();
    expect(screen.queryByText('Studio expenses manager')).not.toBeInTheDocument();
    expect(screen.queryByText('Decision logs manager')).not.toBeInTheDocument();
  });

  it('keeps staff tools off the page and opens them from staff-only buttons', async () => {
    staffRole.current = { isStaff: true, userId: 'staff-1', loading: false };
    renderPage();
    await screen.findByText('Community support');
    expect(screen.queryByText('Studio expenses manager')).not.toBeInTheDocument();
    expect(screen.queryByText('Decision logs manager')).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', { name: /Staff · Published expenses/ })
    );
    expect(
      screen.getByRole('dialog', { name: 'Publish studio expenses' })
    ).toHaveTextContent('Studio expenses manager');
    fireEvent.keyDown(document, { key: 'Escape' });

    fireEvent.click(screen.getByRole('button', { name: /Staff · Decision logs/ }));
    expect(
      screen.getByRole('dialog', { name: 'Manage decision logs' })
    ).toHaveTextContent('Decision logs manager');
    staffRole.current = { isStaff: false, userId: null, loading: false };
  });
});
