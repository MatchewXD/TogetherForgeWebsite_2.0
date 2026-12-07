import { describe, it, expect, vi, beforeEach } from 'vitest';

const rpc = vi.fn();
const from = vi.fn();

function profilesQuery(rows = []) {
  const result = Promise.resolve({ data: rows, error: null });
  const query = {
    select: vi.fn(() => query),
    in: vi.fn(() => result),
    or: vi.fn(() => result),
  };
  return query;
}

vi.mock('../lib/supabase', () => ({
  supabase: {
    rpc: (...args) => rpc(...args),
    from: (...args) => from(...args),
  },
}));

import {
  getPublicSupportSummary,
  getPublicStudioSupporterCount,
  getPublicRecentDonations,
  getPublicMonthlySupport,
  getPublicFundContributors,
  hydrateContributorProfiles,
  uniqueContributorsFromLocal,
  formatTimeAgo,
  formatUsdFromCents,
} from '../services/donationsService';

describe('donationsService.getPublicSupportSummary', () => {
  beforeEach(() => {
    rpc.mockReset();
    from.mockReset();
    localStorage.clear();
    from.mockImplementation(() => profilesQuery([]));
  });

  it('maps RPC payload to studio totals and MRR', async () => {
    rpc.mockResolvedValue({
      data: {
        studio_total_cents: 5000,
        studio_payment_count: 2,
        studio_mrr_cents: 1500,
        studio_subscriber_count: 1,
        runway_total_cents: 1000,
        runway_payment_count: 1,
        last_payment_at: '2026-07-15T00:00:00Z',
        currency: 'usd',
      },
      error: null,
    });

    const summary = await getPublicSupportSummary();
    expect(summary.source).toBe('supabase');
    expect(summary.studioTotalCents).toBe(5000);
    expect(summary.studioPaymentCount).toBe(2);
    expect(summary.studioMrrCents).toBe(1500);
    expect(summary.studioSubscriberCount).toBe(1);
    expect(summary.runwayTotalCents).toBe(1000);
    expect(summary.error).toBeNull();
  });

  it('falls back to localStorage when RPC fails', async () => {
    rpc.mockResolvedValue({
      data: null,
      error: { message: 'function does not exist' },
    });
    from.mockReturnValue({
      select: () =>
        Promise.resolve({ data: null, error: { message: 'rls' } }),
    });

    localStorage.setItem(
      'tf_donations',
      JSON.stringify([{ amount: 25, amountCents: 2500 }])
    );

    const summary = await getPublicSupportSummary();
    expect(summary.studioTotalCents).toBe(2500);
    expect(summary.source).toBe('local');
  });

  it('labels anonymous vs named recent supporters', async () => {
    rpc.mockResolvedValue({
      data: [
        {
          amount_cents: 500,
          created_at: new Date().toISOString(),
          is_anonymous: true,
          username: null,
          display_name: null,
        },
        {
          amount_cents: 1500,
          created_at: new Date().toISOString(),
          is_anonymous: false,
          username: 'MatchewXD',
          display_name: 'MatchewXD',
        },
      ],
      error: null,
    });
    const recent = await getPublicRecentDonations(12);
    expect(recent.items[0].label).toBe('Anonymous Supporter');
    expect(recent.items[0].isAnonymous).toBe(true);
    expect(recent.items[1].label).toBe('MatchewXD');
    expect(recent.items[1].isAnonymous).toBe(false);
  });

  it('maps recent donations RPC (amounts kept in data, labels for display)', async () => {
    rpc.mockResolvedValue({
      data: [
        {
          amount_cents: 2000,
          created_at: new Date().toISOString(),
          is_recurring: true,
          is_anonymous: true,
        },
        {
          amount_cents: 1500,
          created_at: new Date().toISOString(),
          is_recurring: false,
          is_anonymous: false,
          username: 'forge_dev',
          avatar_url: 'https://example.com/a.png',
          display_name: 'forge_dev',
        },
      ],
      error: null,
    });

    const recent = await getPublicRecentDonations(10);
    expect(recent.source).toBe('supabase');
    expect(recent.items).toHaveLength(2);
    expect(recent.items[0].label).toBe('Anonymous Supporter');
    expect(recent.items[0].isRecurring).toBe(true);
    expect(recent.items[1].username).toBe('forge_dev');
    expect(recent.items[1].avatarUrl).toBe('https://example.com/a.png');
    expect(recent.items[1].label).toBe('forge_dev');
    // Anonymous gifts never carry an amount; named ones do.
    expect(recent.items[0].amountCents).toBeNull();
    expect(recent.items[1].amountCents).toBe(1500);
  });

  it('keeps anonymous rows when the RPC already hides their amount', async () => {
    rpc.mockResolvedValue({
      data: [
        {
          amount_cents: null,
          created_at: new Date().toISOString(),
          is_recurring: false,
          is_anonymous: true,
        },
      ],
      error: null,
    });
    const recent = await getPublicRecentDonations(10);
    expect(recent.items).toHaveLength(1);
    expect(recent.items[0].isAnonymous).toBe(true);
    expect(recent.items[0].amountCents).toBeNull();
  });

  it('hides the amount of named gifts made before the name-and-amount wording', async () => {
    rpc.mockResolvedValue({
      data: [
        {
          amount_cents: 5000,
          created_at: '2026-08-10T12:00:00Z',
          is_recurring: false,
          is_anonymous: false,
          username: 'early_fan',
          display_name: 'early_fan',
        },
      ],
      error: null,
    });
    const recent = await getPublicRecentDonations(10);
    expect(recent.items).toHaveLength(1);
    expect(recent.items[0].username).toBe('early_fan');
    expect(recent.items[0].amountCents).toBeNull();
  });

  it('drops the amount of anonymous gifts recorded on this device', async () => {
    rpc.mockResolvedValue({ data: [], error: null });
    localStorage.setItem(
      'tf_donations',
      JSON.stringify([
        { amountCents: 2500, timestamp: new Date().toISOString(), isAnonymous: true },
        {
          amountCents: 1000,
          timestamp: new Date().toISOString(),
          isAnonymous: false,
          username: 'me_named',
        },
      ])
    );
    const recent = await getPublicRecentDonations(10);
    expect(recent.source).toBe('local');
    expect(recent.items[0].amountCents).toBeNull();
    expect(recent.items[1].amountCents).toBe(1000);
  });
});

describe('getPublicMonthlySupport', () => {
  beforeEach(() => {
    rpc.mockReset();
  });

  it('returns monthly totals in dollars, oldest first', async () => {
    rpc.mockResolvedValue({
      data: [
        { month: '2026-11', amount_cents: 4500 },
        { month: '2026-10', amount_cents: 1000 },
      ],
      error: null,
    });
    const values = await getPublicMonthlySupport({ months: 99 });
    expect(rpc).toHaveBeenCalledWith('get_public_monthly_support', {
      p_fund_type: 'studio',
      p_months: 12,
    });
    expect(values).toEqual([10, 45]);
  });

  it('returns null when the RPC is not deployed', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'missing' } });
    expect(await getPublicMonthlySupport()).toBeNull();
  });
});

describe('getPublicStudioSupporterCount', () => {
  beforeEach(() => {
    rpc.mockReset();
  });

  it('returns the unique supporter count from the RPC', async () => {
    rpc.mockResolvedValue({ data: 7, error: null });
    await expect(getPublicStudioSupporterCount()).resolves.toBe(7);
    expect(rpc).toHaveBeenCalledWith('get_public_studio_supporter_count');
  });

  it('returns null when the RPC is missing or fails', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'not found' } });
    await expect(getPublicStudioSupporterCount()).resolves.toBeNull();
    rpc.mockRejectedValue(new Error('network'));
    await expect(getPublicStudioSupporterCount()).resolves.toBeNull();
  });
});

describe('donationsService format helpers', () => {
  it('formatUsdFromCents', () => {
    expect(formatUsdFromCents(500)).toMatch(/\$5/);
  });

  it('formatTimeAgo for recent', () => {
    const now = new Date().toISOString();
    expect(formatTimeAgo(now)).toMatch(/Just now|minute|hour/i);
  });
});

describe('uniqueContributorsFromLocal', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('dedupes named supporters and skips anonymous', () => {
    localStorage.setItem(
      'tf_runway_donations',
      JSON.stringify([
        { username: 'alice', isAnonymous: false, timestamp: '2026-01-01' },
        { username: 'Alice', isAnonymous: false, timestamp: '2026-02-01' },
        { username: 'bob', isAnonymous: true },
        { isAnonymous: true },
        { username: 'cara', isAnonymous: false },
      ])
    );
    const items = uniqueContributorsFromLocal('runway');
    expect(items.map((p) => p.username)).toEqual(['alice', 'cara']);
  });

  it('does not mix runway and studio ledgers', () => {
    localStorage.setItem(
      'tf_donations',
      JSON.stringify([{ username: 'studio_only', isAnonymous: false }])
    );
    expect(uniqueContributorsFromLocal('runway')).toEqual([]);
    expect(uniqueContributorsFromLocal('studio')[0].username).toBe(
      'studio_only'
    );
  });
});

describe('hydrateContributorProfiles', () => {
  beforeEach(() => {
    from.mockReset();
  });

  it('overlays live avatar and pinned badge onto a Ko-fi name-only row', async () => {
    from.mockImplementation(() =>
      profilesQuery([
        {
          id: 'u1',
          username: 'MatchewXD',
          avatar_url: 'https://cdn.example/avatar.jpg',
          pinned_badge_key: 'status_active_subscriber',
        },
      ])
    );
    const out = await hydrateContributorProfiles([
      {
        username: null,
        displayName: 'MatchewXD',
        avatarUrl: null,
        pinnedBadgeKey: null,
      },
    ]);
    expect(out[0].username).toBe('MatchewXD');
    expect(out[0].avatarUrl).toBe('https://cdn.example/avatar.jpg');
    expect(out[0].pinnedBadgeKey).toBe('status_active_subscriber');
  });

  it('replaces a stale snapshot with the current profile avatar and badge', async () => {
    from.mockImplementation(() =>
      profilesQuery([
        {
          id: 'u1',
          username: 'alice',
          avatar_url: 'https://cdn.example/new.png',
          pinned_badge_key: 'donor_gold',
        },
      ])
    );
    const out = await hydrateContributorProfiles([
      {
        userId: 'u1',
        username: 'alice',
        displayName: 'alice',
        avatarUrl: 'https://cdn.example/old.png',
        pinnedBadgeKey: null,
      },
    ]);
    expect(out[0].avatarUrl).toBe('https://cdn.example/new.png');
    expect(out[0].pinnedBadgeKey).toBe('donor_gold');
  });
});

describe('getPublicFundContributors', () => {
  beforeEach(() => {
    rpc.mockReset();
    from.mockReset();
    from.mockImplementation(() => profilesQuery([]));
  });

  it('hydrates RPC rows from live profiles', async () => {
    rpc.mockResolvedValue({
      data: [
        {
          display_name: 'MatchewXD',
          username: null,
          avatar_url: null,
          pinned_badge_key: null,
        },
      ],
      error: null,
    });
    from.mockImplementation(() =>
      profilesQuery([
        {
          id: 'u1',
          username: 'MatchewXD',
          avatar_url: 'https://cdn.example/live.jpg',
          pinned_badge_key: 'status_active_subscriber',
        },
      ])
    );
    const res = await getPublicFundContributors('runway');
    expect(res.source).toBe('supabase');
    expect(res.items[0].avatarUrl).toBe('https://cdn.example/live.jpg');
    expect(res.items[0].pinnedBadgeKey).toBe('status_active_subscriber');
    expect(res.items[0].username).toBe('MatchewXD');
  });
});

describe('hydrateContributorProfiles', () => {
  beforeEach(() => {
    from.mockReset();
  });

  it('overlays live avatar and pinned badge onto a Ko-fi name-only row', async () => {
    from.mockImplementation(() =>
      profilesQuery([
        {
          id: 'u1',
          username: 'MatchewXD',
          avatar_url: 'https://cdn.example/avatar.jpg',
          pinned_badge_key: 'status_active_subscriber',
        },
      ])
    );
    const out = await hydrateContributorProfiles([
      {
        username: null,
        displayName: 'MatchewXD',
        avatarUrl: null,
        pinnedBadgeKey: null,
      },
    ]);
    expect(out[0].username).toBe('MatchewXD');
    expect(out[0].avatarUrl).toBe('https://cdn.example/avatar.jpg');
    expect(out[0].pinnedBadgeKey).toBe('status_active_subscriber');
  });

  it('replaces a stale snapshot with the current profile avatar and badge', async () => {
    from.mockImplementation(() =>
      profilesQuery([
        {
          id: 'u1',
          username: 'alice',
          avatar_url: 'https://cdn.example/new.png',
          pinned_badge_key: 'donor_gold',
        },
      ])
    );
    const out = await hydrateContributorProfiles([
      {
        userId: 'u1',
        username: 'alice',
        displayName: 'alice',
        avatarUrl: 'https://cdn.example/old.png',
        pinnedBadgeKey: null,
      },
    ]);
    expect(out[0].avatarUrl).toBe('https://cdn.example/new.png');
    expect(out[0].pinnedBadgeKey).toBe('donor_gold');
  });
});

describe('getPublicFundContributors', () => {
  beforeEach(() => {
    rpc.mockReset();
    from.mockReset();
    from.mockImplementation(() => profilesQuery([]));
  });

  it('hydrates RPC rows from live profiles', async () => {
    rpc.mockResolvedValue({
      data: [
        {
          display_name: 'MatchewXD',
          username: null,
          avatar_url: null,
          pinned_badge_key: null,
        },
      ],
      error: null,
    });
    from.mockImplementation(() =>
      profilesQuery([
        {
          id: 'u1',
          username: 'MatchewXD',
          avatar_url: 'https://cdn.example/live.jpg',
          pinned_badge_key: 'status_active_subscriber',
        },
      ])
    );
    const res = await getPublicFundContributors('runway');
    expect(res.source).toBe('supabase');
    expect(res.items[0].avatarUrl).toBe('https://cdn.example/live.jpg');
    expect(res.items[0].pinnedBadgeKey).toBe('status_active_subscriber');
    expect(res.items[0].username).toBe('MatchewXD');
  });
});
