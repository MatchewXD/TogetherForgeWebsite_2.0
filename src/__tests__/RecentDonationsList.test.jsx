import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import RecentDonationsList from '../components/support/RecentDonationsList';
import {
  NAMED_AMOUNT_WORDING_SINCE,
  canShowDonationAmount,
  supporterAmountLabel,
} from '../constants/donationAmounts';

const now = new Date().toISOString();

const items = [
  {
    amountCents: 2500,
    createdAt: now,
    isRecurring: false,
    isAnonymous: false,
    username: 'oncefan',
    label: 'oncefan',
  },
  {
    amountCents: 1000,
    createdAt: now,
    isRecurring: true,
    isAnonymous: false,
    username: 'monthlyfan',
    label: 'monthlyfan',
  },
  {
    // An older RPC may still send this; it must never render.
    amountCents: 9900,
    createdAt: now,
    isRecurring: false,
    isAnonymous: true,
    username: null,
    label: 'Anonymous Supporter',
  },
];

function renderList(props = {}) {
  return render(
    <MemoryRouter>
      <RecentDonationsList items={items} {...props} />
    </MemoryRouter>
  );
}

describe('RecentDonationsList amounts', () => {
  it('shows amounts beside named supporters, marked monthly where it recurs', () => {
    renderList({ showAmounts: true });
    expect(screen.getByText('oncefan').closest('li')).toHaveTextContent('$25');
    const monthly = screen.getByText('monthlyfan').closest('li');
    expect(monthly).toHaveTextContent('$10/mo');
    expect(monthly).toHaveTextContent(/Monthly/i);
  });

  it('never shows an amount for anonymous supporters', () => {
    renderList({ showAmounts: true });
    const anon = screen.getByText('Anonymous Supporter').closest('li');
    expect(anon).not.toHaveTextContent('$');
  });

  it('shows no amounts unless asked (Runway list)', () => {
    renderList();
    expect(screen.getByText('oncefan').closest('li')).not.toHaveTextContent('$');
  });
});

describe('supporterAmountLabel', () => {
  it('hides amounts for gifts made before the name-and-amount wording', () => {
    expect(
      supporterAmountLabel({
        amountCents: 5000,
        createdAt: '2026-08-01T00:00:00Z',
        isAnonymous: false,
        username: 'early',
      })
    ).toBeNull();
  });

  it('formats once and monthly amounts', () => {
    expect(supporterAmountLabel(items[0])).toBe('$25');
    expect(supporterAmountLabel(items[1])).toBe('$10/mo');
    expect(supporterAmountLabel(items[2])).toBeNull();
    expect(supporterAmountLabel({ ...items[0], amountCents: null })).toBeNull();
  });
});

describe('canShowDonationAmount', () => {
  it('allows named gifts from the wording date on, never anonymous ones', () => {
    expect(
      canShowDonationAmount({ isAnonymous: false, createdAt: NAMED_AMOUNT_WORDING_SINCE })
    ).toBe(true);
    expect(
      canShowDonationAmount({ isAnonymous: false, createdAt: '2026-08-18T06:13:18Z' })
    ).toBe(false);
    expect(canShowDonationAmount({ isAnonymous: true, createdAt: now })).toBe(false);
    expect(canShowDonationAmount({ isAnonymous: false, createdAt: null })).toBe(false);
    expect(canShowDonationAmount({ createdAt: now })).toBe(false);
  });
});
