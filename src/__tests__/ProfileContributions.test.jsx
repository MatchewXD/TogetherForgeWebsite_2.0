/**
 * Profile Contributions section (Forge #495): one list, type chips, Show more.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const mocks = vi.hoisted(() => ({ list: vi.fn() }));

vi.mock('../services/contributionsService', () => ({
  listPublicContributions: mocks.list,
}));

import ProfileContributions from '../components/profile/ProfileContributions';

const item = (key, kind, title, extra = {}) => ({
  key,
  kind,
  title,
  projectTitle: 'Tether',
  projectSlug: 'tether',
  linkPath: '/projects/tether',
  occurredAt: '2026-12-01T00:00:00Z',
  ...extra,
});

function renderSection(props = {}) {
  return render(
    <MemoryRouter>
      <ProfileContributions userId="u1" total={3} {...props} />
    </MemoryRouter>
  );
}

describe('ProfileContributions', () => {
  beforeEach(() => vi.clearAllMocks());

  it('shows every type in one list with the total', async () => {
    mocks.list.mockResolvedValue({
      items: [
        item('task-claim:1', 'task', 'Build the grapple'),
        item('idea:2', 'idea', 'Rope physics', { projectTitle: 'Ideas', projectSlug: null, linkPath: '/ideas/2' }),
        item('donation:3', 'support', 'Support gift', { linkPath: '/projects/tether' }),
      ],
      hasMore: false,
    });
    const { container } = renderSection();
    expect(await screen.findByText('Build the grapple')).toBeTruthy();
    expect(screen.getByText('Rope physics').closest('a').getAttribute('href')).toBe('/ideas/2');
    expect(screen.getByText('Support gift')).toBeTruthy();
    expect(screen.getByText('3 contributions')).toBeTruthy();
    expect(container.querySelector('#contributions')).toBeTruthy();
    expect(mocks.list).toHaveBeenCalledWith('u1', { kind: null, limit: 20, offset: 0 });
    expect(screen.queryByRole('button', { name: /show more/i })).toBeNull();
  });

  it('filters by type', async () => {
    mocks.list.mockResolvedValue({ items: [], hasMore: false });
    renderSection();
    await screen.findByText('No contributions recorded yet.');
    fireEvent.click(screen.getByRole('button', { name: 'Ideas' }));
    await waitFor(() =>
      expect(mocks.list).toHaveBeenLastCalledWith('u1', { kind: 'idea', limit: 20, offset: 0 })
    );
    expect(await screen.findByText('Nothing of this type yet.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Ideas' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('loads the next page with Show more', async () => {
    mocks.list
      .mockResolvedValueOnce({ items: [item('a', 'task', 'First page')], hasMore: true })
      .mockResolvedValueOnce({ items: [item('b', 'credit', 'Second page')], hasMore: false });
    renderSection();
    await screen.findByText('First page');
    fireEvent.click(screen.getByRole('button', { name: /show more/i }));
    expect(await screen.findByText('Second page')).toBeTruthy();
    expect(screen.getByText('First page')).toBeTruthy();
    expect(mocks.list).toHaveBeenLastCalledWith('u1', { kind: null, limit: 20, offset: 20 });
    expect(screen.queryByRole('button', { name: /show more/i })).toBeNull();
  });

  it('says so when the list cannot load', async () => {
    mocks.list.mockRejectedValue(new Error('boom'));
    renderSection({ total: null });
    expect(await screen.findByText(/could not load contributions/i)).toBeTruthy();
    expect(screen.queryByText(/contributions$/)).toBeNull();
  });
});
