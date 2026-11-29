/**
 * Pure helpers for scripts/apply-taskboard-changes.mjs: validate a change list,
 * resolve task references, and generate one idempotent SQL file. No I/O here,
 * so it is unit tested (src/__tests__/taskboardTools.test.js).
 *
 * Change list (JSON):
 * {
 *   "id": "2026-11-30-audit-1",          // names the SQL file; letters, digits, - and _
 *   "project": "tether",                 // optional, default tether
 *   "changes": [
 *     { "op": "set_staff_only", "task": "7863f92d", "value": true, "include_children": false },
 *     { "op": "edit", "task": "7863f92d", "title": "...", "description": "...",
 *       "category": "Code", "difficulty": "Easy", "effort": "Small" },
 *     { "op": "add_task", "key": "new-hud", "parent": "9ef55908", "title": "...",
 *       "description": "...", "category": "Art", "difficulty": "Easy", "effort": "Small",
 *       "staff_only": false, "sort_order": 50 },
 *     { "op": "move", "task": "58fe8dd8", "parent": "$new-hud" | "<id>" | null, "sort_order": 10 },
 *     { "op": "archive", "task": "58fe8dd8", "force": false },
 *     { "op": "delete", "task": "58fe8dd8" },
 *     { "op": "add_dependency", "task": "58fe8dd8", "blocks_on": "266ccfbf" },
 *     { "op": "open_question_draft", "title": "...", "body": "...", "related_to": "tether" },
 *     { "op": "note", "text": "free text kept as a comment in the SQL" }
 *   ]
 * }
 *
 * Task references: a full uuid, a short id from tether_board.md (resolved
 * against the export), or "$key" for a task added earlier in the same list.
 */
import { createHash } from 'node:crypto';

export const OPS = [
  'set_staff_only',
  'edit',
  'add_task',
  'move',
  'archive',
  'delete',
  'add_dependency',
  'open_question_draft',
  'note',
];

export const DEFAULT_CATEGORIES = ['Code', 'Art', 'Audio', 'Level Design', 'QA', 'Writing', 'Design', 'Community', 'Other'];
export const DIFFICULTIES = ['Easy', 'Medium', 'Hard'];
export const EFFORTS = ['FirstSpark', 'Small', 'Medium', 'Large'];

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHORT_RE = /^[0-9a-f]{8,32}$/i;
const DOLLAR_TAG = '$taskboard$';

/** Deterministic uuid (v5 layout) for a task added by a change list, so re-runs insert nothing new. */
export function deterministicUuid(changeSetId, key) {
  const h = createHash('sha1').update(`tf-taskboard:${changeSetId}:${key}`).digest();
  h[6] = (h[6] & 0x0f) | 0x50;
  h[8] = (h[8] & 0x3f) | 0x80;
  const hex = h.subarray(0, 16).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function sqlString(value) {
  if (value === null || value === undefined) return 'null';
  const s = String(value);
  if (s.includes('\u0000')) throw new Error('Text may not contain NUL characters.');
  if (s.includes(DOLLAR_TAG)) throw new Error(`Text may not contain ${DOLLAR_TAG}.`);
  return `'${s.replace(/'/g, "''")}'`;
}

function sqlUuid(id) {
  if (!UUID_RE.test(id)) throw new Error(`Not a uuid: ${id}`);
  return `'${id.toLowerCase()}'::uuid`;
}

/** Flatten an export (tether_board.json) into Map<id, {id, short_id, title, ...}>. */
export function indexExport(exportJson) {
  const map = new Map();
  const visit = (items) => {
    for (const i of items || []) {
      map.set(i.id, i);
      visit(i.children);
    }
  };
  visit(exportJson?.tree);
  return map;
}

/**
 * Validate a change list and resolve every task reference to a full uuid.
 * Returns { changeSetId, project, changes: [...resolved], errors, warnings }.
 */
export function resolveChangeList(list, exportIndex = new Map()) {
  const errors = [];
  const warnings = [];
  const changeSetId = list?.id;
  if (typeof changeSetId !== 'string' || !/^[A-Za-z0-9_-]{3,60}$/.test(changeSetId)) {
    errors.push('"id" is required: 3-60 letters, digits, "-" or "_" (it names the SQL file).');
  }
  const project = list?.project || 'tether';
  if (!/^[a-z0-9-]+$/.test(project)) errors.push('"project" must be a project slug.');
  if (!Array.isArray(list?.changes) || list.changes.length === 0) {
    errors.push('"changes" must be a non-empty array.');
    return { changeSetId, project, changes: [], errors, warnings };
  }

  const categories = new Set(DEFAULT_CATEGORIES);
  for (const t of exportIndex.values()) if (t.category) categories.add(t.category);

  const addedKeys = new Map();
  const shortIndex = [...exportIndex.values()].map((t) => [t.id, t.id.replace(/-/g, '')]);

  const resolveRef = (ref, where) => {
    if (ref === null || ref === undefined || ref === '') {
      errors.push(`${where}: missing task reference.`);
      return null;
    }
    const s = String(ref).trim();
    if (s.startsWith('$')) {
      const id = addedKeys.get(s.slice(1));
      if (!id) errors.push(`${where}: "${s}" is not a task added earlier in this list.`);
      return id || null;
    }
    if (UUID_RE.test(s)) {
      if (exportIndex.size && !exportIndex.has(s.toLowerCase())) {
        warnings.push(`${where}: ${s} is not in the export; it will be skipped where it does not exist.`);
      }
      return s.toLowerCase();
    }
    if (SHORT_RE.test(s)) {
      const hits = shortIndex.filter(([, hex]) => hex.startsWith(s.toLowerCase()));
      if (hits.length === 1) return hits[0][0];
      errors.push(
        hits.length
          ? `${where}: short id ${s} matches ${hits.length} tasks; use more characters.`
          : `${where}: short id ${s} is not in the export (run export-taskboard first, or use the full id).`,
      );
      return null;
    }
    errors.push(`${where}: "${s}" is not a uuid, short id or $key.`);
    return null;
  };

  const checkFields = (c, where) => {
    if (c.title !== undefined && (typeof c.title !== 'string' || !c.title.trim() || c.title.length > 200)) {
      errors.push(`${where}: title must be 1-200 characters.`);
    }
    if (c.description !== undefined && typeof c.description !== 'string') {
      errors.push(`${where}: description must be text.`);
    }
    if (c.category !== undefined && !categories.has(c.category)) {
      errors.push(`${where}: category "${c.category}" is not one of ${[...categories].join(', ')}.`);
    }
    if (c.difficulty !== undefined && !DIFFICULTIES.includes(c.difficulty)) {
      errors.push(`${where}: difficulty must be one of ${DIFFICULTIES.join(', ')}.`);
    }
    if (c.effort !== undefined && !EFFORTS.includes(c.effort)) {
      errors.push(`${where}: effort must be one of ${EFFORTS.join(', ')}.`);
    }
    if (c.sort_order !== undefined && !Number.isInteger(c.sort_order)) {
      errors.push(`${where}: sort_order must be an integer.`);
    }
    for (const field of ['title', 'description']) {
      if (typeof c[field] === 'string' && (c[field].includes(DOLLAR_TAG) || c[field].includes('\u0000'))) {
        errors.push(`${where}: ${field} contains text that cannot be written safely.`);
      }
    }
  };

  const changes = list.changes.map((raw, idx) => {
    const n = idx + 1;
    const c = raw && typeof raw === 'object' ? raw : {};
    const where = `change ${n} (${c.op || 'no op'})`;
    if (!OPS.includes(c.op)) {
      errors.push(`${where}: unknown op. Use one of ${OPS.join(', ')}.`);
      return { n, op: c.op };
    }
    const out = { n, op: c.op };
    switch (c.op) {
      case 'set_staff_only':
        out.task = resolveRef(c.task, where);
        if (typeof c.value !== 'boolean') errors.push(`${where}: value must be true or false.`);
        out.value = Boolean(c.value);
        out.include_children = Boolean(c.include_children);
        break;
      case 'edit': {
        out.task = resolveRef(c.task, where);
        checkFields(c, where);
        out.fields = {};
        for (const f of ['title', 'description', 'category', 'difficulty', 'effort']) {
          if (c[f] !== undefined) out.fields[f] = c[f];
        }
        if (!Object.keys(out.fields).length) errors.push(`${where}: nothing to edit.`);
        break;
      }
      case 'add_task': {
        if (typeof c.key !== 'string' || !/^[A-Za-z0-9_-]{1,60}$/.test(c.key)) {
          errors.push(`${where}: key is required (letters, digits, "-" or "_").`);
        } else if (addedKeys.has(c.key)) {
          errors.push(`${where}: key "${c.key}" is used twice.`);
        }
        out.parent = c.parent === null ? null : resolveRef(c.parent, where);
        if (c.parent === undefined) errors.push(`${where}: parent is required (use null for a new top-level group).`);
        if (c.title === undefined) errors.push(`${where}: title is required.`);
        checkFields(c, where);
        out.key = c.key;
        out.id = changeSetId ? deterministicUuid(changeSetId, c.key) : null;
        out.title = c.title;
        out.description = c.description ?? '';
        out.category = c.category ?? null;
        out.difficulty = c.difficulty ?? null;
        out.effort = c.effort ?? null;
        out.staff_only = Boolean(c.staff_only);
        out.sort_order = c.sort_order ?? null;
        if (typeof c.key === 'string' && out.id) addedKeys.set(c.key, out.id);
        break;
      }
      case 'move':
        out.task = resolveRef(c.task, where);
        if (c.parent === undefined) errors.push(`${where}: parent is required (null = top level).`);
        out.parent = c.parent === null || c.parent === undefined ? null : resolveRef(c.parent, where);
        if (c.sort_order !== undefined) checkFields({ sort_order: c.sort_order }, where);
        out.sort_order = c.sort_order ?? null;
        if (out.task && out.task === out.parent) errors.push(`${where}: a task cannot be its own parent.`);
        break;
      case 'archive':
        out.task = resolveRef(c.task, where);
        out.force = Boolean(c.force);
        break;
      case 'delete':
        out.task = resolveRef(c.task, where);
        break;
      case 'add_dependency':
        out.task = resolveRef(c.task, where);
        out.blocks_on = resolveRef(c.blocks_on, where);
        if (out.task && out.task === out.blocks_on) errors.push(`${where}: a task cannot wait on itself.`);
        break;
      case 'open_question_draft': {
        const t = typeof c.title === 'string' ? c.title.trim() : '';
        if (t.length < 8 || t.length > 160) errors.push(`${where}: title must be 8-160 characters.`);
        if (typeof c.body !== 'string' || !c.body.trim()) errors.push(`${where}: body is required.`);
        out.title = t;
        out.body = c.body;
        out.related_to = c.related_to ?? null;
        break;
      }
      case 'note':
        if (typeof c.text !== 'string' || !c.text.trim()) errors.push(`${where}: text is required.`);
        out.text = c.text;
        break;
      default:
        break;
    }
    return out;
  });

  return { changeSetId, project, changes, errors, warnings };
}

function titleOf(id, exportIndex, added) {
  if (!id) return '(top level)';
  if (added.has(id)) return `new "${added.get(id)}"`;
  const t = exportIndex.get(id);
  return t ? `\`${t.short_id}\` ${t.title}` : `\`${id}\` (not in export)`;
}

/** One human-readable line per change, for the dry run and the SQL header. */
export function summarizeChanges(resolved, exportIndex = new Map()) {
  const added = new Map(resolved.changes.filter((c) => c.op === 'add_task').map((c) => [c.id, c.title]));
  const name = (id) => titleOf(id, exportIndex, added);
  return resolved.changes.map((c) => {
    switch (c.op) {
      case 'set_staff_only':
        return `${c.n}. Staff only ${c.value ? 'ON' : 'OFF'}${c.include_children ? ' (with children)' : ''}: ${name(c.task)}`;
      case 'edit':
        return `${c.n}. Edit ${Object.keys(c.fields).join(', ')}: ${name(c.task)}`;
      case 'add_task':
        return `${c.n}. Add "${c.title}"${c.staff_only ? ' [STAFF]' : ''} under ${name(c.parent)}`;
      case 'move':
        return `${c.n}. Move ${name(c.task)} under ${name(c.parent)}`;
      case 'archive':
        return `${c.n}. Archive (with children) ${name(c.task)}${c.force ? ' (force: even if claimed)' : ''}`;
      case 'delete':
        return `${c.n}. Delete ${name(c.task)} (archived instead if it or a child has claims, requests or progress)`;
      case 'add_dependency':
        return `${c.n}. ${name(c.task)} waits on ${name(c.blocks_on)}`;
      case 'open_question_draft':
        return `${c.n}. Open Question draft (local file only, not posted): "${c.title}"`;
      case 'note':
        return `${c.n}. Note: ${String(c.text).split('\n')[0]}`;
      default:
        return `${c.n}. ${c.op}`;
    }
  });
}

const LOG = 'pg_temp.taskboard_apply_log';

function logRow(n, op, idSql, resultSql) {
  return `  insert into ${LOG} values (${n}, ${sqlString(op)}, ${idSql}, ${resultSql});`;
}

/** Result expression: applied / already done / skipped (task not found). */
function resultExpr(idSql) {
  return `case when v_n > 0 then 'applied' when exists (select 1 from public.tasks where id = ${idSql} and project_id = v_project) then 'already done' else 'skipped: task not found' end`;
}

function subtreeCte(idSql) {
  return `with recursive sub as (
      select id from public.tasks where id = ${idSql} and project_id = v_project
      union all
      select t.id from public.tasks t join sub on t.parent_task_id = sub.id
    )`;
}

function sqlForChange(c) {
  const lines = [];
  const id = c.task ? sqlUuid(c.task) : null;
  switch (c.op) {
    case 'set_staff_only':
      lines.push(`  ${c.include_children ? subtreeCte(id) : ''}
  update public.tasks t set staff_only = ${c.value}
  where t.project_id = v_project
    and ${c.include_children ? 't.id in (select id from sub)' : `t.id = ${id}`}
    and t.staff_only is distinct from ${c.value};`);
      lines.push('  get diagnostics v_n = row_count;');
      lines.push(logRow(c.n, c.op, id, resultExpr(id)));
      break;
    case 'edit': {
      const map = { title: 'title', description: 'description', category: 'category', difficulty: 'difficulty', effort: 'estimated_effort' };
      const sets = Object.entries(c.fields).map(([f, v]) => `${map[f]} = ${sqlString(v)}`);
      const diffs = Object.entries(c.fields).map(([f, v]) => `t.${map[f]} is distinct from ${sqlString(v)}`);
      lines.push(`  update public.tasks t set ${sets.join(', ')}
  where t.id = ${id} and t.project_id = v_project
    and (${diffs.join(' or ')});`);
      lines.push('  get diagnostics v_n = row_count;');
      lines.push(logRow(c.n, c.op, id, resultExpr(id)));
      break;
    }
    case 'add_task': {
      const newId = sqlUuid(c.id);
      const parent = c.parent ? sqlUuid(c.parent) : 'null';
      const sort = c.sort_order === null
        ? `coalesce((select max(sort_order) + 10 from public.tasks where project_id = v_project and parent_task_id is not distinct from ${parent}), 0)`
        : String(c.sort_order);
      lines.push(`  if ${c.parent ? `not exists (select 1 from public.tasks where id = ${parent} and project_id = v_project)` : 'false'} then
    insert into ${LOG} values (${c.n}, 'add_task', ${newId}, 'skipped: parent not found');
  elsif exists (select 1 from public.tasks where id = ${newId}) then
    insert into ${LOG} values (${c.n}, 'add_task', ${newId}, 'already done');
  else
    insert into public.tasks (id, project_id, parent_task_id, board_scope, title, description,
                              category, difficulty, estimated_effort, staff_only, status, sort_order)
    values (${newId}, v_project, ${parent},
            coalesce((select board_scope from public.tasks where id = ${parent}), 'public'),
            ${sqlString(c.title)}, ${sqlString(c.description)}, ${sqlString(c.category)},
            ${sqlString(c.difficulty)}, ${sqlString(c.effort)}, ${c.staff_only}, 'ToDo', ${sort});
    insert into ${LOG} values (${c.n}, 'add_task', ${newId}, 'applied');
  end if;`);
      break;
    }
    case 'move': {
      const parent = c.parent ? sqlUuid(c.parent) : 'null';
      lines.push(`  if not exists (select 1 from public.tasks where id = ${id} and project_id = v_project)
     ${c.parent ? `or not exists (select 1 from public.tasks where id = ${parent} and project_id = v_project)` : ''} then
    insert into ${LOG} values (${c.n}, 'move', ${id}, 'skipped: task or parent not found');
  else
    -- Depth check (max 3 levels: Epic > Medium > Small) for the whole moved subtree.
    ${subtreeCte(id).replace('select id from public.tasks', 'select id, 0 as lvl from public.tasks').replace('select t.id from public.tasks t join sub', 'select t.id, sub.lvl + 1 from public.tasks t join sub')}
    select max(lvl) into v_height from sub;
    if ${c.parent ? `public.task_nesting_depth(${parent}) + 1` : '0'} + v_height > 2 then
      raise exception 'Change ${c.n}: moving this task there would make the tree deeper than 3 levels.';
    end if;
    update public.tasks t set parent_task_id = ${parent}${c.sort_order === null ? '' : `, sort_order = ${c.sort_order}`}
    where t.id = ${id}
      and (t.parent_task_id is distinct from ${parent}${c.sort_order === null ? '' : ` or t.sort_order is distinct from ${c.sort_order}`});
    get diagnostics v_n = row_count;
    insert into ${LOG} values (${c.n}, 'move', ${id}, case when v_n > 0 then 'applied' else 'already done' end);
  end if;`);
      break;
    }
    case 'archive':
      lines.push(`  if not exists (select 1 from public.tasks where id = ${id} and project_id = v_project) then
    insert into ${LOG} values (${c.n}, 'archive', ${id}, 'skipped: task not found');
  else
    ${subtreeCte(id)}
    select count(*) into v_claims from public.task_claims c where c.task_id in (select id from sub) and c.status = 'Active';
    if v_claims > 0 and not ${c.force} then
      raise exception 'Change ${c.n}: task or a child has an active claim. Release it first, or set "force": true.';
    end if;
    ${subtreeCte(id)}
    update public.tasks t set archived_at = now()
    where t.id in (select id from sub) and t.archived_at is null;
    get diagnostics v_n = row_count;
    insert into ${LOG} values (${c.n}, 'archive', ${id}, case when v_n > 0 then 'applied (' || v_n || ' rows)' else 'already done' end);
  end if;`);
      break;
    case 'delete':
      lines.push(`  if not exists (select 1 from public.tasks where id = ${id} and project_id = v_project) then
    insert into ${LOG} values (${c.n}, 'delete', ${id}, 'already done (not found)');
  else
    ${subtreeCte(id)}
    select
      (select count(*) from public.task_claims x where x.task_id in (select id from sub))
      + (select count(*) from public.claim_join_requests x where x.task_id in (select id from sub))
      + (select count(*) from public.task_scope_requests x where x.task_id in (select id from sub))
      + (select count(*) from public.tasks x where x.id in (select id from sub) and x.status <> 'ToDo')
      + (select count(*) from public.tasks x where x.published_task_id in (select id from sub)),
      (select count(*) from public.task_claims x where x.task_id in (select id from sub) and x.status = 'Active')
    into v_claims, v_active;
    if v_active > 0 then
      raise exception 'Change ${c.n}: task or a child has an active claim; not deleting or archiving it.';
    elsif v_claims > 0 then
      -- Has claims, submissions, requests, progress or a publish link: archive instead of deleting.
      ${subtreeCte(id)}
      update public.tasks t set archived_at = now()
      where t.id in (select id from sub) and t.archived_at is null;
      insert into ${LOG} values (${c.n}, 'delete', ${id}, 'archived instead (has claims, requests or progress)');
    else
      delete from public.tasks where id = ${id} and project_id = v_project;
      insert into ${LOG} values (${c.n}, 'delete', ${id}, 'deleted');
    end if;
  end if;`);
      break;
    case 'add_dependency': {
      const blocker = sqlUuid(c.blocks_on);
      lines.push(`  if not exists (select 1 from public.tasks where id = ${id} and project_id = v_project)
     or not exists (select 1 from public.tasks where id = ${blocker} and project_id = v_project) then
    insert into ${LOG} values (${c.n}, 'add_dependency', ${id}, 'skipped: task not found');
  else
    insert into public.task_dependencies (task_id, blocks_on_task_id)
    values (${id}, ${blocker})
    on conflict (task_id, blocks_on_task_id) do nothing;
    get diagnostics v_n = row_count;
    insert into ${LOG} values (${c.n}, 'add_dependency', ${id}, case when v_n > 0 then 'applied' else 'already done' end);
  end if;`);
      break;
    }
    case 'open_question_draft':
      lines.push(`  -- Open Question draft: written to a local file, not posted. Post it from the site.`);
      lines.push(`  insert into ${LOG} values (${c.n}, 'open_question_draft', null, 'local draft only');`);
      break;
    case 'note':
      lines.push(...String(c.text).split('\n').map((l) => `  -- ${l}`));
      break;
    default:
      break;
  }
  return lines.join('\n');
}

/** Build the SQL file text. Deterministic for a given change list (no timestamps). */
export function generateSql(resolved, { sourceName = 'changes.json', sourceHash = '', summary = [] } = {}) {
  if (resolved.errors?.length) throw new Error(`Change list has errors:\n${resolved.errors.join('\n')}`);
  const touchesStaffOnly = resolved.changes.some(
    (c) => c.op === 'set_staff_only' || (c.op === 'add_task' && c.staff_only),
  );
  const header = [
    `-- =============================================================================`,
    `-- Task board changes: ${resolved.changeSetId} (project: ${resolved.project})`,
    `-- Generated by scripts/apply-taskboard-changes.mjs from ${sourceName}`,
    sourceHash ? `-- Change list sha256: ${sourceHash}` : null,
    `--`,
    `-- Run on STAGING FIRST, then production. The script refuses production unless`,
    `-- this exact file was applied to staging successfully.`,
    `-- Idempotent: safe to re-run. All changes run in one transaction (all or nothing).`,
    `-- Task ids come from the production export, so on staging most changes report`,
    `-- "skipped: task not found"; staging still proves the file runs cleanly.`,
    `-- Never deletes items with claims, submissions, requests or progress: archives them.`,
    `--`,
    `-- Changes:`,
    ...summary.map((s) => `--   ${s.replace(/\n/g, ' ')}`),
    `-- =============================================================================`,
  ].filter((l) => l !== null);

  const body = resolved.changes.map((c) => `  -- ${c.n}. ${c.op}\n${sqlForChange(c)}`).join('\n\n');

  return `${header.join('\n')}

begin;

create temp table taskboard_apply_log (n int, op text, task_id uuid, result text) on commit drop;

${touchesStaffOnly ? `-- The Staff Only guard trigger checks auth.uid(), which is empty for this
-- admin connection. Disable it inside this transaction only (re-enabled below;
-- if anything fails the whole transaction, including this, rolls back).
alter table public.tasks disable trigger trg_protect_task_staff_only;

` : ''}do ${DOLLAR_TAG}
declare
  v_project uuid;
  v_n int := 0;
  v_height int := 0;
  v_claims int := 0;
  v_active int := 0;
begin
  select id into v_project from public.projects where slug = ${sqlString(resolved.project)};
  if v_project is null then
    raise exception 'Project ${resolved.project} not found.';
  end if;

${body}
end ${DOLLAR_TAG};
${touchesStaffOnly ? '\nalter table public.tasks enable trigger trg_protect_task_staff_only;\n' : ''}
select n, op, task_id, result from pg_temp.taskboard_apply_log order by n;

commit;
`;
}

/** Task ids (existing, not added by this list) that must exist on production before applying. */
export function referencedExistingIds(resolved) {
  const added = new Set(resolved.changes.filter((c) => c.op === 'add_task').map((c) => c.id));
  const ids = new Set();
  for (const c of resolved.changes) {
    for (const id of [c.task, c.parent, c.blocks_on]) {
      if (id && !added.has(id)) ids.add(id);
    }
  }
  return [...ids];
}

/** Open Question drafts as Markdown (written next to the change list). */
export function renderOpenQuestionDrafts(resolved) {
  const drafts = resolved.changes.filter((c) => c.op === 'open_question_draft');
  if (!drafts.length) return null;
  const lines = [`# Open Question drafts (${resolved.changeSetId})`, '', 'Not posted. Post each one from the site (Open Questions, signed in as staff).', ''];
  for (const d of drafts) {
    lines.push(`## ${d.title}`, '');
    if (d.related_to) lines.push(`Related to: ${d.related_to}`, '');
    lines.push(d.body.trim(), '');
  }
  return lines.join('\n');
}
