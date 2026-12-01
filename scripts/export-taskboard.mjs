/**
 * Export the full Tether task board (every item, all boards and statuses) plus
 * Open Questions and Polls to a git-ignored folder, for auditing.
 *
 * Usage (from repo root):
 *   node scripts/export-taskboard.mjs                       # production (default)
 *   node scripts/export-taskboard.mjs --target staging
 *   node scripts/export-taskboard.mjs --project tether --out .local/taskboard
 *
 * Writes (production):  .local/taskboard/tether_board.md, tether_board.json, open_questions.md
 * Writes (staging):     .local/taskboard/staging/... (so it never overwrites the production export)
 *
 * READ-ONLY. Every query goes through runReadOnlyQuery (SELECT/WITH only, run
 * inside `begin transaction read only`). Claim rows use only the safe columns
 * (never notes, submission_evidence, review_feedback or metadata).
 * Uses the Supabase CLI login (`supabase login`); the repo's link is not changed.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { runReadOnlyQuery } from './lib/supabaseCli.mjs';
import {
  boardToJson,
  buildBoard,
  renderBoardMarkdown,
  renderOpenQuestionsMarkdown,
} from './lib/taskboardExport.mjs';

function parseArgs(argv) {
  const opts = { target: 'production', project: 'tether', out: '.local/taskboard' };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--target') opts.target = argv[++i];
    else if (a === '--project') opts.project = argv[++i];
    else if (a === '--out') opts.out = argv[++i];
    else if (a === '--help' || a === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (!['staging', 'production'].includes(opts.target)) {
    throw new Error('--target must be staging or production');
  }
  if (!/^[a-z0-9-]+$/.test(opts.project)) throw new Error('--project must be a project slug');
  return opts;
}

const opts = parseArgs(process.argv.slice(2));
if (opts.help) {
  console.log('node scripts/export-taskboard.mjs [--target staging|production] [--project tether] [--out .local/taskboard]');
  process.exit(0);
}

const slug = opts.project;
const q = (sql) => runReadOnlyQuery(opts.target, sql);

console.log(`Reading the ${slug} board from ${opts.target} (read-only)...`);

const [project] = q(`select id, slug, title from public.projects where slug = '${slug}'`);
if (!project) {
  console.error(`Project "${slug}" not found on ${opts.target}.`);
  process.exit(1);
}

const tasks = q(`
  select t.id, t.parent_task_id, t.title, t.description, t.category, t.difficulty,
         t.estimated_effort, t.status, t.staff_only, t.hold_claim, t.board_scope,
         t.sort_order, t.archived_at, t.published_task_id, t.subtasks,
         t.created_at, t.completed_at
  from public.tasks t
  where t.project_id = '${project.id}'
  order by t.created_at, t.id
`);

const deps = q(`
  select d.task_id, d.blocks_on_task_id
  from public.task_dependencies d
  join public.tasks t on t.id = d.task_id
  where t.project_id = '${project.id}'
`);

// Safe claim columns only (see supabase_claims_activity_lockdown.sql).
const claims = q(`
  select c.task_id, c.status, c.claimed_at, c.submitted_at, c.reviewed_at, p.username
  from public.task_claims c
  join public.tasks t on t.id = c.task_id
  left join public.profiles p on p.id = c.user_id
  where t.project_id = '${project.id}'
`);

const questions = q(`
  select oq.id, oq.title, oq.body, oq.status, oq.related_to, oq.created_at, oq.closes_at,
         oq.closed_at, pr.slug as project_slug,
         (select count(*) from public.open_question_replies r where r.question_id = oq.id) as reply_count
  from public.open_questions oq
  left join public.projects pr on pr.id = oq.project_id
  order by oq.status desc, oq.created_at desc
`);

const polls = q(`
  select p.id, p.title, p.context, p.project_tag, p.status, p.opened_at, p.closes_at, p.closed_at,
         p.created_at,
         coalesce((
           select json_agg(json_build_object('name', o.name, 'vote_count', o.vote_count, 'is_none', o.is_none)
                           order by o.sort_order)
           from public.poll_options o where o.poll_id = p.id
         ), '[]'::json) as options
  from public.polls p
  order by p.created_at desc
`);

const exportedAt = new Date().toISOString();
const board = buildBoard({ tasks, deps, claims });
const ctx = { board, project, target: opts.target, exportedAt };

const outDir = resolve(opts.target === 'production' ? opts.out : join(opts.out, 'staging'));
mkdirSync(outDir, { recursive: true });
const boardJson = boardToJson(ctx);
writeFileSync(join(outDir, `${slug}_board.md`), renderBoardMarkdown(ctx));
writeFileSync(join(outDir, `${slug}_board.json`), `${JSON.stringify(boardJson, null, 2)}\n`);
writeFileSync(
  join(outDir, 'open_questions.md'),
  renderOpenQuestionsMarkdown({ questions, polls, target: opts.target, exportedAt }),
);
writeFileSync(
  join(outDir, 'open_questions.json'),
  `${JSON.stringify({ exported_at: exportedAt, target: opts.target, questions, polls }, null, 2)}\n`,
);

const c = boardJson.counts;
console.log(`Wrote ${outDir}`);
console.log(`  rows: ${c.rows}, public live: ${c.public.total} (${c.public.open} open, ${c.public.done} done, ${c.public.staff_only} staff-only), staging live: ${c.staging.total}, archived: ${c.archived}`);
console.log(`  open questions: ${questions.length}, polls: ${polls.length}`);
