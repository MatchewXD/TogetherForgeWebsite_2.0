import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import FinanceDashboard from '../components/transparency/FinanceDashboard';

const summary = {
  studioTotalCents: 10000,
  studioPaymentCount: 1,
  studioMrrCents: 0,
  source: 'supabase',
};

function renderDash(props = {}) {
  return render(
    <MemoryRouter>
      <FinanceDashboard summary={summary} recentItems={[]} {...props} />
    </MemoryRouter>
  );
}

describe('FinanceDashboard published expenses', () => {
  it('keeps Total spent at $0.00 with no placeholder rows', () => {
    renderDash({ expenses: [] });
    expect(screen.getByText('Total received').closest('div')?.parentElement).toHaveTextContent(
      '$100'
    );
    expect(screen.getByText('Total spent').closest('div')?.parentElement).toHaveTextContent(
      '$0.00'
    );
    expect(
      screen.getByText(/No published expenses yet/i)
    ).toBeInTheDocument();
    expect(screen.queryByText(/placeholder/i)).not.toBeInTheDocument();
  });

  it('sums listed expenses without reducing Total received', () => {
    renderDash({
      expenses: [
        {
          id: 'e1',
          date: '2026-08-01',
          category: 'Tools & infrastructure',
          vendor: 'Acme Hosting',
          amountCents: 3000,
          description: 'Production database hosting for August.',
        },
        {
          id: 'e2',
          date: '2026-08-10',
          category: 'Community',
          vendor: 'Mod tools',
          amountCents: 500,
          description: 'Community moderation software.',
        },
      ],
    });

    const received = screen.getByText('Total received').closest('div')?.parentElement;
    const spent = screen.getByText('Total spent').closest('div')?.parentElement;
    expect(received).toHaveTextContent('$100');
    expect(spent).toHaveTextContent('$35.00');
    expect(screen.getByText('Acme Hosting')).toBeInTheDocument();
    expect(
      screen.getByText('Production database hosting for August.')
    ).toBeInTheDocument();
    expect(screen.getAllByText('$30.00').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('$5.00').length).toBeGreaterThanOrEqual(1);
  });
});

describe('FinanceDashboard community support', () => {
  const recent = [
    {
      amountCents: 2500,
      createdAt: new Date().toISOString(),
      isRecurring: true,
      isAnonymous: false,
      username: 'forgefan',
      label: 'forgefan',
    },
    {
      amountCents: 9900,
      createdAt: new Date().toISOString(),
      isRecurring: false,
      isAnonymous: true,
      username: null,
      label: 'Anonymous Supporter',
    },
  ];

  it('shows people backing the studio instead of balances', () => {
    renderDash({
      summary: {
        ...summary,
        studioTotalCents: 12400,
        studioPaymentCount: 3,
        studioSubscriberCount: 1,
        studioMrrCents: 2500,
      },
      recentItems: recent,
      supporterCount: 2,
      donationsEnabled: true,
    });

    expect(screen.queryByText(/Available to spend/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Processing fees/i)).not.toBeInTheDocument();
    expect(screen.getByText('Total raised').closest('div')?.parentElement).toHaveTextContent('$124');
    expect(screen.getByText('Supporters').closest('div')?.parentElement).toHaveTextContent('2');
    expect(
      screen.getByText('Monthly supporters').closest('div')?.parentElement
    ).toHaveTextContent('$25/mo');

    const named = screen.getByText('forgefan').closest('li');
    expect(named).toHaveTextContent('$25');
    expect(named).toHaveTextContent(/Monthly/i);

    const anon = screen.getByText('Anonymous supporter').closest('li');
    expect(anon).not.toHaveTextContent('$99');

    expect(
      screen.getByRole('link', { name: /See everyone on the Support page/i })
    ).toHaveAttribute('href', '/donate');
    expect(
      screen.getByText(
        'A share of net support is set aside for taxes and legal obligations.'
      )
    ).toBeInTheDocument();
  });

  it('falls back to a payment count when the supporter count is unknown', () => {
    renderDash({ recentItems: recent, supporterCount: null, donationsEnabled: true });
    expect(screen.queryByText('Supporters')).not.toBeInTheDocument();
    expect(screen.getByText('Contributions').closest('div')?.parentElement).toHaveTextContent('1');
  });

  it('shows at most six recent supporters', () => {
    const many = Array.from({ length: 9 }, (_, i) => ({
      amountCents: 500,
      createdAt: new Date().toISOString(),
      isRecurring: false,
      isAnonymous: false,
      username: `fan${i}`,
      label: `fan${i}`,
    }));
    renderDash({ recentItems: many, supporterCount: 9, donationsEnabled: true });
    expect(screen.getByText('fan5')).toBeInTheDocument();
    expect(screen.queryByText('fan6')).not.toBeInTheDocument();
  });

  it('shows a calm empty state when donations are switched off', () => {
    renderDash({
      summary: { studioTotalCents: 0, studioPaymentCount: 0, source: 'empty' },
      recentItems: [],
      donationsEnabled: false,
    });
    expect(
      screen.getByText('Studio support has not opened yet')
    ).toBeInTheDocument();
    expect(screen.queryByText('Total raised')).not.toBeInTheDocument();
  });

  it('shows a first-supporters empty state when donations are on', () => {
    renderDash({
      summary: { studioTotalCents: 0, studioPaymentCount: 0, source: 'empty' },
      recentItems: [],
      donationsEnabled: true,
    });
    expect(screen.getByText('No studio support yet')).toBeInTheDocument();
  });

  it('keeps past support visible with a paused note when donations are off', () => {
    renderDash({ recentItems: recent, supporterCount: 2, donationsEnabled: false });
    expect(screen.getByText('forgefan')).toBeInTheDocument();
    expect(screen.getByText(/New studio support is paused/i)).toBeInTheDocument();
  });
});
