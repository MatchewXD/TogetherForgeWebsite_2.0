/**
 * Pure helpers for scripts/export-taskboard.mjs: turn the rows read from
 * Supabase into a board model, then into Markdown and JSON. No I/O here, so
 * it is unit tested (src/__tests__/taskboardTools.test.js).
 */

/**
 * Shortest prefix (at least 8 chars) of each uuid (dashes removed) that is
 * unique within the set. Returns Map<id, shortId>.
 */
export function buildShortIds(ids) {
  const clean = ids.map((id) => [id, String(id).replace(/-/g, '')]);
  const out = new Map();
  for (const [id, hex] of clean) {
    let len = 8;
    while (len < hex.length && clean.some(([other, h]) => other !== id && h.startsWith(hex.slice(0, len)))) {
      len += 1;
    }
    out.set(id, hex.slice(0, len));
  }
  return out;
}

function compareSiblings(a, b) {
  return (
    (a.sort_order ?? 0) - (b.sort_order ?? 0) ||
    String(a.created_at || '').localeCompare(String(b.created_at || '')) ||
    String(a.title || '').localeCompare(String(b.title || ''))
  );
}

/** Claim summary for one task from its (safe-column) claim rows. */
export function summarizeClaims(claims) {
  const list = [...(claims || [])].sort((a, b) =>
    String(b.claimed_at || '').localeCompare(String(a.claimed_at || '')),
  );
  const active = list.filter((c) => c.status === 'Active');
  let state = 'unclaimed';
  if (active.length) state = active.some((c) => c.submitted_at) ? 'submitted' : 'claimed';
  else if (list.some((c) => c.status === 'Completed')) state = 'completed';
  else if (list.length) state = 'returned';
  return {
    state,
    total: list.length,
    active_by: active.map((c) => c.username || 'unknown'),
    history: list.map((c) => ({
      status: c.status,
      username: c.username || null,
      claimed_at: c.claimed_at || null,
      submitted_at: c.submitted_at || null,
      reviewed_at: c.reviewed_at || null,
    })),
  };
}

/**
 * Build the board model.
 * tasks: rows from public.tasks (one project)
 * deps: { task_id, blocks_on_task_id }
 * claims: { task_id, status, claimed_at, submitted_at, reviewed_at, username }
 */
export function buildBoard({ tasks, deps = [], claims = [] }) {
  const shortIds = buildShortIds(tasks.map((t) => t.id));
  const byId = new Map();
  for (const t of tasks) {
    byId.set(t.id, {
      id: t.id,
      short_id: shortIds.get(t.id),
      parent_id: t.parent_task_id || null,
      title: t.title,
      description: t.description || '',
      category: t.category || null,
      difficulty: t.difficulty || null,
      effort: t.estimated_effort || t.effort || null,
      status: t.status,
      staff_only: Boolean(t.staff_only),
      hold_claim: Boolean(t.hold_claim),
      board_scope: t.board_scope || 'public',
      archived: Boolean(t.archived_at),
      archived_at: t.archived_at || null,
      sort_order: t.sort_order ?? 0,
      published_task_id: t.published_task_id || null,
      checklist: Array.isArray(t.subtasks) ? t.subtasks.map((s) => ({ label: s.label, done: Boolean(s.done) })) : [],
      created_at: t.created_at || null,
      completed_at: t.completed_at || null,
      blocks_on: [],
      blocking: [],
      claim: summarizeClaims([]),
      children: [],
    });
  }
  for (const d of deps) {
    const a = byId.get(d.task_id);
    const b = byId.get(d.blocks_on_task_id);
    if (a) a.blocks_on.push(d.blocks_on_task_id);
    if (b) b.blocking.push(d.task_id);
  }
  const claimsByTask = new Map();
  for (const c of claims) {
    if (!claimsByTask.has(c.task_id)) claimsByTask.set(c.task_id, []);
    claimsByTask.get(c.task_id).push(c);
  }
  for (const [taskId, list] of claimsByTask) {
    const item = byId.get(taskId);
    if (item) item.claim = summarizeClaims(list);
  }

  const roots = [];
  const rawById = new Map(tasks.map((t) => [t.id, t]));
  for (const item of byId.values()) {
    const parent = item.parent_id ? byId.get(item.parent_id) : null;
    if (parent) parent.children.push(item);
    else roots.push(item);
  }
  const sortTree = (list) => {
    list.sort((a, b) => compareSiblings(rawById.get(a.id), rawById.get(b.id)));
    for (const i of list) sortTree(i.children);
  };
  sortTree(roots);
  return { roots, byId };
}

export function walk(items, fn, depth = 0) {
  for (const item of items) {
    fn(item, depth);
    walk(item.children, fn, depth + 1);
  }
}

export function countItems(items) {
  const c = { total: 0, open: 0, in_progress: 0, in_review: 0, done: 0, staff_only: 0, claimed: 0 };
  walk(items, (i) => {
    c.total += 1;
    if (i.status === 'ToDo') c.open += 1;
    if (i.status === 'InProgress') c.in_progress += 1;
    if (i.status === 'InReview') c.in_review += 1;
    if (i.status === 'Completed') c.done += 1;
    if (i.staff_only) c.staff_only += 1;
    if (i.claim.state === 'claimed' || i.claim.state === 'submitted') c.claimed += 1;
  });
  return c;
}

/** Split roots into the live public board, the staff staging board and archived items. */
export function splitBoards(roots) {
  const live = (scope) => roots.filter((r) => r.board_scope === scope && !r.archived);
  // Archived items: any archived item whose parent is not archived (or is a root).
  const all = new Map();
  walk(roots, (i) => all.set(i.id, i));
  const archived = [];
  walk(roots, (i) => {
    if (!i.archived) return;
    const parentArchived = Boolean(i.parent_id && all.get(i.parent_id)?.archived);
    if (!parentArchived) archived.push(i);
  });
  const prune = (items) =>
    items.filter((i) => !i.archived).map((i) => ({ ...i, children: prune(i.children) }));
  return { public: prune(live('public')), staging: prune(live('staging')), archived };
}

export function markers(item) {
  const m = [];
  if (item.staff_only) m.push('[STAFF]');
  if (item.status === 'Completed') m.push('[DONE]');
  if (item.status === 'InReview' || item.claim.state === 'submitted') m.push('[IN REVIEW]');
  if (item.claim.state === 'claimed' || (item.status === 'InProgress' && item.claim.state !== 'submitted')) {
    m.push('[CLAIMED]');
  }
  if (item.hold_claim) m.push('[HOLD]');
  if (item.archived) m.push('[ARCHIVED]');
  return m;
}

function indentBlock(text, pad) {
  return String(text)
    .replace(/\r\n/g, '\n')
    .trim()
    .split('\n')
    .map((line) => (line.trim() ? pad + line : pad.trimEnd()))
    .join('\n');
}

export function renderItemLine(item, byId) {
  const parts = [`**${item.title}**`, `\`${item.short_id}\``];
  const tags = markers(item);
  if (tags.length) parts.push(tags.join(' '));
  const meta = [item.category, item.difficulty, item.effort].filter(Boolean).join(' · ');
  if (meta) parts.push(`(${meta})`);
  if (item.claim.active_by.length) parts.push(`claimed by ${item.claim.active_by.join(', ')}`);
  let line = parts.join(' ');
  if (item.blocks_on.length) {
    const names = item.blocks_on.map((id) => {
      const b = byId.get(id);
      return b ? `\`${b.short_id}\` ${b.title}` : `\`${id}\``;
    });
    line += ` — waits on: ${names.join('; ')}`;
  }
  return line;
}

function renderTree(items, byId, depth = 0) {
  const out = [];
  for (const item of items) {
    const pad = '  '.repeat(depth);
    out.push(`${pad}- ${renderItemLine(item, byId)}`);
    if (item.description.trim()) {
      out.push('');
      out.push(indentBlock(item.description, `${pad}  > `));
      out.push('');
    }
    if (item.checklist.length) {
      for (const c of item.checklist) out.push(`${pad}  - [${c.done ? 'x' : ' '}] ${c.label}`);
    }
    out.push(...renderTree(item.children, byId, depth + 1));
  }
  return out;
}

function countsLine(c) {
  return `${c.total} items: ${c.open} open, ${c.in_progress} in progress, ${c.in_review} in review, ${c.done} done, ${c.staff_only} staff-only, ${c.claimed} claimed now`;
}

export function renderBoardMarkdown({ board, project, target, exportedAt }) {
  const boards = splitBoards(board.roots);
  const pub = countItems(boards.public);
  const stg = countItems(boards.staging);
  const lines = [];
  lines.push(`# ${project.title} task board export`);
  lines.push('');
  lines.push(`- **Exported:** ${exportedAt} from **${target}** (read-only)`);
  lines.push(`- **Rows read:** ${board.byId.size} (all boards, all statuses, including archived)`);
  lines.push(`- **Public board (live):** ${countsLine(pub)}`);
  lines.push(`- **Staff staging board (not archived):** ${countsLine(stg)}`);
  lines.push(`- **Archived:** ${countItems(boards.archived).total} items (titles listed at the end)`);
  lines.push('');
  lines.push('Markers: [STAFF] staff only · [DONE] completed · [CLAIMED] claimed by a volunteer now ·');
  lines.push('[IN REVIEW] submitted for review · [HOLD] claims held · [ARCHIVED] hidden from boards.');
  lines.push('Each line: title, short id (use it in changes.json), markers, (category · difficulty · effort).');
  lines.push('');
  lines.push('## Groups on the public board');
  lines.push('');
  lines.push('| Group | Short id | Items | Open | Done | Staff-only |');
  lines.push('|---|---|---|---|---|---|');
  for (const g of boards.public) {
    const c = countItems([g]);
    lines.push(`| ${g.title.replace(/\|/g, '\\|')} | \`${g.short_id}\` | ${c.total} | ${c.open} | ${c.done} | ${c.staff_only} |`);
  }
  lines.push('');
  lines.push('## Public board');
  lines.push('');
  lines.push(...renderTree(boards.public, board.byId));
  lines.push('');
  if (boards.staging.length) {
    lines.push('## Staff staging board (not archived)');
    lines.push('');
    lines.push(...renderTree(boards.staging, board.byId));
    lines.push('');
  }
  if (boards.archived.length) {
    lines.push('## Archived (titles only; full data in tether_board.json)');
    lines.push('');
    for (const a of boards.archived) {
      const n = countItems([a]).total;
      lines.push(`- ${a.title} \`${a.short_id}\` (${a.board_scope}, ${a.status}${n > 1 ? `, ${n} items incl. children` : ''})`);
    }
    lines.push('');
  }
  return lines.join('\n').replace(/\n{3,}/g, '\n\n');
}

export function boardToJson({ board, project, target, exportedAt }) {
  const boards = splitBoards(board.roots);
  const strip = (items) =>
    items.map((i) => {
      const rest = { ...i };
      delete rest.children;
      return { ...rest, children: strip(i.children) };
    });
  return {
    exported_at: exportedAt,
    target,
    project: { id: project.id, slug: project.slug, title: project.title },
    counts: {
      rows: board.byId.size,
      public: countItems(boards.public),
      staging: countItems(boards.staging),
      archived: countItems(boards.archived).total,
      groups: boards.public.map((g) => ({ id: g.id, short_id: g.short_id, title: g.title, ...countItems([g]) })),
    },
    tree: strip(board.roots),
  };
}

export function renderOpenQuestionsMarkdown({ questions, polls, target, exportedAt }) {
  const lines = [`# Open Questions and Polls`, '', `- **Exported:** ${exportedAt} from **${target}** (read-only)`];
  const byStatus = (list, s) => list.filter((q) => q.status === s);
  lines.push(`- **Open Questions:** ${questions.length} (${byStatus(questions, 'open').length} open, ${byStatus(questions, 'closed').length} closed)`);
  lines.push(`- **Polls:** ${polls.length} (${['draft', 'live', 'closed'].map((s) => `${byStatus(polls, s).length} ${s}`).join(', ')})`);
  lines.push('');
  lines.push('## Open Questions');
  lines.push('');
  for (const status of ['open', 'closed']) {
    const list = byStatus(questions, status);
    if (!list.length) continue;
    lines.push(`### ${status === 'open' ? 'Open' : 'Closed'} (${list.length})`);
    lines.push('');
    for (const q of list) {
      const meta = [
        q.project_slug ? `project: ${q.project_slug}` : null,
        q.related_to ? `about: ${q.related_to}` : null,
        `${q.reply_count ?? 0} replies`,
        q.created_at ? `asked ${String(q.created_at).slice(0, 10)}` : null,
        q.closes_at ? `closes ${String(q.closes_at).slice(0, 10)}` : null,
        q.closed_at ? `closed ${String(q.closed_at).slice(0, 10)}` : null,
      ].filter(Boolean);
      lines.push(`- **${q.title}** \`${String(q.id).slice(0, 8)}\` (${meta.join(' · ')})`);
      if (q.body && String(q.body).trim()) {
        lines.push('');
        lines.push(indentBlock(q.body, '  > '));
        lines.push('');
      }
    }
    lines.push('');
  }
  lines.push('## Polls');
  lines.push('');
  for (const p of polls) {
    const meta = [
      p.status,
      p.project_tag ? `project: ${p.project_tag}` : null,
      p.closes_at ? `closes ${String(p.closes_at).slice(0, 10)}` : null,
    ].filter(Boolean);
    lines.push(`- **${p.title}** \`${String(p.id).slice(0, 8)}\` (${meta.join(' · ')})`);
    if (p.context && String(p.context).trim()) {
      lines.push('');
      lines.push(indentBlock(p.context, '  > '));
      lines.push('');
    }
    for (const o of p.options || []) {
      lines.push(`  - ${o.name}${o.is_none ? ' (none of these)' : ''}: ${o.vote_count ?? 0} votes`);
    }
  }
  lines.push('');
  return lines.join('\n').replace(/\n{3,}/g, '\n\n');
}
