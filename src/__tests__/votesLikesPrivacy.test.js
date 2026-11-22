/**
 * Forge #223: vote / like tables are own-row only (supabase_votes_likes_lockdown.sql).
 * Services must only read the signed-in member's own rows and take public
 * totals from count columns or aggregate-only RPCs.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const from = vi.fn();
const rpc = vi.fn();

vi.mock('../lib/supabase', () => ({
  supabase: {
    from: (...a) => from(...a),
    rpc: (...a) => rpc(...a),
    auth: {
      getUser: vi.fn(async () => ({ data: { user: null }, error: null })),
      getSession: vi.fn(async () => ({ data: { session: null }, error: null })),
    },
  },
}));

import { ideasService } from '../services/ideasService';
import { foundersThoughtsService } from '../services/foundersThoughtsService';
import { getUserLikedShowcasePostIds } from '../services/showcaseService';
import {
  assembleQuestion,
  loadSupportRows,
} from '../services/openQuestionsService';

/**
 * Chainable query builder that records filters and resolves to `result`
 * whenever it is awaited (or via maybeSingle()).
 */
function queryBuilder(result) {
  const calls = { select: null, eq: [], in: [] };
  const builder = {
    calls,
    select(cols) {
      calls.select = cols;
      return builder;
    },
    eq(col, val) {
      calls.eq.push([col, val]);
      return builder;
    },
    in(col, vals) {
      calls.in.push([col, vals]);
      return builder;
    },
    maybeSingle() {
      return Promise.resolve(result);
    },
    then(resolve, reject) {
      return Promise.resolve(result).then(resolve, reject);
    },
  };
  return builder;
}

const MISSING_RPC = {
  code: 'PGRST202',
  message: 'Could not find the function public.x in the schema cache',
};

beforeEach(() => {
  from.mockReset();
  rpc.mockReset();
});

describe('idea votes', () => {
  it('getUserVotedIdeaIds reads only the member’s own vote rows', async () => {
    const q = queryBuilder({ data: [{ idea_id: 4 }, { idea_id: 9 }], error: null });
    from.mockReturnValue(q);

    const ids = await ideasService.getUserVotedIdeaIds('user-1');

    expect(from).toHaveBeenCalledWith('votes');
    expect(q.calls.eq).toContainEqual(['user_id', 'user-1']);
    expect(ids).toEqual(['4', '9']);
  });

  it('getUserVotedIdeaIds does not query when signed out', async () => {
    expect(await ideasService.getUserVotedIdeaIds(null)).toEqual([]);
    expect(from).not.toHaveBeenCalled();
  });

  it('getIdeaVoteCount uses the delayed public column, not vote rows', async () => {
    const q = queryBuilder({ data: { votes: 23, votes_public: 20 }, error: null });
    from.mockReturnValue(q);

    expect(await ideasService.getIdeaVoteCount(5)).toBe(20);
    expect(from).toHaveBeenCalledWith('ideas');
    expect(from).not.toHaveBeenCalledWith('votes');
  });
});

describe('comment like counts', () => {
  it('uses the aggregate-only RPC', async () => {
    rpc.mockResolvedValue({
      data: [
        { comment_id: 1, likes: 3 },
        { comment_id: 2, likes: 0 },
      ],
      error: null,
    });

    const counts = await ideasService.getCommentLikeCounts([1, 2, 3]);

    expect(rpc).toHaveBeenCalledWith('get_comment_like_counts', {
      p_comment_ids: [1, 2, 3],
    });
    expect(from).not.toHaveBeenCalled();
    expect(counts).toEqual({ 1: 3 });
  });

  it('falls back to counting rows while the RPC is not deployed', async () => {
    rpc.mockResolvedValue({ data: null, error: MISSING_RPC });
    from.mockReturnValue(
      queryBuilder({
        data: [{ comment_id: 1 }, { comment_id: 1 }, { comment_id: 2 }],
        error: null,
      })
    );

    const counts = await ideasService.getCommentLikeCounts([1, 2]);

    expect(from).toHaveBeenCalledWith('comment_likes');
    expect(counts).toEqual({ 1: 2, 2: 1 });
  });

  it('returns no counts (instead of reading rows) on other RPC errors', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'denied' } });

    expect(await ideasService.getCommentLikeCounts([1])).toEqual({});
    expect(from).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('skips the call for an empty list', async () => {
    expect(await ideasService.getCommentLikeCounts([])).toEqual({});
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe('Founders Thoughts likes', () => {
  it('getLikeCount reads the denormalized count column', async () => {
    const q = queryBuilder({ data: { likes: 7 }, error: null });
    from.mockReturnValue(q);

    expect(await foundersThoughtsService.getLikeCount(3)).toBe(7);
    expect(from).toHaveBeenCalledWith('founders_thoughts');
    expect(from).not.toHaveBeenCalledWith('founders_thought_likes');
    expect(q.calls.eq).toContainEqual(['id', 3]);
  });

  it('getUserLikedThoughtIds reads only own rows', async () => {
    const q = queryBuilder({ data: [{ thought_id: 2 }], error: null });
    from.mockReturnValue(q);

    expect(await foundersThoughtsService.getUserLikedThoughtIds('user-1')).toEqual([2]);
    expect(q.calls.eq).toContainEqual(['user_id', 'user-1']);
  });
});

describe('showcase likes', () => {
  it('getUserLikedShowcasePostIds reads only own rows', async () => {
    const id = '0b9c1d2e-3f40-4a5b-8c6d-7e8f9a0b1c2d';
    const q = queryBuilder({ data: [{ post_id: id }], error: null });
    from.mockReturnValue(q);

    expect(await getUserLikedShowcasePostIds('user-1')).toEqual([id]);
    expect(from).toHaveBeenCalledWith('community_showcase_likes');
    expect(q.calls.eq).toContainEqual(['user_id', 'user-1']);
  });
});

describe('Open Question supports', () => {
  it('loads totals from the RPC and only the viewer’s own support rows', async () => {
    rpc.mockResolvedValue({
      data: [
        { reply_id: 'r1', supports: 4 },
        { reply_id: 'r2', supports: 1 },
      ],
      error: null,
    });
    const mine = queryBuilder({ data: [{ reply_id: 'r2', user_id: 'me' }], error: null });
    from.mockReturnValue(mine);

    const rows = await loadSupportRows(['r1', 'r2'], 'me');

    expect(rpc).toHaveBeenCalledWith('get_open_question_support_counts', {
      p_reply_ids: ['r1', 'r2'],
    });
    expect(from).toHaveBeenCalledWith('open_question_supports');
    expect(mine.calls.eq).toContainEqual(['user_id', 'me']);
    expect(rows).toEqual([
      { reply_id: 'r1', supports: 4 },
      { reply_id: 'r2', supports: 1 },
      { reply_id: 'r2', user_id: 'me', supports: 0 },
    ]);
  });

  it('does not read support rows for signed-out viewers', async () => {
    rpc.mockResolvedValue({ data: [{ reply_id: 'r1', supports: 2 }], error: null });

    const rows = await loadSupportRows(['r1'], null);

    expect(from).not.toHaveBeenCalled();
    expect(rows).toEqual([{ reply_id: 'r1', supports: 2 }]);
  });

  it('falls back to per-user rows while the RPC is not deployed', async () => {
    rpc.mockResolvedValue({ data: null, error: MISSING_RPC });
    from.mockReturnValue(
      queryBuilder({
        data: [
          { reply_id: 'r1', user_id: 'a' },
          { reply_id: 'r1', user_id: 'b' },
        ],
        error: null,
      })
    );

    const rows = await loadSupportRows(['r1'], 'a');
    expect(rows).toHaveLength(2);
  });

  it('assembleQuestion counts aggregate rows and marks the viewer’s support', () => {
    const question = {
      id: 'q1',
      project_id: 'p1',
      title: 'Which art style?',
      status: 'open',
      created_by: 'staff-1',
      created_at: '2026-11-01T00:00:00Z',
    };
    const replies = [
      {
        id: 'r1',
        question_id: 'q1',
        parent_id: null,
        user_id: 'u1',
        body: 'Pixel art',
        created_at: '2026-11-02T00:00:00Z',
      },
      {
        id: 'r2',
        question_id: 'q1',
        parent_id: null,
        user_id: 'u2',
        body: 'Low poly',
        created_at: '2026-11-03T00:00:00Z',
      },
    ];
    const supportRows = [
      { reply_id: 'r1', supports: 4 },
      { reply_id: 'r2', supports: 1 },
      { reply_id: 'r2', user_id: 'me', supports: 0 },
    ];

    const view = assembleQuestion(question, replies, {}, supportRows, 'me');
    const byId = Object.fromEntries(view.suggestions.map((s) => [s.id, s]));

    expect(byId.r1.supportCount).toBe(4);
    expect(byId.r2.supportCount).toBe(1);
    expect(byId.r2.supportedByMe).toBe(true);
    expect(byId.r1.supportedByMe).toBe(false);
  });
});
