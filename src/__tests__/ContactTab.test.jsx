/**
 * Moderator Contact tab (Forge #422): unhandled first, mark handled.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  setHandled: vi.fn(),
}));

vi.mock('../services/contactService', async (importOriginal) => ({
  ...(await importOriginal()),
  listContactMessages: mocks.list,
  setContactMessageHandled: mocks.setHandled,
}));

import ContactTab from '../pages/moderator/ContactTab';

const rows = [
  { id: 'new', name: 'Newest', email: 'n@x.io', message: 'Fresh question', emailed: true, createdAt: '2026-12-03T10:00:00Z', handledAt: null },
  { id: 'old', name: 'Older', email: 'o@x.io', message: 'Old question', emailed: false, createdAt: '2026-12-01T10:00:00Z', handledAt: null },
  { id: 'done', name: 'Done', email: 'd@x.io', message: 'Answered', emailed: true, createdAt: '2026-12-03T12:00:00Z', handledAt: '2026-12-03T13:00:00Z' },
];

describe('ContactTab', () => {
  beforeEach(() => vi.clearAllMocks());

  it('lists messages and marks one handled', async () => {
    mocks.list.mockResolvedValue(rows);
    mocks.setHandled.mockResolvedValue({ ...rows[0], handledAt: '2026-12-03T14:00:00Z' });
    render(<ContactTab />);

    expect(await screen.findByText('Fresh question')).toBeTruthy();
    expect(screen.getByText(/2 unhandled · 3 total/)).toBeTruthy();
    expect(screen.getByText('Not emailed')).toBeTruthy();

    const items = screen.getAllByRole('listitem');
    fireEvent.click(within(items[0]).getByRole('button', { name: /mark handled/i }));
    expect(mocks.setHandled).toHaveBeenCalledWith('new', true);
    expect(await screen.findByText(/1 unhandled · 3 total/)).toBeTruthy();
    // Handled message moves below the remaining unhandled one
    const after = screen.getAllByRole('listitem');
    expect(within(after[0]).getByText('Old question')).toBeTruthy();
  });

  it('shows a setup hint when the table is missing', async () => {
    const err = new Error('missing');
    err.code = 'MISSING_TABLE';
    mocks.list.mockRejectedValue(err);
    render(<ContactTab />);
    expect(await screen.findByText(/supabase_contact_messages\.sql/)).toBeTruthy();
  });
});
