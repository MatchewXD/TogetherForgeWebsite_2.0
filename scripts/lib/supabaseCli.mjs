/**
 * Small wrapper around the Supabase CLI (`supabase db query --linked`) for the
 * task-board scripts. Each call runs in a throwaway work directory that is
 * linked to the chosen project, so the repo's own `supabase link` is never
 * changed.
 *
 * - runReadOnlyQuery: SELECT/WITH only. The text is checked before it is sent
 *   and it runs inside `begin transaction read only`, so Postgres itself
 *   rejects any write.
 * - runSqlFile: runs a whole SQL file (used only by apply-taskboard-changes).
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const PROJECT_REFS = {
  staging: 'qoriotympchrtxhjcfux',
  production: 'lbstantgrrrupzeasndg',
};

export function refForTarget(target) {
  const ref = PROJECT_REFS[target];
  if (!ref) {
    throw new Error(`Unknown target "${target}". Use staging or production.`);
  }
  return ref;
}

/** Remove comments and quoted text so keyword checks only see SQL code. */
export function stripSqlNoise(sql) {
  return String(sql)
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/'(?:[^']|'')*'/g, "''")
    .replace(/"(?:[^"]|"")*"/g, '""');
}

const WRITE_WORDS = [
  'insert', 'update', 'delete', 'merge', 'upsert', 'alter', 'drop', 'create',
  'grant', 'revoke', 'truncate', 'copy', 'call', 'do', 'set', 'reset', 'lock',
  'vacuum', 'analyze', 'cluster', 'reindex', 'comment', 'refresh', 'execute',
  'prepare', 'listen', 'notify', 'begin', 'commit', 'rollback', 'savepoint',
  'security', 'nextval', 'setval', 'pg_terminate_backend', 'pg_cancel_backend',
  'lo_import', 'lo_export', 'dblink',
];

/**
 * Throws unless `sql` is a single SELECT (or WITH ... SELECT) statement with no
 * write keywords. Belt and braces: the query also runs in a read-only
 * transaction.
 */
export function assertReadOnlySql(sql) {
  const code = stripSqlNoise(sql).trim().replace(/;\s*$/, '');
  if (!code) throw new Error('Empty query.');
  if (code.includes(';')) {
    throw new Error('Read-only queries must be a single statement.');
  }
  if (!/^(select|with)\b/i.test(code)) {
    throw new Error('Read-only queries must start with SELECT or WITH.');
  }
  for (const word of WRITE_WORDS) {
    if (new RegExp(`\\b${word}\\b`, 'i').test(code)) {
      throw new Error(`Read-only query refused: it contains "${word}".`);
    }
  }
  return code;
}

export function wrapReadOnly(sql) {
  const code = String(sql).trim().replace(/;\s*$/, '');
  return `begin transaction read only;\n${code};\ncommit;\n`;
}

/** The CLI prints JSON (sometimes after a status line); return the parsed object. */
export function parseCliJson(stdout) {
  const text = String(stdout || '');
  const start = text.indexOf('{');
  if (start < 0) throw new Error(`No JSON in Supabase CLI output:\n${text.slice(0, 500)}`);
  return JSON.parse(text.slice(start));
}

function withLinkedWorkdir(ref, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'tf-taskboard-'));
  try {
    mkdirSync(join(dir, 'supabase', '.temp'), { recursive: true });
    writeFileSync(join(dir, 'supabase', '.temp', 'project-ref'), ref);
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function runCli(workdir, sqlFile) {
  const args = ['db', 'query', '--linked', '--workdir', workdir, '--output-format', 'json', '-f', sqlFile];
  const isWin = process.platform === 'win32';
  const spawnOpts = { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 };
  // On Windows the CLI is an npm .cmd shim, which needs a shell. The only
  // arguments are fixed flags and temp-file paths (quoted), never SQL text.
  const res = isWin
    ? spawnSync(['supabase', ...args.map((a) => `"${a}"`)].join(' '), { ...spawnOpts, shell: true })
    : spawnSync('supabase', args, spawnOpts);
  if (res.error) throw res.error;
  if (res.status !== 0) {
    throw new Error(`supabase db query failed (exit ${res.status}):\n${res.stderr || res.stdout}`);
  }
  return parseCliJson(res.stdout);
}

/** Run one SELECT against the target project, read-only. Returns rows. */
export function runReadOnlyQuery(target, sql) {
  assertReadOnlySql(sql);
  const ref = refForTarget(target);
  return withLinkedWorkdir(ref, (dir) => {
    const file = join(dir, 'query.sql');
    writeFileSync(file, wrapReadOnly(sql));
    return runCli(dir, file).rows || [];
  });
}

/** Run a SQL file against the target project. Writes allowed. Returns rows of the last statement. */
export function runSqlFile(target, sqlFile) {
  const ref = refForTarget(target);
  return withLinkedWorkdir(ref, (dir) => runCli(dir, sqlFile).rows || []);
}
