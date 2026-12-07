/**
 * All Contributors shows each person's stored total (Forge #495) and links
 * the name and the number to the profile Contributions section.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const mocks = vi.hoisted(() => ({ grouped: vi.fn(), counts: vi.fn() }));

vi.mock('../services/contributorsService', () => ({
  listAllContributorsGrouped: mocks.grouped,
}));
vi.mock('../services/contributionsService', () => ({
  getContributionCounts: mocks.counts,
}));
vi.mock('../data/demoAllContributors', () => ({
  isDemoContributorsEnabled: () => false,
}));

import AllContributors from '../pages/AllContributors';

const empty = {
  projectContributors: [],
  donors: [],
  communityModeration: [],
  ideasFeedback: [],
  contentShowcase: [],
  otherSkills: [],
};

describe('AllContributors totals', () => {
  beforeEach(() => vi.clearAllMocks());

  it('shows the total and links to #contributions', async () => {
    mocks.grouped.mockResolvedValue({
      ...empty,
      projectContributors: [
        { userId: 'u1', username: 'ada', displayName: 'ada', contexts: ['Tether'] },
        { userId: 'u2', username: 'bo', displayName: 'bo', contexts: [] },
      ],
      totalPeople: 2,
    });
    mocks.counts.mockResolvedValue(new Map([['u1', 42]]));

    render(
      <MemoryRouter>
        <AllContributors />
      </MemoryRouter>
    );

    const count = await screen.findByText('42 contributions');
    expect(count.closest('a').getAttribute('href')).toBe('/u/ada#contributions');
    expect(screen.getByText('ada').closest('a').getAttribute('href')).toBe(
      '/u/ada#contributions'
    );
    expect(mocks.counts).toHaveBeenCalledWith(['u1', 'u2']);
    // No stored total yet: no number shown
    expect(screen.queryByText(/0 contributions/)).toBeNull();
  });
});
