import { describe, it, expect, vi, beforeEach } from 'vitest';

const rpc = vi.fn();
const from = vi.fn();

vi.mock('../lib/supabase', () => ({
  supabase: {
    rpc: (...args) => rpc(...args),
    from: (...args) => from(...args),
  },
}));

vi.mock('../services/donationsService', () => ({
  getPublicFundContributors: vi.fn(async () => ({ items: [] })),
  uniqueContributorsFromLocal: vi.fn(() => []),
}));

import {
  assembleHomeActivity,
  getHomeCommunityStats,
  getHomeFeed,
  HOME_STATS_CACHE_MS,
  parseOpenTasks,
  pickCurrentPoll,
  pickNewestIdea,
  pickOpenQuestion,
  resetHomeFeedCacheForTests,
  resetHomeStatsCacheForTests,
} from '../services/communityStatsService';
import {
  getPublicFundContributors,
  uniqueContributorsFromLocal,
} from '../services/donationsService';

describe('getHomeCommunityStats', () => {
  beforeEach(() => {
    resetHomeStatsCacheForTests();
    rpc.mockReset();
    from.mockReset();
    getPublicFundContributors.mockReset();
    uniqueContributorsFromLocal.mockReset();
    getPublicFundContributors.mockResolvedValue({ items: [] });
    uniqueContributorsFromLocal.mockReturnValue([]);
  });

  it('reuses a server answer for 60 s, then asks again', async () => {
    rpc.mockResolvedValue({
      data: { members: 5, ideas_submitted: 1, supporters: 0, tasks_completed: 0 },
      error: null,
    });
    const t0 = 1_000_000;
    await getHomeCommunityStats({ now: t0 });
    await getHomeCommunityStats({ now: t0 + HOME_STATS_CACHE_MS - 1 });
    expect(rpc).toHaveBeenCalledTimes(1);
    await getHomeCommunityStats({ now: t0 + HOME_STATS_CACHE_MS });
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it('maps the public community stats RPC', async () => {
    rpc.mockResolvedValue({
      data: {
        members: 12,
        ideas_submitted: 9,
        supporters: 3,
        tasks_completed: 6,
      },
      error: null,
    });

    const stats = await getHomeCommunityStats();
    expect(rpc).toHaveBeenCalledWith('get_public_community_stats');
    expect(stats).toMatchObject({
      members: 12,
      ideasSubmitted: 9,
      supporters: 3,
      tasksCompleted: 6,
      openTasks: null,
      source: 'supabase',
    });
  });

  it('passes the claimable open-task count through when the server sends it', async () => {
    rpc.mockResolvedValue({
      data: { members: 2, ideas_submitted: 0, supporters: 0, tasks_completed: 0, open_tasks: 14 },
      error: null,
    });
    const stats = await getHomeCommunityStats();
    expect(stats.openTasks).toBe(14);
  });

  it('falls back to table counts and unique public supporters', async () => {
    rpc.mockResolvedValue({
      data: null,
      error: { message: 'function does not exist' },
    });

    const countResult = (n) => ({
      select: () => Promise.resolve({ count: n, error: null }),
    });

    from.mockImplementation((table) => {
      if (table === 'profiles') return countResult(11);
      if (table === 'ideas') {
        return {
          select: (_cols, opts) => {
            if (opts?.count === 'exact') {
              return {
                neq: () => Promise.resolve({ count: 8, error: null }),
              };
            }
            return Promise.resolve({ data: [], error: null });
          },
        };
      }
      if (table === 'tasks') {
        return {
          select: () => ({
            eq: () => Promise.resolve({ count: 4, error: null }),
          }),
        };
      }
      return countResult(0);
    });

    getPublicFundContributors.mockImplementation(async (fund) => ({
      items:
        fund === 'studio'
          ? [{ username: 'maya' }]
          : [{ username: 'maya' }, { username: 'rex' }],
    }));

    const stats = await getHomeCommunityStats();
    expect(stats.source).toBe('fallback');
    expect(stats.members).toBe(11);
    expect(stats.ideasSubmitted).toBe(8);
    expect(stats.supporters).toBe(2);
    expect(stats.tasksCompleted).toBe(4);
    expect(stats.openTasks).toBeNull();
  });
});

describe('parseOpenTasks', () => {
  it('keeps real counts and turns anything else into null', () => {
    expect(parseOpenTasks(14)).toBe(14);
    expect(parseOpenTasks('3')).toBe(3);
    expect(parseOpenTasks(0)).toBe(0);
    expect(parseOpenTasks(null)).toBeNull();
    expect(parseOpenTasks(undefined)).toBeNull();
    expect(parseOpenTasks('nope')).toBeNull();
    expect(parseOpenTasks(-1)).toBeNull();
  });
});

describe('Happening now pickers', () => {
  const now = Date.parse('2026-12-07T12:00:00Z');

  it('picks the newest published idea with its author, never a draft', () => {
    const idea = pickNewestIdea(
      [
        { id: 'old', title: 'Old', user_id: 'u1', created_at: '2026-12-01T00:00:00Z', status: 'Proposed' },
        { id: 'draft', title: 'Secret', user_id: 'u2', created_at: '2026-12-07T00:00:00Z', status: 'draft' },
        { id: 'new', title: '  Grapple  ', user_id: 'u1', created_at: '2026-12-06T00:00:00Z', status: null },
      ],
      { u1: { username: 'maya' } }
    );
    expect(idea).toEqual({ id: 'new', title: 'Grapple', author: 'maya' });
    expect(pickNewestIdea([], {})).toBeNull();
    expect(pickNewestIdea([{ id: 'x', title: '', user_id: 'gone' }], {})).toEqual({
      id: 'x',
      title: 'Untitled idea',
      author: null,
    });
  });

  it('picks a live poll that has not closed', () => {
    expect(
      pickCurrentPoll(
        [
          { id: 'closed', title: 'A', status: 'live', closes_at: '2026-12-06T00:00:00Z' },
          { id: 'draft', title: 'B', status: 'draft' },
          { id: 'live', title: 'C', status: 'live', closes_at: '2026-12-08T00:00:00Z' },
        ],
        now
      )
    ).toEqual({ kind: 'poll', id: 'live', title: 'C' });
    expect(pickCurrentPoll([], now)).toBeNull();
  });

  it('picks an open question still taking answers', () => {
    expect(
      pickOpenQuestion(
        [
          { id: 'over', title: 'A', status: 'open', closes_at: '2026-12-01T00:00:00Z' },
          { id: 'shut', title: 'B', status: 'closed' },
          { id: 'q', title: 'C', status: 'open', closes_at: null },
        ],
        now
      )
    ).toEqual({ kind: 'question', id: 'q', title: 'C' });
  });
});

describe('getHomeFeed', () => {
  // Chainable PostgREST stand-in: every filter returns the builder, awaiting
  // it gives the table's canned result.
  function table(result) {
    const builder = {};
    for (const m of ['select', 'in', 'eq', 'neq', 'order', 'limit']) {
      builder[m] = vi.fn(() => builder);
    }
    builder.then = (resolve, reject) => Promise.resolve(result).then(resolve, reject);
    return builder;
  }

  const results = {
    activity_log: { data: [], error: null },
    ideas: {
      data: [{ id: 'i1', title: 'Grapple', user_id: 'u1', created_at: '2026-12-06T00:00:00Z', status: 'Proposed' }],
      error: null,
    },
    profiles: { data: [{ id: 'u1', username: 'maya' }], error: null },
    tasks: { data: [], error: null },
    polls: { data: [{ id: 'p1', title: 'Which biome?', status: 'live', closes_at: null }], error: null },
    open_questions: { data: [{ id: 'q1', title: 'Revive rules?', status: 'open' }], error: null },
  };

  beforeEach(() => {
    resetHomeFeedCacheForTests();
    from.mockReset();
    from.mockImplementation((name) => table(results[name] || { data: [], error: null }));
  });

  const tablesRead = () => from.mock.calls.map(([name]) => name);

  it('gives activity, the newest idea and the live poll', async () => {
    const feed = await getHomeFeed({ pollsEnabled: true, now: 1_000 });
    expect(feed.newestIdea).toEqual({ id: 'i1', title: 'Grapple', author: 'maya' });
    expect(feed.ideasLoaded).toBe(true);
    expect(feed.current).toEqual({ kind: 'poll', id: 'p1', title: 'Which biome?' });
    expect(tablesRead()).not.toContain('open_questions');
  });

  it('skips polls when they are switched off and shows an open question', async () => {
    const feed = await getHomeFeed({ pollsEnabled: false, now: 1_000 });
    expect(feed.current).toEqual({ kind: 'question', id: 'q1', title: 'Revive rules?' });
    expect(tablesRead()).not.toContain('polls');
  });

  it('keeps one copy per tab for 60 s', async () => {
    await getHomeFeed({ now: 1_000 });
    const calls = from.mock.calls.length;
    await getHomeFeed({ now: 1_000 + HOME_STATS_CACHE_MS - 1 });
    expect(from.mock.calls.length).toBe(calls);
    await getHomeFeed({ now: 1_000 + HOME_STATS_CACHE_MS });
    expect(from.mock.calls.length).toBeGreaterThan(calls);
  });

  it('makes no poll or question read in rush mode, and does not cache that answer', async () => {
    const feed = await getHomeFeed({ pollsEnabled: true, spike: true, now: 1_000 });
    expect(feed.current).toBeNull();
    expect(tablesRead()).not.toContain('polls');
    expect(tablesRead()).not.toContain('open_questions');
    from.mockClear();
    await getHomeFeed({ pollsEnabled: true, now: 2_000 });
    expect(tablesRead()).toContain('polls');
  });

  it('fails open when every read errors', async () => {
    from.mockImplementation(() => table({ data: null, error: { message: 'boom' } }));
    const feed = await getHomeFeed({ pollsEnabled: true, now: 1_000 });
    expect(feed).toEqual({ activity: [], newestIdea: null, ideasLoaded: false, current: null });
  });
});

describe('assembleHomeActivity', () => {
  it('merges public claims and published ideas, newest first', () => {
    const items = assembleHomeActivity({
      taskRows: [
        {
          id: 'a1',
          action: 'claimed',
          target_id: 't1',
          target_title: 'Tether art pass',
          created_at: '2026-08-20T12:00:00Z',
          profiles: { username: 'maya' },
        },
        {
          id: 'a2',
          action: 'auto_released',
          target_id: 't1',
          target_title: 'Tether art pass',
          created_at: '2026-08-21T12:00:00Z',
          profiles: { username: 'maya' },
        },
      ],
      taskMetaById: new Map([['t1', { boardScope: 'public', staffOnly: false }]]),
      ideaRows: [
        {
          id: 'i1',
          title: 'Co-op lanterns',
          user_id: 'u2',
          created_at: '2026-08-22T12:00:00Z',
          status: 'Open',
        },
        {
          id: 'i2',
          title: 'Hidden draft',
          user_id: 'u2',
          created_at: '2026-08-23T12:00:00Z',
          status: 'Draft',
        },
      ],
      profileMap: { u2: { username: 'rex' } },
      limit: 6,
    });
    expect(items.map((i) => i.id)).toEqual(['idea-i1', 'a1']);
    expect(items[0].action).toBe('submitted an idea');
    expect(items[0].target).toBe('Co-op lanterns');
    expect(items[1].action).toBe('claimed');
    expect(items.every((i) => i.user !== 'Alex R.')).toBe(true);
  });

  it('credits an accepted task suggestion as a useful task', () => {
    const items = assembleHomeActivity({
      taskRows: [
        {
          id: 'sug1',
          action: 'suggested_task',
          target_id: 'suggestion-1',
          target_title: 'Pickup and carry',
          created_at: '2026-09-08T12:00:00Z',
          profiles: { username: 'sam' },
        },
      ],
      taskMetaById: new Map(),
      ideaRows: [],
      profileMap: {},
      limit: 6,
    });
    expect(items).toHaveLength(1);
    expect(items[0].action).toBe('suggested a useful task');
    expect(items[0].target).toBe('Pickup and carry');
    expect(items[0].user).toBe('sam');
  });

  it('drops staging and staff-only tasks', () => {
    const items = assembleHomeActivity({
      taskRows: [
        {
          id: 'pub',
          action: 'completed',
          target_id: 't-public',
          target_title: 'Public task',
          created_at: '2026-08-20T12:00:00Z',
          profiles: { username: 'maya' },
        },
        {
          id: 'stg',
          action: 'completed',
          target_id: 't-staging',
          target_title: 'Staging task',
          created_at: '2026-08-21T12:00:00Z',
          profiles: { username: 'maya' },
        },
        {
          id: 'staff',
          action: 'claimed',
          target_id: 't-staff',
          target_title: 'Staff only',
          created_at: '2026-08-22T12:00:00Z',
          profiles: { username: 'maya' },
        },
        {
          id: 'arch',
          action: 'completed',
          target_id: 't-archived',
          target_title: 'Legacy demo',
          created_at: '2026-08-23T12:00:00Z',
          profiles: { username: 'maya' },
        },
      ],
      taskMetaById: new Map([
        ['t-public', { boardScope: 'public', staffOnly: false }],
        ['t-staging', { boardScope: 'staging', staffOnly: false }],
        ['t-staff', { boardScope: 'public', staffOnly: true }],
        ['t-archived', { boardScope: 'public', staffOnly: false, archived: true }],
      ]),
    });
    expect(items.map((i) => i.id)).toEqual(['pub']);
  });
});
