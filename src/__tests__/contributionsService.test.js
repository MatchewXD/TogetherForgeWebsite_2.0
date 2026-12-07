/**
 * contributionsService (Forge #495): paged list RPC, fallback before the SQL
 * is applied, stored totals.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  from: vi.fn(),
}));

vi.mock('../lib/supabase', () => ({
  supabase: { rpc: mocks.rpc, from: mocks.from },
}));

import {
  listPublicContributions,
  getContributionCounts,
  getContributionCount,
  mapContributionRow,
  mapMemorialFallbackRow,
} from '../services/contributionsService';

/** Chainable PostgREST query stub that resolves to `result`. */
function query(result) {
  const q = {};
  for (const m of ['select', 'eq', 'is', 'neq', 'in', 'order', 'range']) {
    q[m] = vi.fn(() => q);
  }
  q.maybeSingle = vi.fn(() => Promise.resolve(result));
  q.then = (resolve, reject) => Promise.resolve(result).then(resolve, reject);
  return q;
}

const rpcRow = (n) => ({
  kind: 'task',
  item_key: `task-claim:${n}`,
  title: `Task ${n}`,
  project_title: 'Tether',
  project_slug: 'tether',
  link_path: '/projects/tether',
  occurred_at: '2026-12-01T00:00:00Z',
});

describe('listPublicContributions', () => {
  beforeEach(() => vi.clearAllMocks());

  it('asks for one extra row to know if there is more', async () => {
    mocks.rpc.mockResolvedValue({
      data: Array.from({ length: 21 }, (_, i) => rpcRow(i)),
      error: null,
    });
    const page = await listPublicContributions('u1', { kind: 'task', offset: 20 });
    expect(mocks.rpc).toHaveBeenCalledWith('list_public_contributions', {
      p_user_id: 'u1',
      p_kind: 'task',
      p_limit: 21,
      p_offset: 20,
    });
    expect(page.items).toHaveLength(20);
    expect(page.hasMore).toBe(true);
    expect(page.items[0]).toMatchObject({
      key: 'task-claim:0',
      kind: 'task',
      title: 'Task 0',
      projectSlug: 'tether',
      linkPath: '/projects/tether',
    });
  });

  it('drops unknown kinds and caps the page size', async () => {
    mocks.rpc.mockResolvedValue({ data: [], error: null });
    const page = await listPublicContributions('u1', { kind: 'votes', limit: 500 });
    expect(mocks.rpc.mock.calls[0][1]).toMatchObject({ p_kind: null, p_limit: 50 });
    expect(page).toEqual({ items: [], hasMore: false });
  });

  it('returns nothing without a user', async () => {
    expect(await listPublicContributions('')).toEqual({ items: [], hasMore: false });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('reads the memorial ledger while the RPC is missing', async () => {
    mocks.rpc.mockResolvedValue({
      data: null,
      error: { code: 'PGRST202', message: 'Could not find the function' },
    });
    const q = query({
      data: [
        { id: 'a', category: 'community', subcategory: 'Feedback', source_key: 'idea:7', created_at: '2026-11-01' },
        { id: 'b', category: 'development', source_key: 'task-claim:x', projects: { title: 'Tether', slug: 'tether' } },
      ],
      error: null,
    });
    const ideas = query({ data: [{ id: 7, status: 'Proposed' }], error: null });
    mocks.from.mockImplementation((table) => (table === 'ideas' ? ideas : q));
    const page = await listPublicContributions('u1');
    expect(mocks.from).toHaveBeenCalledWith('project_contributions');
    expect(q.neq).toHaveBeenCalledWith('category', 'donations');
    expect(q.eq).toHaveBeenCalledWith('is_anonymous', false);
    expect(page.items.map((i) => i.kind)).toEqual(['idea', 'task']);
    expect(page.items[0].linkPath).toBe('/ideas/7');
    expect(page.items[1].projectSlug).toBe('tether');
  });

  it('never shows a draft idea in the fallback (Forge #535)', async () => {
    mocks.rpc.mockResolvedValue({
      data: null,
      error: { code: 'PGRST202', message: 'Could not find the function' },
    });
    const q = query({
      data: [
        { id: 'a', category: 'community', subcategory: 'Feedback', source_key: 'idea:7' },
        { id: 'b', category: 'community', subcategory: 'Feedback', source_key: 'idea:8' },
        { id: 'c', category: 'community', subcategory: 'Feedback', source_key: 'idea:9' },
        { id: 'd', category: 'development', source_key: 'task-claim:x' },
      ],
      error: null,
    });
    // 7 is a draft the viewer can read (author/staff); 8 is published;
    // 9 is not readable (someone else's draft, or deleted).
    const ideas = query({
      data: [
        { id: 7, status: 'Draft' },
        { id: 8, status: 'Proposed' },
      ],
      error: null,
    });
    mocks.from.mockImplementation((table) => (table === 'ideas' ? ideas : q));
    const page = await listPublicContributions('u1');
    expect(ideas.in).toHaveBeenCalledWith('id', ['7', '8', '9']);
    expect(page.items.map((i) => i.key)).toEqual(['idea:8', 'task-claim:x']);
  });

  it('drops every idea row when ideas cannot be checked', async () => {
    mocks.rpc.mockResolvedValue({
      data: null,
      error: { code: 'PGRST202', message: 'Could not find the function' },
    });
    const q = query({
      data: [{ id: 'a', category: 'community', subcategory: 'Feedback', source_key: 'idea:7' }],
      error: null,
    });
    const ideas = query({ data: null, error: { code: '500', message: 'boom' } });
    mocks.from.mockImplementation((table) => (table === 'ideas' ? ideas : q));
    const page = await listPublicContributions('u1');
    expect(page.items).toEqual([]);
  });

  it('throws other errors so the section can say so', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: '500', message: 'boom' } });
    await expect(listPublicContributions('u1')).rejects.toMatchObject({ message: 'boom' });
  });
});

describe('row mapping', () => {
  it('only keeps in-app links', () => {
    expect(mapContributionRow({ ...rpcRow(1), link_path: 'https://evil.example' }).linkPath).toBeNull();
    expect(mapContributionRow({ ...rpcRow(1), kind: 'weird' }).kind).toBe('credit');
  });

  it('skips fallback rows that do not count', () => {
    expect(mapMemorialFallbackRow({ id: 'd', category: 'donations' })).toBeNull();
    expect(
      mapMemorialFallbackRow({ id: 'm', category: 'marketing', source_key: 'official-media:v:u', project_title_snapshot: 'Trailer' })
    ).toMatchObject({ kind: 'media', title: 'Trailer', linkPath: '/media' });
  });
});

describe('stored totals', () => {
  beforeEach(() => vi.clearAllMocks());

  it('loads many totals in chunks', async () => {
    const ids = Array.from({ length: 150 }, (_, i) => `u${i}`);
    mocks.from.mockImplementation(() =>
      query({ data: [{ user_id: 'u1', total: 42 }], error: null })
    );
    const counts = await getContributionCounts([...ids, 'u1', '', null]);
    expect(mocks.from).toHaveBeenCalledTimes(2);
    expect(mocks.from).toHaveBeenCalledWith('profile_contribution_counts');
    expect(counts.get('u1')).toBe(42);
    expect(counts.has('u2')).toBe(false);
  });

  it('returns an empty map when the table is missing', async () => {
    mocks.from.mockReturnValue(
      query({ data: null, error: { code: '42P01', message: 'relation does not exist' } })
    );
    const counts = await getContributionCounts(['u1']);
    expect(counts.size).toBe(0);
  });

  it('reads one total (0 when no row, null when unavailable)', async () => {
    mocks.from.mockReturnValueOnce(query({ data: { total: 7 }, error: null }));
    expect(await getContributionCount('u1')).toBe(7);
    mocks.from.mockReturnValueOnce(query({ data: null, error: null }));
    expect(await getContributionCount('u1')).toBe(0);
    mocks.from.mockReturnValueOnce(
      query({ data: null, error: { code: 'PGRST205', message: 'schema cache' } })
    );
    expect(await getContributionCount('u1')).toBeNull();
    expect(await getContributionCount('')).toBeNull();
  });
});
