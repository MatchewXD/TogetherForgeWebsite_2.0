import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  buildHappeningNowRows,
  openTasksLabel,
  OPEN_WORK_PATH,
} from '../utils/happeningNow';

describe('openTasksLabel', () => {
  it('counts tasks ready to claim', () => {
    expect(openTasksLabel(14)).toBe('14 tasks ready to claim');
    expect(openTasksLabel(1)).toBe('1 task ready to claim');
    expect(openTasksLabel(1200)).toBe('1,200 tasks ready to claim');
  });
});

describe('buildHappeningNowRows', () => {
  it('always gives three rows in order: tasks, idea, poll or question', () => {
    const rows = buildHappeningNowRows();
    expect(rows.map((r) => r.key)).toEqual(['tasks', 'idea', 'current']);
    expect(rows.every((r) => r.to && r.title && r.label && r.meta)).toBe(true);
  });

  it('shows real data when there is some', () => {
    const rows = buildHappeningNowRows({
      openTasks: 14,
      newestIdea: { id: 'i1', title: 'Grappling hook traversal', author: 'maya' },
      ideasLoaded: true,
      current: { kind: 'poll', id: 'p1', title: 'Which biome next?' },
    });
    expect(rows[0]).toMatchObject({
      title: '14 tasks ready to claim',
      to: OPEN_WORK_PATH,
      fallback: false,
    });
    expect(rows[1]).toMatchObject({
      label: 'Newest idea',
      title: 'Grappling hook traversal',
      meta: 'by maya',
      to: '/ideas/i1',
      fallback: false,
    });
    expect(rows[2]).toMatchObject({
      kind: 'poll',
      label: 'Current poll',
      title: 'Which biome next?',
      to: '/polls/p1',
      fallback: false,
    });
  });

  it('links an open question', () => {
    const [, , row] = buildHappeningNowRows({
      current: { kind: 'question', id: 'q9', title: 'How should co-op revive work?' },
    });
    expect(row).toMatchObject({
      kind: 'question',
      label: 'Open question',
      to: '/questions/q9',
      fallback: false,
    });
  });

  it('falls back to useful links when a row has nothing to show', () => {
    const rows = buildHappeningNowRows({
      openTasks: 0,
      newestIdea: null,
      ideasLoaded: true,
      current: null,
    });
    expect(rows[0]).toMatchObject({ fallback: true, to: OPEN_WORK_PATH });
    expect(rows[0].title).not.toMatch(/\d/);
    expect(rows[1]).toMatchObject({
      fallback: true,
      title: 'Share the first idea',
      to: '/ideas/submit',
    });
    expect(rows[2]).toMatchObject({
      fallback: true,
      title: 'See the roadmap',
      to: '/projects',
    });
  });

  it('does not say "first idea" when the ideas were not loaded (failed read)', () => {
    const [, idea] = buildHappeningNowRows({ newestIdea: null, ideasLoaded: false });
    expect(idea.fallback).toBe(true);
    expect(idea.title).not.toMatch(/first/i);
    expect(idea.to).toBe('/ideas');
  });

  it('treats a missing open-task count (older SQL) as a fallback', () => {
    expect(buildHappeningNowRows({ openTasks: null })[0].fallback).toBe(true);
    expect(buildHappeningNowRows({ openTasks: undefined })[0].fallback).toBe(true);
  });

  it('encodes ids in links', () => {
    const rows = buildHappeningNowRows({
      newestIdea: { id: 'a/b', title: 'x', author: null },
    });
    expect(rows[1].to).toBe('/ideas/a%2Fb');
    expect(rows[1].meta).toBe('From the community');
  });

  it('never names a project in the fixed copy', () => {
    const fixed = [
      ...buildHappeningNowRows(),
      ...buildHappeningNowRows({ openTasks: 3, ideasLoaded: true }),
    ];
    for (const row of fixed) {
      expect(`${row.label} ${row.title} ${row.meta}`).not.toMatch(/tether/i);
    }
  });
});

describe('claimable open-task count (supabase_launch_spike.sql)', () => {
  const sql = readFileSync(
    resolve(__dirname, '../../supabase/sql/supabase_launch_spike.sql'),
    'utf8'
  );
  const fn = sql.slice(
    sql.indexOf('create or replace function public.count_claimable_public_tasks()'),
    sql.indexOf('revoke all on function public.count_claimable_public_tasks()')
  );

  it('counts only what a visitor can really claim', () => {
    expect(fn).toMatch(/coalesce\(t\.board_scope, 'public'\) = 'public'/);
    expect(fn).toMatch(/t\.archived_at is null/);
    expect(fn).toMatch(/not coalesce\(t\.staff_only, false\)/);
    expect(fn).toMatch(/t\.status = 'ToDo'/);
    expect(fn).toMatch(/t\.parent_task_id is not null/); // no epics
    expect(fn).toMatch(/c\.parent_task_id = t\.id/); // no tasks with sub-tasks
    expect(fn).toMatch(/k\.status in \('Active', 'PendingReview'\)/); // not already claimed
    expect(fn).toMatch(/task_dependencies/); // not dependency-locked
    expect(fn).toMatch(/dependency_override/);
  });

  it('is internal and feeds the cached Home stats payload', () => {
    expect(sql).toMatch(
      /revoke all on function public\.count_claimable_public_tasks\(\) from public, anon, authenticated;/
    );
    expect(sql).toMatch(/'open_tasks', v_open/);
    expect(sql).toMatch(/v_open := public\.count_claimable_public_tasks\(\);/);
  });
});
