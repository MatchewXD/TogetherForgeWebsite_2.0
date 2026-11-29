import { describe, it, expect } from 'vitest';
import {
  assertReadOnlySql,
  parseCliJson,
  wrapReadOnly,
} from '../../scripts/lib/supabaseCli.mjs';
import {
  boardToJson,
  buildBoard,
  buildShortIds,
  countItems,
  findGaps,
  findStaffOnlyCandidates,
  renderBoardMarkdown,
  splitBoards,
  staffOnlyReasons,
} from '../../scripts/lib/taskboardExport.mjs';
import {
  deterministicUuid,
  generateSql,
  indexExport,
  referencedExistingIds,
  resolveChangeList,
  sqlString,
  summarizeChanges,
} from '../../scripts/lib/taskboardChanges.mjs';

const G = 'aaaaaaaa-0000-4000-8000-000000000001';
const T = 'bbbbbbbb-0000-4000-8000-000000000002';
const S = 'cccccccc-0000-4000-8000-000000000003';
const A = 'dddddddd-0000-4000-8000-000000000004';
const X = 'eeeeeeee-0000-4000-8000-000000000005';

const tasks = [
  { id: G, parent_task_id: null, title: 'Tether-1 Group', description: 'Group desc', category: 'Code', difficulty: 'Medium', estimated_effort: 'Medium', status: 'ToDo', staff_only: false, board_scope: 'public', sort_order: 0, created_at: '2026-01-01' },
  { id: T, parent_task_id: G, title: 'Tether-1.1 Task', description: 'Line one\nLine two', category: 'Art', difficulty: 'Easy', estimated_effort: 'Small', status: 'Completed', staff_only: true, board_scope: 'public', sort_order: 1, created_at: '2026-01-02' },
  { id: S, parent_task_id: T, title: 'Tether-1.1.1 Sub', description: '', category: 'Code', difficulty: 'Easy', estimated_effort: 'Small', status: 'ToDo', staff_only: false, board_scope: 'public', sort_order: 0, created_at: '2026-01-03' },
  { id: A, parent_task_id: null, title: 'Old card', description: 'x', status: 'ToDo', board_scope: 'public', archived_at: '2026-02-01', created_at: '2026-01-04' },
  { id: X, parent_task_id: null, title: 'Prep', description: '', status: 'ToDo', board_scope: 'staging', created_at: '2026-01-05' },
];

function makeBoard() {
  return buildBoard({
    tasks,
    deps: [{ task_id: S, blocks_on_task_id: T }],
    claims: [{ task_id: S, status: 'Active', claimed_at: '2026-03-01', username: 'vol1' }],
  });
}

describe('supabaseCli read-only guard', () => {
  it('accepts a single SELECT or WITH', () => {
    expect(() => assertReadOnlySql('select id from public.tasks')).not.toThrow();
    expect(() => assertReadOnlySql('with x as (select 1) select * from x;')).not.toThrow();
    expect(() => assertReadOnlySql("select 'delete from tasks' as label, updated_at from t")).not.toThrow();
  });

  it('refuses writes and multiple statements', () => {
    expect(() => assertReadOnlySql('delete from public.tasks')).toThrow();
    expect(() => assertReadOnlySql('select 1; delete from public.tasks')).toThrow();
    expect(() => assertReadOnlySql('with d as (delete from t returning *) select * from d')).toThrow(/delete/);
    expect(() => assertReadOnlySql('select 1 /* ok */ ; update t set a = 1')).toThrow();
    expect(() => assertReadOnlySql('')).toThrow();
  });

  it('wraps queries in a read-only transaction', () => {
    expect(wrapReadOnly('select 1;')).toBe('begin transaction read only;\nselect 1;\ncommit;\n');
  });

  it('parses CLI JSON after a status line', () => {
    expect(parseCliJson('Initialising login role...\n{"rows":[{"a":1}]}').rows).toEqual([{ a: 1 }]);
  });
});

describe('taskboard export', () => {
  it('builds unique short ids of at least 8 chars', () => {
    const ids = buildShortIds(['abcdef12-0000', 'abcdef12-1111', '12345678-9999']);
    expect(ids.get('12345678-9999')).toBe('12345678');
    expect(ids.get('abcdef12-0000')).not.toBe(ids.get('abcdef12-1111'));
    expect(ids.get('abcdef12-0000').length).toBeGreaterThan(8);
  });

  it('nests items, links deps and claims, and splits boards', () => {
    const board = makeBoard();
    const boards = splitBoards(board.roots);
    expect(boards.public.map((g) => g.title)).toEqual(['Tether-1 Group']);
    expect(boards.staging.map((g) => g.title)).toEqual(['Prep']);
    expect(boards.archived.map((g) => g.title)).toEqual(['Old card']);
    const sub = board.byId.get(S);
    expect(sub.blocks_on).toEqual([T]);
    expect(sub.claim.state).toBe('claimed');
    expect(countItems(boards.public)).toMatchObject({ total: 3, open: 2, done: 1, staff_only: 1, claimed: 1 });
  });

  it('renders markers, meta and indented descriptions', () => {
    const board = makeBoard();
    const md = renderBoardMarkdown({ board, project: { title: 'Tether' }, target: 'production', exportedAt: 'NOW' });
    expect(md).toContain('**Exported:** NOW from **production**');
    expect(md).toContain('| Tether-1 Group | `aaaaaaaa` | 3 | 2 | 1 | 1 |');
    expect(md).toMatch(/- \*\*Tether-1\.1 Task\*\* `bbbbbbbb` \[STAFF\] \[DONE\] \(Art · Easy · Small\)/);
    expect(md).toContain('    > Line one\n    > Line two');
    expect(md).toMatch(/Tether-1\.1\.1 Sub\*\* `cccccccc` \[CLAIMED\].*claimed by vol1 — waits on: `bbbbbbbb` Tether-1\.1 Task/);
    expect(md).toContain('## Archived');
  });

  it('flags staff-only candidates by the rule and skips items already staff only', () => {
    expect(staffOnlyReasons({ title: 'Tether-12.0.2 Master mix', description: '' })).toEqual(['master mix']);
    expect(staffOnlyReasons({ title: 'Steam store page', description: '' })).toContain('Steam/store/release/keys');
    expect(staffOnlyReasons({ title: 'Tether-6.0.1 Docs/Maps.md', description: '' })).toContain('Docs/*.md design-authority doc');
    expect(staffOnlyReasons({ title: 'Enemy walk cycle', description: 'Key frame pass.' })).toEqual([]);
    const candidates = findStaffOnlyCandidates([
      { title: 'Final playtest sign-off', description: '', staff_only: false, children: [] },
      { title: 'Style lock', description: '', staff_only: true, children: [] },
    ]);
    expect(candidates.map((c) => c.item.title)).toEqual(['Final playtest sign-off']);
  });

  it('reports groups without networking work and the Tether-1..3 groups', () => {
    const board = makeBoard();
    const md = renderBoardMarkdown({ board, project: { title: 'Tether' }, target: 'production', exportedAt: 'NOW' });
    expect(md).toContain('## Staff-only candidates');
    expect(md).toMatch(/## Gaps[\s\S]*- Tether-1 Group `aaaaaaaa` \(3 items\)/);
    expect(md).toMatch(/- Tether-1 Group `aaaaaaaa`: ToDo, public board; 3 items/);
    expect(md).toContain('- Tether-2: missing');
    const gaps = findGaps([{ title: 'Net', description: 'Replicate the beam to clients.', children: [] }]);
    expect(gaps.noNetworking).toEqual([]);
  });

  it('produces JSON with counts per group', () => {
    const json = boardToJson({ board: makeBoard(), project: { id: 'p', slug: 'tether', title: 'Tether' }, target: 'production', exportedAt: 'NOW' });
    expect(json.counts.groups[0]).toMatchObject({ short_id: 'aaaaaaaa', total: 3, done: 1 });
    expect(indexExport(json).get(S).short_id).toBe('cccccccc');
  });
});

describe('taskboard change lists', () => {
  const exportIndex = indexExport(boardToJson({ board: makeBoard(), project: { id: 'p', slug: 'tether', title: 'Tether' }, target: 'production', exportedAt: 'NOW' }));

  const list = {
    id: 'audit-1',
    changes: [
      { op: 'set_staff_only', task: 'cccccccc', value: true },
      { op: 'edit', task: T, title: "It's new", difficulty: 'Medium' },
      { op: 'add_task', key: 'hud', parent: 'aaaaaaaa', title: 'New HUD', category: 'Art', difficulty: 'Easy', effort: 'Small' },
      { op: 'move', task: 'cccccccc', parent: '$hud' },
      { op: 'archive', task: T },
      { op: 'delete', task: S },
      { op: 'add_dependency', task: '$hud', blocks_on: T },
      { op: 'open_question_draft', title: 'Which enemy comes first?', body: 'Tell us.' },
    ],
  };

  it('resolves short ids, $keys and full ids', () => {
    const r = resolveChangeList(list, exportIndex);
    expect(r.errors).toEqual([]);
    expect(r.changes[0].task).toBe(S);
    const hud = deterministicUuid('audit-1', 'hud');
    expect(r.changes[2].id).toBe(hud);
    expect(r.changes[3].parent).toBe(hud);
    expect(referencedExistingIds(r).sort()).toEqual([G, T, S].sort());
  });

  it('reports bad input', () => {
    const r = resolveChangeList({
      id: 'x',
      changes: [
        { op: 'explode' },
        { op: 'edit', task: 'ffffffff' },
        { op: 'move', task: '$nope', parent: null },
        { op: 'edit', task: T, difficulty: 'Brutal' },
        { op: 'add_dependency', task: T, blocks_on: T },
        { op: 'open_question_draft', title: 'short', body: '' },
      ],
    }, exportIndex);
    expect(r.errors.join('\n')).toMatch(/"id" is required/);
    expect(r.errors.join('\n')).toMatch(/unknown op/);
    expect(r.errors.join('\n')).toMatch(/not in the export/);
    expect(r.errors.join('\n')).toMatch(/\$nope/);
    expect(r.errors.join('\n')).toMatch(/difficulty must be/);
    expect(r.errors.join('\n')).toMatch(/cannot wait on itself/);
    expect(r.errors.join('\n')).toMatch(/8-160/);
  });

  it('generates deterministic, transactional, staging-first SQL', () => {
    const r = resolveChangeList(list, exportIndex);
    const summary = summarizeChanges(r, exportIndex);
    const sql = generateSql(r, { sourceName: 'changes.json', summary });
    expect(sql).toBe(generateSql(r, { sourceName: 'changes.json', summary }));
    expect(sql).toMatch(/Run on STAGING FIRST/);
    expect(sql).toMatch(/^begin;$/m);
    expect(sql).toMatch(/^commit;$/m);
    expect(sql).toContain('disable trigger trg_protect_task_staff_only');
    expect(sql).toContain('enable trigger trg_protect_task_staff_only');
    expect(sql).toContain("title = 'It''s new'");
    expect(sql).toContain('archived instead');
    expect(sql).toContain('on conflict (task_id, blocks_on_task_id) do nothing');
    // Drafts never go to the database (the title only appears in header comments).
    const code = sql.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
    expect(code).not.toMatch(/Which enemy comes first/);
    expect(summary[5]).toMatch(/Delete .*archived instead/);
  });

  it('leaves the staff-only trigger alone when not needed', () => {
    const r = resolveChangeList({ id: 'edit-only', changes: [{ op: 'edit', task: T, title: 'A' }] }, exportIndex);
    expect(generateSql(r)).not.toContain('disable trigger');
  });

  it('escapes SQL strings and refuses the dollar-quote tag', () => {
    expect(sqlString("a'b")).toBe("'a''b'");
    expect(sqlString(null)).toBe('null');
    expect(() => sqlString('x $taskboard$ y')).toThrow();
  });
});
