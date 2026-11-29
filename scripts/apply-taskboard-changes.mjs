/**
 * Apply a task-board change list (see scripts/lib/taskboardChanges.mjs for the
 * format) to staging or production.
 *
 * Usage (from repo root):
 *   node scripts/apply-taskboard-changes.mjs --target staging .local/taskboard/changes.json
 *   node scripts/apply-taskboard-changes.mjs --target production .local/taskboard/changes.json
 *   node scripts/apply-taskboard-changes.mjs --dry-run .local/taskboard/changes.json
 *
 * Steps:
 *   1. Validate the change list; resolve short ids against the production export
 *      (.local/taskboard/<project>_board.json, from export-taskboard.mjs).
 *   2. Write one idempotent SQL file: supabase/sql/supabase_<project>_board_changes_<id>.sql
 *      (and Open Question drafts to .local/taskboard/open_question_drafts_<id>.md).
 *   3. Print a dry-run summary. --dry-run stops here.
 *   4. Production only: refuse unless this exact SQL (same sha256) was applied to
 *      staging successfully, and check every referenced task exists (read-only).
 *   5. Ask for confirmation (type the target name), unless --yes.
 *   6. Apply with the Supabase CLI (`supabase db query --linked -f`, in a temp
 *      work dir linked to the target; the repo's own link is not changed), print
 *      the per-change results and record the run in .local/taskboard/apply_history.json.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { runReadOnlyQuery, runSqlFile } from './lib/supabaseCli.mjs';
import {
  generateSql,
  indexExport,
  referencedExistingIds,
  renderOpenQuestionDrafts,
  resolveChangeList,
  summarizeChanges,
} from './lib/taskboardChanges.mjs';

const LOCAL_DIR = '.local/taskboard';
const HISTORY_FILE = join(LOCAL_DIR, 'apply_history.json');

function parseArgs(argv) {
  const opts = { target: null, dryRun: false, yes: false, file: null, board: null };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--target') opts.target = argv[++i];
    else if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--yes') opts.yes = true;
    else if (a === '--board') opts.board = argv[++i];
    else if (a === '--help' || a === '-h') opts.help = true;
    else if (a.startsWith('--')) throw new Error(`Unknown flag: ${a}`);
    else opts.file = a;
  }
  return opts;
}

function sha256(text) {
  return createHash('sha256').update(text).digest('hex');
}

function readHistory() {
  try {
    return JSON.parse(readFileSync(HISTORY_FILE, 'utf8'));
  } catch {
    return [];
  }
}

function fail(msg) {
  console.error(`\n${msg}`);
  process.exit(1);
}

const opts = parseArgs(process.argv.slice(2));
if (opts.help || !opts.file) {
  console.log('node scripts/apply-taskboard-changes.mjs --target staging|production [--dry-run] [--yes] [--board <export.json>] <changes.json>');
  process.exit(opts.help ? 0 : 1);
}
if (!opts.dryRun && !['staging', 'production'].includes(opts.target)) {
  fail('--target staging|production is required (or use --dry-run).');
}

const sourceText = readFileSync(opts.file, 'utf8');
let list;
try {
  list = JSON.parse(sourceText);
} catch (e) {
  fail(`${opts.file} is not valid JSON: ${e.message}`);
}
const project = list.project || 'tether';
const boardFile = opts.board || join(LOCAL_DIR, `${project}_board.json`);
let exportJson = null;
if (existsSync(boardFile)) {
  exportJson = JSON.parse(readFileSync(boardFile, 'utf8'));
  if (exportJson.target !== 'production') {
    console.warn(`Warning: ${boardFile} was exported from ${exportJson.target}, not production.`);
  }
} else {
  console.warn(`No export at ${boardFile}: short ids cannot be resolved. Run node scripts/export-taskboard.mjs first.`);
}
const exportIndex = indexExport(exportJson);

const resolved = resolveChangeList(list, exportIndex);
for (const w of resolved.warnings) console.warn(`Warning: ${w}`);
if (resolved.errors.length) {
  fail(`Change list has ${resolved.errors.length} error(s):\n- ${resolved.errors.join('\n- ')}`);
}

const summary = summarizeChanges(resolved, exportIndex);
const sql = generateSql(resolved, { sourceName: basename(opts.file), sourceHash: sha256(sourceText), summary });
const sqlHash = sha256(sql);
const sqlPath = join('supabase', 'sql', `supabase_${project}_board_changes_${resolved.changeSetId}.sql`);
writeFileSync(sqlPath, sql);

const drafts = renderOpenQuestionDrafts(resolved);
if (drafts) {
  mkdirSync(LOCAL_DIR, { recursive: true });
  const draftPath = join(LOCAL_DIR, `open_question_drafts_${resolved.changeSetId}.md`);
  writeFileSync(draftPath, drafts);
  console.log(`Open Question drafts written to ${draftPath} (not posted).`);
}

console.log(`\nChange list: ${opts.file} (${resolved.changes.length} changes)`);
console.log(`SQL file:    ${sqlPath}`);
console.log(`SQL sha256:  ${sqlHash}`);
if (exportJson) console.log(`Export:      ${boardFile} (${exportJson.target}, ${exportJson.exported_at})`);
console.log('\nDry run, what this will do:');
for (const line of summary) console.log(`  ${line}`);

if (opts.dryRun) {
  console.log('\nDry run only. Nothing was applied.');
  process.exit(0);
}

const history = readHistory();
if (opts.target === 'production') {
  const staged = history.find((h) => h.target === 'staging' && h.ok && h.sql_sha256 === sqlHash);
  if (!staged) {
    fail(
      'Refusing production: this exact SQL file has not been applied to staging successfully.\n' +
        `Run first: node scripts/apply-taskboard-changes.mjs --target staging ${opts.file}`,
    );
  }
  console.log(`\nStaging run found: ${staged.applied_at}.`);
  const ids = referencedExistingIds(resolved);
  if (ids.length) {
    const rows = runReadOnlyQuery(
      'production',
      `select t.id from public.tasks t join public.projects p on p.id = t.project_id
       where p.slug = '${project}' and t.id in (${ids.map((id) => `'${id}'`).join(', ')})`,
    );
    const found = new Set(rows.map((r) => r.id));
    const missing = ids.filter((id) => !found.has(id));
    if (missing.length) {
      fail(`Refusing production: ${missing.length} referenced task(s) do not exist there:\n- ${missing.join('\n- ')}\nRe-export and fix the change list.`);
    }
    console.log(`All ${ids.length} referenced tasks exist on production.`);
  }
}

if (!opts.yes) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(`\nType "${opts.target}" to apply these changes to ${opts.target}: `);
  rl.close();
  if (answer.trim() !== opts.target) fail('Not confirmed. Nothing was applied.');
}

console.log(`\nApplying ${sqlPath} to ${opts.target}...`);
let rows = [];
let ok = false;
let error = null;
try {
  rows = runSqlFile(opts.target, resolve(sqlPath));
  ok = true;
} catch (e) {
  error = e.message;
}

mkdirSync(LOCAL_DIR, { recursive: true });
history.push({
  applied_at: new Date().toISOString(),
  target: opts.target,
  change_list: opts.file,
  change_set_id: resolved.changeSetId,
  sql_file: sqlPath,
  sql_sha256: sqlHash,
  ok,
  error,
  results: rows,
});
writeFileSync(HISTORY_FILE, `${JSON.stringify(history, null, 2)}\n`);

if (!ok) fail(`Apply FAILED on ${opts.target}; the transaction was rolled back.\n${error}`);

console.log('\nResults:');
for (const r of rows) console.log(`  ${r.n}. ${r.op} ${r.task_id || ''}: ${r.result}`);
console.log(`\nApplied to ${opts.target}. Recorded in ${HISTORY_FILE}.`);
if (opts.target === 'staging') {
  console.log(`Next: node scripts/apply-taskboard-changes.mjs --target production ${opts.file}`);
}
console.log('Refresh the export: node scripts/export-taskboard.mjs');
