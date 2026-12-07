/**
 * What counts as a contribution (Forge #495).
 *
 * The database is the source of truth: `contribution_items(user)` in
 * supabase/sql/supabase_contribution_counts.sql builds both the profile list
 * (`list_public_contributions`) and the stored total
 * (`profile_contribution_counts`), so the list and the number never disagree.
 * These rules mirror that SQL for the client (filter chips, labels and the
 * fallback list used before the SQL is applied). contributions.test.js checks
 * that the SQL still uses every rule below.
 *
 * Counted, one item each:
 *  - task: a completed task claim (memorial key `task-claim:`).
 *  - idea: an idea the person posted (`idea:`). Draft ideas never count:
 *    they are private to their author and staff (Forge #535). A credit for an
 *    idea that was later deleted still counts, shown as "Idea (removed)".
 *  - showcase: an approved Community Showcase post (`showcase:`).
 *  - media: an Official Media video credit (`official-media:`).
 *  - feedback: a community feedback or playtest credit given by staff.
 *  - credit: any other public memorial or Staff Grant Credit (moderation,
 *    organizing, off-site development, ...).
 *  - support: a completed gift the person did not make anonymous. Amounts
 *    are never shown.
 *
 * Not counted: anonymous gifts and credits, credits staff archived, active
 * (unfinished) task claims, votes, comments and likes.
 */

import { publicProfilePath } from '../utils/profileLinks';

export const CONTRIBUTIONS_ANCHOR = 'contributions';

/** Rows per page on the profile ("Show more" loads the next page). */
export const CONTRIBUTIONS_PAGE_SIZE = 20;

/** Most rows the list RPC returns per call (mirrors the SQL cap). */
export const CONTRIBUTIONS_MAX_PAGE_SIZE = 50;

/** Memorial source_key prefixes and the kind each one counts as. */
export const CONTRIBUTION_SOURCE_PREFIXES = Object.freeze([
  { prefix: 'task-claim:', kind: 'task' },
  { prefix: 'idea:', kind: 'idea' },
  { prefix: 'showcase:', kind: 'showcase' },
  { prefix: 'official-media:', kind: 'media' },
]);

/** Community subcategories that count as feedback / playtesting. */
export const FEEDBACK_SUBCATEGORIES = Object.freeze([
  'feedback',
  'playtesting',
  'playtest',
]);

/**
 * Idea status that keeps an idea private. Same test as the ideas read policy
 * (supabase_launch_prep.sql) and contribution_items():
 * `lower(coalesce(status, '')) <> 'draft'`.
 */
export const DRAFT_IDEA_STATUS = 'draft';

/** True when an idea with this status may be credited and shown publicly. */
export function isPublicIdeaStatus(status) {
  return String(status ?? '').toLowerCase() !== DRAFT_IDEA_STATUS;
}

/** Idea id from an `idea:<id>` memorial key, or null. */
export function ideaIdFromSourceKey(sourceKey) {
  const m = /^idea:(\d{1,18})$/.exec(String(sourceKey ?? ''));
  return m ? m[1] : null;
}

/** Filter chips, in display order. */
export const CONTRIBUTION_KINDS = Object.freeze([
  { id: 'task', label: 'Tasks', singular: 'Task' },
  { id: 'idea', label: 'Ideas', singular: 'Idea' },
  { id: 'feedback', label: 'Feedback & playtests', singular: 'Feedback' },
  { id: 'showcase', label: 'Showcase', singular: 'Showcase' },
  { id: 'media', label: 'Official media', singular: 'Official media' },
  { id: 'credit', label: 'Credits', singular: 'Credit' },
  { id: 'support', label: 'Support', singular: 'Support' },
]);

const KIND_IDS = new Set(CONTRIBUTION_KINDS.map((k) => k.id));

export function isContributionKind(kind) {
  return KIND_IDS.has(kind);
}

export function contributionKindLabel(kind) {
  return CONTRIBUTION_KINDS.find((k) => k.id === kind)?.singular || 'Contribution';
}

/**
 * Kind of a memorial credit row (project_contributions), or null when the
 * row does not count (donation mirror, anonymous, archived).
 */
export function classifyMemorialCredit(row) {
  if (!row) return null;
  if (row.archived_at || row.archivedAt) return null;
  if (row.is_anonymous || row.isAnonymous) return null;
  const category = String(row.category || '').toLowerCase();
  if (category === 'donations') return null;
  const key = String(row.source_key ?? row.sourceKey ?? '');
  for (const { prefix, kind } of CONTRIBUTION_SOURCE_PREFIXES) {
    if (key.startsWith(prefix)) return kind;
  }
  const sub = String(row.subcategory || '').trim().toLowerCase();
  if (category === 'community' && FEEDBACK_SUBCATEGORIES.includes(sub)) {
    return 'feedback';
  }
  return 'credit';
}

/** "1 contribution" / "42 contributions". */
export function formatContributionCount(n) {
  const count = Math.max(0, Math.floor(Number(n) || 0));
  return `${count.toLocaleString('en-US')} contribution${count === 1 ? '' : 's'}`;
}

/** Profile path that lands on the Contributions section, or null. */
export function contributionsPath(username) {
  const base = publicProfilePath(username);
  return base ? `${base}#${CONTRIBUTIONS_ANCHOR}` : null;
}
