/**
 * Per-person contributions (Forge #495): the paged profile list and the
 * stored totals. Rules: src/constants/contributions.js;
 * SQL: supabase/sql/supabase_contribution_counts.sql.
 */

import { supabase } from '../lib/supabase';
import {
  CONTRIBUTIONS_PAGE_SIZE,
  CONTRIBUTIONS_MAX_PAGE_SIZE,
  classifyMemorialCredit,
  ideaIdFromSourceKey,
  isContributionKind,
  isPublicIdeaStatus,
} from '../constants/contributions';

/** Max ids per `in()` filter so the request URL stays short. */
const COUNT_ID_CHUNK = 100;

function isMissingDbObject(error) {
  if (!error) return false;
  const text = `${error.code || ''} ${error.message || ''}`;
  return /PGRST202|PGRST205|42883|42P01|does not exist|schema cache|could not find/i.test(
    text
  );
}

function clampLimit(limit) {
  const n = Math.floor(Number(limit) || CONTRIBUTIONS_PAGE_SIZE);
  return Math.min(Math.max(n, 1), CONTRIBUTIONS_MAX_PAGE_SIZE);
}

/** Map one list RPC row to the shape the profile renders. */
export function mapContributionRow(row) {
  if (!row) return null;
  return {
    key: row.item_key,
    kind: isContributionKind(row.kind) ? row.kind : 'credit',
    title: row.title || 'Contribution',
    projectTitle: row.project_title || null,
    projectSlug: row.project_slug || null,
    linkPath:
      typeof row.link_path === 'string' && row.link_path.startsWith('/')
        ? row.link_path
        : null,
    occurredAt: row.occurred_at || null,
  };
}

/** Fallback row (memorial ledger read directly) while the RPC is missing. */
export function mapMemorialFallbackRow(row) {
  const kind = classifyMemorialCredit(row);
  if (!kind) return null;
  const project = row.projects || null;
  const sourceKey = row.source_key || `credit:${row.id}`;
  let title = row.role_label || row.subcategory || 'Contribution';
  let projectTitle =
    project?.title || row.project_title_snapshot || 'Together Forge';
  let projectSlug = project?.slug || null;
  let linkPath = projectSlug ? `/projects/${projectSlug}` : null;
  if (kind === 'task') {
    title = 'Completed task';
  } else if (kind === 'idea') {
    title = 'Idea';
    projectTitle = 'Ideas';
    projectSlug = null;
    const id = ideaIdFromSourceKey(sourceKey);
    linkPath = id ? `/ideas/${id}` : null;
  } else if (kind === 'showcase') {
    title = 'Community Showcase post';
    projectTitle = 'Community Showcase';
    projectSlug = null;
    linkPath = '/showcase';
  } else if (kind === 'media') {
    title = row.project_title_snapshot || row.role_label || 'Official Media';
    projectTitle = 'Official Media';
    projectSlug = null;
    linkPath = '/media';
  }
  return {
    key: sourceKey,
    kind,
    title,
    projectTitle,
    projectSlug,
    linkPath,
    occurredAt: row.created_at || null,
  };
}

/**
 * Ids (as strings) of the given ideas that are published, i.e. readable and
 * not a draft (Forge #535). The fallback reads the ledger directly, so it must
 * not show a draft's link or count it. An idea this query cannot see is
 * dropped too: for a visitor that may be someone else's draft. Fails closed.
 */
async function publishedIdeaIds(ids) {
  const published = new Set();
  if (!ids.length) return published;
  const { data, error } = await supabase
    .from('ideas')
    .select('id, status')
    .in('id', ids);
  if (error) {
    if (!isMissingDbObject(error)) {
      console.warn('[contributions] fallback ideas', error.message || error);
    }
    return published;
  }
  for (const row of data || []) {
    if (row?.id != null && isPublicIdeaStatus(row.status)) {
      published.add(String(row.id));
    }
  }
  return published;
}

async function listFromMemorialFallback(userId, { kind, limit, offset }) {
  const { data, error } = await supabase
    .from('project_contributions')
    .select(
      'id, category, subcategory, role_label, source_key, project_title_snapshot, is_anonymous, archived_at, created_at, projects:project_id ( title, slug )'
    )
    .eq('user_id', userId)
    .is('archived_at', null)
    .eq('is_anonymous', false)
    .neq('category', 'donations')
    .order('created_at', { ascending: false })
    .range(offset, offset + limit);
  if (error) {
    if (!isMissingDbObject(error)) {
      console.warn('[contributions] memorial fallback', error.message || error);
    }
    return { items: [], hasMore: false };
  }
  const mapped = (data || []).map(mapMemorialFallbackRow).filter(Boolean);
  const ideaIds = [
    ...new Set(
      mapped
        .filter((r) => r.kind === 'idea')
        .map((r) => ideaIdFromSourceKey(r.key))
        .filter(Boolean)
    ),
  ];
  const published = await publishedIdeaIds(ideaIds);
  const rows = mapped.filter(
    (r) => r.kind !== 'idea' || published.has(ideaIdFromSourceKey(r.key))
  );
  const filtered = kind ? rows.filter((r) => r.kind === kind) : rows;
  return {
    items: filtered.slice(0, limit),
    hasMore: (data || []).length > limit,
  };
}

/**
 * One page of a person's contributions, newest first.
 * @returns {Promise<{ items: Array, hasMore: boolean }>}
 */
export async function listPublicContributions(
  userId,
  { kind = null, limit = CONTRIBUTIONS_PAGE_SIZE, offset = 0 } = {}
) {
  const uid = String(userId || '').trim();
  if (!uid) return { items: [], hasMore: false };
  const pageSize = clampLimit(limit);
  const from = Math.max(0, Math.floor(Number(offset) || 0));
  const kindFilter = isContributionKind(kind) ? kind : null;

  // Ask for one extra row to know whether "Show more" is needed.
  const fetchSize = Math.min(pageSize + 1, CONTRIBUTIONS_MAX_PAGE_SIZE);
  const { data, error } = await supabase.rpc('list_public_contributions', {
    p_user_id: uid,
    p_kind: kindFilter,
    p_limit: fetchSize,
    p_offset: from,
  });

  if (error) {
    if (isMissingDbObject(error)) {
      return listFromMemorialFallback(uid, {
        kind: kindFilter,
        limit: pageSize,
        offset: from,
      });
    }
    throw error;
  }

  const rows = (data || []).map(mapContributionRow).filter(Boolean);
  return {
    items: rows.slice(0, pageSize),
    hasMore: rows.length > pageSize,
  };
}

/**
 * Stored totals for many people at once.
 * @returns {Promise<Map<string, number>>} userId -> total (missing = unknown)
 */
export async function getContributionCounts(userIds = []) {
  const ids = [
    ...new Set(
      (userIds || []).map((id) => String(id || '').trim()).filter(Boolean)
    ),
  ];
  const counts = new Map();
  if (!ids.length) return counts;

  const chunks = [];
  for (let i = 0; i < ids.length; i += COUNT_ID_CHUNK) {
    chunks.push(ids.slice(i, i + COUNT_ID_CHUNK));
  }

  const results = await Promise.all(
    chunks.map((chunk) =>
      supabase
        .from('profile_contribution_counts')
        .select('user_id, total')
        .in('user_id', chunk)
    )
  );

  for (const { data, error } of results) {
    if (error) {
      if (!isMissingDbObject(error)) {
        console.warn('[contributions] counts', error.message || error);
      }
      continue;
    }
    for (const row of data || []) {
      if (row?.user_id) counts.set(row.user_id, Number(row.total) || 0);
    }
  }
  return counts;
}

/**
 * One person's stored total, or null when it is not available yet.
 */
export async function getContributionCount(userId) {
  const uid = String(userId || '').trim();
  if (!uid) return null;
  const { data, error } = await supabase
    .from('profile_contribution_counts')
    .select('total')
    .eq('user_id', uid)
    .maybeSingle();
  if (error) {
    if (!isMissingDbObject(error)) {
      console.warn('[contributions] count', error.message || error);
    }
    return null;
  }
  // No row yet means nothing has been recorded for this person.
  return data ? Number(data.total) || 0 : 0;
}

export const contributionsService = {
  listPublicContributions,
  getContributionCounts,
  getContributionCount,
};

export default contributionsService;
