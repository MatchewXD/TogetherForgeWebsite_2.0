import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../lib/supabase', () => ({
  supabase: {
    from: vi.fn(),
    rpc: vi.fn(() => Promise.resolve({ data: null, error: null })),
  },
}));

import { supabase } from '../lib/supabase';
import { ideasService } from '../services/ideasService';

/** Chainable PostgREST mock; `responses` are returned by successive range() calls. */
function mockIdeasTable(responses) {
  const chains = [];
  let call = 0;
  const makeChain = () => {
    const chain = {};
    for (const name of ['select', 'or', 'in', 'eq', 'gte', 'lt', 'not', 'order']) {
      chain[name] = vi.fn(() => chain);
    }
    chain.range = vi.fn(() => {
      const res = responses[Math.min(call, responses.length - 1)];
      call += 1;
      return Promise.resolve(res);
    });
    chains.push(chain);
    return chain;
  };

  supabase.from.mockImplementation((table) => {
    if (table === 'ideas') return makeChain();
    if (table === 'comments') {
      return {
        select: () => ({
          in: () => Promise.resolve({ data: [], error: null }),
        }),
      };
    }
    if (table === 'profiles') {
      return {
        select: () => ({
          in: () => Promise.resolve({ data: [], error: null }),
        }),
      };
    }
    return { select: () => ({}) };
  });
  return chains;
}

const okPage = {
  data: [{ id: 1, user_id: 'u1', status: 'Proposed', title: 'A', votes: 3 }],
  error: null,
  count: 1,
};

describe('ideasService.getIdeasListingPage sort and filters', () => {
  beforeEach(() => {
    supabase.from.mockReset();
  });

  it('trending orders by trending_score, then newest', async () => {
    const chains = mockIdeasTable([okPage]);
    await ideasService.getIdeasListingPage({ sort: 'trending' });
    const [chain] = chains;
    expect(chain.order.mock.calls).toEqual([
      ['trending_score', { ascending: false }],
      ['created_at', { ascending: false }],
    ]);
  });

  it('votes (Most Liked) still orders by all-time votes', async () => {
    const chains = mockIdeasTable([okPage]);
    await ideasService.getIdeasListingPage({ sort: 'votes' });
    const [chain] = chains;
    expect(chain.order).toHaveBeenCalledWith('votes', {
      ascending: false,
      nullsFirst: false,
    });
    expect(chain.order).not.toHaveBeenCalledWith(
      'trending_score',
      expect.anything()
    );
  });

  it('trending falls back to newest when trending_score does not exist yet', async () => {
    const chains = mockIdeasTable([
      {
        data: null,
        error: { message: 'column ideas.trending_score does not exist' },
        count: null,
      },
      okPage,
    ]);
    const result = await ideasService.getIdeasListingPage({ sort: 'trending' });
    expect(chains).toHaveLength(2);
    expect(chains[1].order.mock.calls).toEqual([
      ['created_at', { ascending: false }],
    ]);
    expect(result.ideas).toHaveLength(1);
  });

  it('the removed Hot filter applies no vote filter', async () => {
    const chains = mockIdeasTable([okPage]);
    await ideasService.getIdeasListingPage({ statusFilter: 'Hot' });
    const [chain] = chains;
    expect(chain.gte).not.toHaveBeenCalled();
    expect(chain.lt).not.toHaveBeenCalled();
    expect(chain.eq).not.toHaveBeenCalled();
  });

  it('Promising still filters by vote range', async () => {
    const chains = mockIdeasTable([okPage]);
    await ideasService.getIdeasListingPage({ statusFilter: 'Promising' });
    const [chain] = chains;
    expect(chain.gte).toHaveBeenCalledWith('votes', expect.any(Number));
    expect(chain.lt).toHaveBeenCalledWith('votes', expect.any(Number));
  });
});
