import { describe, it, expect, vi, beforeEach } from 'vitest';

const queries = [];
const results = [];

function makeQuery(table) {
  const calls = [];
  const q = {
    table,
    calls,
    then(resolve, reject) {
      const next = results.shift() || { data: [], error: null };
      return Promise.resolve(next).then(resolve, reject);
    },
  };
  for (const m of ['select', 'eq', 'in', 'not', 'order', 'limit']) {
    q[m] = (...args) => {
      calls.push([m, ...args]);
      return q;
    };
  }
  queries.push(q);
  return q;
}

vi.mock('../lib/supabase', () => ({
  supabase: {
    from: (table) => makeQuery(table),
    rpc: vi.fn(() => Promise.resolve({ data: null, error: null })),
  },
}));

import {
  ideasService,
  PROJECT_IDEAS_FALLBACK_LIMIT,
} from '../services/ideasService';

describe('getIdeasForProject fallback', () => {
  beforeEach(() => {
    queries.length = 0;
    results.length = 0;
    vi.spyOn(ideasService, '_withCreators').mockImplementation(async (rows) => rows);
  });

  it('checks only recent project-linked ideas when the exact filter is empty', async () => {
    results.push(
      { data: [], error: null },
      {
        data: [
          { id: 1, project_id: 'TETHER ', status: 'Proposed' },
          { id: 2, project_id: 'other', status: 'Proposed' },
        ],
        error: null,
      }
    );
    const rows = await ideasService.getIdeasForProject('tether');
    expect(queries).toHaveLength(2);
    const fallback = queries[1].calls;
    expect(fallback).toContainEqual(['not', 'project_id', 'is', null]);
    expect(fallback).toContainEqual(['limit', PROJECT_IDEAS_FALLBACK_LIMIT]);
    expect(rows.map((r) => r.id)).toEqual([1]);
  });

  it('bounds the client fallback when the server filter errors', async () => {
    results.push(
      { data: null, error: { message: 'column project_id does not exist' } },
      { data: [{ id: 3, project_id: 'tether', status: 'Proposed' }], error: null }
    );
    const rows = await ideasService.getIdeasForProject('tether');
    expect(queries[1].calls).toContainEqual(['limit', PROJECT_IDEAS_FALLBACK_LIMIT]);
    expect(rows.map((r) => r.id)).toEqual([3]);
  });

  it('does not run a fallback when the exact filter finds ideas', async () => {
    results.push({ data: [{ id: 9, project_id: 'tether', status: 'Proposed' }], error: null });
    const rows = await ideasService.getIdeasForProject('tether');
    expect(queries).toHaveLength(1);
    expect(rows.map((r) => r.id)).toEqual([9]);
  });
});
