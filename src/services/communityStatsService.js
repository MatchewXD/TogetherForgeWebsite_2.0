/**
 * Community / Home momentum stats.
 * Prefers get_public_community_stats() (members, ideas, supporters, tasks).
 * Each metric fails open to 0 so the Home UI never shows "n/a".
 */

import { supabase } from '../lib/supabase';
import { initialsFromName } from '../utils/avatarUtils';
import {
  getPublicFundContributors,
  uniqueContributorsFromLocal,
} from './donationsService';

const HOME_ACTIVITY_LIMIT = 6;

/**
 * Home stats change slowly; the server caches them for 60 s too
 * (supabase_launch_spike.sql). Keep one copy per tab for 60 s so moving
 * between pages and back to Home costs no request.
 */
export const HOME_STATS_CACHE_MS = 60_000;
let homeStatsCache = null;

/** Tests only. */
export function resetHomeStatsCacheForTests() {
  homeStatsCache = null;
}
const HOME_TASK_ACTIONS = [
  'claimed',
  'completed',
  'submitted_for_review',
  'review_accepted',
  'published',
  'suggested_task',
];

const TASK_ACTION_LABELS = {
  claimed: 'claimed',
  completed: 'completed',
  submitted_for_review: 'submitted for review',
  review_accepted: 'accepted',
  published: 'published to the public board',
  suggested_task: 'suggested a useful task',
};

function relativeTime(iso) {
  if (!iso) return '';
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return '';
  const sec = Math.max(0, Math.floor((Date.now() - then) / 1000));
  if (sec < 60) return 'just now';
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const day = Math.floor(hr / 24);
  if (day < 7) return `${day}d ago`;
  return new Date(iso).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });
}

function pickNestedProfile(source) {
  if (!source) return null;
  const raw = source.profiles ?? source.profile ?? source;
  if (Array.isArray(raw)) return raw[0] || null;
  if (
    raw &&
    typeof raw === 'object' &&
    (raw.username !== undefined || raw.avatar_url !== undefined)
  ) {
    return raw;
  }
  return null;
}

function mapPerson(profile, fallback = 'Someone') {
  const username = profile?.username || fallback;
  const avatarUrl =
    (typeof profile?.avatar_url === 'string' && profile.avatar_url.trim()) ||
    (typeof profile?.avatarUrl === 'string' && profile.avatarUrl.trim()) ||
    null;
  const pinned = profile?.pinned_badge_key || profile?.pinnedBadgeKey || null;
  return {
    user: username,
    username,
    userInitials: initialsFromName(username),
    avatarUrl,
    avatar_url: avatarUrl,
    pinnedBadgeKey: pinned,
    pinned_badge_key: pinned,
  };
}

function isDraftIdeaRow(idea) {
  if (!idea) return true;
  return String(idea.status || '').trim().toLowerCase() === 'draft';
}

function isPublicTaskRow(row, taskMetaById) {
  if (row?.action === 'suggested_task') return true;
  if (!row?.target_id) return true;
  const meta = taskMetaById.get(String(row.target_id));
  if (!meta) return true;
  if (meta.staffOnly) return false;
  if (meta.archived) return false;
  return String(meta.boardScope || 'public') !== 'staging';
}

/**
 * Merge public task log + published ideas into Home Recent Activity rows.
 * Staging / staff-only tasks and draft ideas stay out.
 */
export function assembleHomeActivity({
  taskRows = [],
  taskMetaById = new Map(),
  ideaRows = [],
  profileMap = {},
  limit = HOME_ACTIVITY_LIMIT,
} = {}) {
  const items = [];

  for (const row of taskRows || []) {
    if (!HOME_TASK_ACTIONS.includes(row.action)) continue;
    if (!isPublicTaskRow(row, taskMetaById)) continue;
    const person = mapPerson(pickNestedProfile(row));
    items.push({
      id: row.id,
      ...person,
      action: TASK_ACTION_LABELS[row.action] || row.action,
      target: row.target_title || 'a task',
      time: relativeTime(row.created_at),
      createdAt: row.created_at,
    });
  }

  for (const row of ideaRows || []) {
    if (isDraftIdeaRow(row)) continue;
    const person = mapPerson(profileMap[row.user_id] || null);
    items.push({
      id: `idea-${row.id}`,
      ...person,
      action: 'submitted an idea',
      target: row.title || 'an idea',
      time: relativeTime(row.created_at),
      createdAt: row.created_at,
    });
  }

  return items
    .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0))
    .slice(0, Math.max(1, Number(limit) || HOME_ACTIVITY_LIMIT));
}

async function loadProfileMap(userIds) {
  const ids = [...new Set((userIds || []).filter(Boolean))];
  if (!ids.length) return {};
  const { data, error } = await supabase
    .from('profiles')
    .select('id, username, avatar_url, pinned_badge_key')
    .in('id', ids);
  if (error) {
    console.warn('[communityStats] activity profiles', error.message);
    return {};
  }
  const map = {};
  for (const row of data || []) map[row.id] = row;
  return map;
}

async function loadPublicTaskMeta(taskIds) {
  const ids = [...new Set((taskIds || []).filter(Boolean))];
  const map = new Map();
  if (!ids.length) return map;
  let { data, error } = await supabase
    .from('tasks')
    .select('id, board_scope, staff_only, archived_at')
    .in('id', ids);
  if (error && /archived_at/i.test(error.message || '')) {
    const retry = await supabase
      .from('tasks')
      .select('id, board_scope, staff_only')
      .in('id', ids);
    data = retry.data;
    error = retry.error;
  }
  if (error && /board_scope|staff_only/i.test(error.message || '')) {
    const retry = await supabase.from('tasks').select('id').in('id', ids);
    data = retry.data;
    error = retry.error;
  }
  if (error) {
    console.warn('[communityStats] activity tasks', error.message);
    return map;
  }
  for (const row of data || []) {
    map.set(String(row.id), {
      boardScope: row.board_scope || 'public',
      staffOnly: Boolean(row.staff_only),
      archived: Boolean(row.archived_at),
    });
  }
  return map;
}

/**
 * The reads behind Recent Activity: public task log, newest published ideas,
 * task visibility and the idea authors' profiles. Each read fails open.
 */
async function loadHomeActivitySources(take) {
  let taskRows = [];
  let ideaRows = [];
  let ideasOk = false;

  try {
    const { data, error } = await supabase
      .from('activity_log')
      .select(
        'id, project_id, user_id, action, target_type, target_id, target_title, created_at, profiles ( username, avatar_url, pinned_badge_key )'
      )
      .in('action', HOME_TASK_ACTIONS)
      .order('created_at', { ascending: false })
      .limit(Math.max(24, take * 4));
    if (error) {
      console.warn('[communityStats] activity_log', error.message);
    } else {
      taskRows = data || [];
    }
  } catch (err) {
    console.warn('[communityStats] activity_log', err);
  }

  try {
    const { data, error } = await supabase
      .from('ideas')
      .select('id, title, user_id, created_at, status')
      .neq('status', 'Draft')
      .order('created_at', { ascending: false })
      .limit(take);
    if (error && /status/i.test(error.message || '')) {
      const retry = await supabase
        .from('ideas')
        .select('id, title, user_id, created_at, status')
        .order('created_at', { ascending: false })
        .limit(take);
      ideaRows = (retry.data || []).filter((row) => !isDraftIdeaRow(row));
      ideasOk = !retry.error;
    } else if (error) {
      console.warn('[communityStats] ideas activity', error.message);
    } else {
      ideaRows = (data || []).filter((row) => !isDraftIdeaRow(row));
      ideasOk = true;
    }
  } catch (err) {
    console.warn('[communityStats] ideas activity', err);
  }

  const taskMetaById = await loadPublicTaskMeta(
    taskRows.map((r) => r.target_id)
  );
  const profileMap = await loadProfileMap(ideaRows.map((r) => r.user_id));
  return { taskRows, taskMetaById, ideaRows, ideasOk, profileMap };
}

/**
 * Live Recent Activity for the Home page (public board + published ideas).
 * Never returns demo names — empty list if nothing is public yet.
 */
export async function getHomeRecentActivity({ limit = HOME_ACTIVITY_LIMIT } = {}) {
  const take = Math.max(1, Number(limit) || HOME_ACTIVITY_LIMIT);
  const sources = await loadHomeActivitySources(take);
  return assembleHomeActivity({ ...sources, limit: take });
}

/**
 * Newest published idea for Home › Happening now, from rows the Recent
 * Activity read already loaded (no extra request).
 * @returns {{ id: string, title: string, author: string|null }|null}
 */
export function pickNewestIdea(ideaRows = [], profileMap = {}) {
  const row = [...(ideaRows || [])]
    .filter((r) => r && r.id != null && !isDraftIdeaRow(r))
    .sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0))[0];
  if (!row) return null;
  const title = String(row.title || '').trim();
  const author = String(profileMap?.[row.user_id]?.username || '').trim();
  return {
    id: String(row.id),
    title: title || 'Untitled idea',
    author: author || null,
  };
}

function isFutureOrUnset(iso, now) {
  if (!iso) return true;
  const ms = new Date(iso).getTime();
  return !Number.isFinite(ms) || ms > now;
}

/** First live poll that has not passed its closing time. */
export function pickCurrentPoll(rows = [], now = Date.now()) {
  const row = (rows || []).find(
    (r) =>
      r &&
      r.id != null &&
      String(r.status || '').toLowerCase() === 'live' &&
      isFutureOrUnset(r.closes_at, now)
  );
  if (!row) return null;
  return {
    kind: 'poll',
    id: String(row.id),
    title: String(row.title || '').trim() || 'Untitled poll',
  };
}

/** Newest open question still taking answers. */
export function pickOpenQuestion(rows = [], now = Date.now()) {
  const row = (rows || []).find(
    (r) =>
      r &&
      r.id != null &&
      String(r.status || 'open').toLowerCase() === 'open' &&
      isFutureOrUnset(r.closes_at, now)
  );
  if (!row) return null;
  return {
    kind: 'question',
    id: String(row.id),
    title: String(row.title || '').trim() || 'Untitled question',
  };
}

async function loadCurrentPoll(now) {
  try {
    const { data, error } = await supabase
      .from('polls')
      .select('id, title, status, closes_at')
      .eq('status', 'live')
      .order('created_at', { ascending: false })
      .limit(3);
    if (error) {
      console.warn('[communityStats] current poll', error.message);
      return null;
    }
    return pickCurrentPoll(data || [], now);
  } catch (err) {
    console.warn('[communityStats] current poll', err);
    return null;
  }
}

async function loadOpenQuestion(now) {
  try {
    const { data, error } = await supabase
      .from('open_questions')
      .select('id, title, status, closes_at')
      .eq('status', 'open')
      .order('created_at', { ascending: false })
      .limit(5);
    if (error) {
      console.warn('[communityStats] open question', error.message);
      return null;
    }
    return pickOpenQuestion(data || [], now);
  } catch (err) {
    console.warn('[communityStats] open question', err);
    return null;
  }
}

/**
 * Current poll (when polls are on), else the newest open question.
 * At most two small reads; the question is read only if no poll is live.
 */
export async function loadCurrentPollOrQuestion({
  pollsEnabled = false,
  now = Date.now(),
} = {}) {
  if (pollsEnabled) {
    const poll = await loadCurrentPoll(now);
    if (poll) return poll;
  }
  return loadOpenQuestion(now);
}

let homeFeedCache = null;

/** Tests only. */
export function resetHomeFeedCacheForTests() {
  homeFeedCache = null;
}

/**
 * Everything Home shows under Community Pulse apart from the stats:
 * Recent Activity plus the Happening now newest idea and current poll or
 * open question. Loaded once per page view and kept 60 s per tab, like the
 * stats. In rush mode (spike) no poll/question read is made.
 *
 * @returns {Promise<{
 *   activity: object[],
 *   newestIdea: { id: string, title: string, author: string|null }|null,
 *   ideasLoaded: boolean,
 *   current: { kind: 'poll'|'question', id: string, title: string }|null,
 * }>}
 */
export async function getHomeFeed({
  limit = HOME_ACTIVITY_LIMIT,
  pollsEnabled = false,
  spike = false,
  now = Date.now(),
} = {}) {
  if (
    homeFeedCache &&
    now - homeFeedCache.at < HOME_STATS_CACHE_MS &&
    homeFeedCache.key === `${limit}:${pollsEnabled}`
  ) {
    return homeFeedCache.value;
  }
  const take = Math.max(1, Number(limit) || HOME_ACTIVITY_LIMIT);
  const [sources, current] = await Promise.all([
    loadHomeActivitySources(take),
    spike
      ? Promise.resolve(null)
      : loadCurrentPollOrQuestion({ pollsEnabled, now }),
  ]);
  const value = {
    activity: assembleHomeActivity({ ...sources, limit: take }),
    newestIdea: pickNewestIdea(sources.ideaRows, sources.profileMap),
    ideasLoaded: Boolean(sources.ideasOk),
    current,
  };
  // A rush-mode answer skipped the poll/question read: don't keep it, so the
  // row fills in on the next visit once the rush is over.
  if (!spike) {
    homeFeedCache = { at: now, key: `${limit}:${pollsEnabled}`, value };
  }
  return value;
}

/** @returns {Promise<number>} */
async function exactCount(table, apply = (q) => q) {
  try {
    let query = supabase.from(table).select('id', { count: 'exact', head: true });
    query = apply(query) || query;
    const { count, error } = await query;
    if (error) {
      console.warn(`[communityStats] ${table} count failed:`, error.message || error);
      return 0;
    }
    return typeof count === 'number' ? count : 0;
  } catch (err) {
    console.warn(`[communityStats] ${table} count error:`, err);
    return 0;
  }
}

function uniqueLocalSupporters() {
  const named = [
    ...uniqueContributorsFromLocal('studio'),
    ...uniqueContributorsFromLocal('runway'),
  ];
  const keys = new Set();
  for (const row of named) {
    const key = String(row.username || row.displayName || '')
      .trim()
      .toLowerCase();
    if (key) keys.add(`name:${key}`);
  }
  return keys.size;
}

async function countSupportersFallback() {
  try {
    const [studio, runway] = await Promise.all([
      getPublicFundContributors('studio'),
      getPublicFundContributors('runway'),
    ]);
    const keys = new Set();
    for (const row of [...(studio.items || []), ...(runway.items || [])]) {
      const key = String(row.username || row.displayName || '')
        .trim()
        .toLowerCase();
      if (key) keys.add(`name:${key}`);
    }
    if (keys.size > 0) return keys.size;
  } catch (err) {
    console.warn('[communityStats] supporter fallback failed:', err);
  }
  return uniqueLocalSupporters();
}

async function fallbackStats() {
  const [members, ideasSubmitted, supporters, tasksCompleted] =
    await Promise.all([
      exactCount('profiles'),
      exactCount('ideas', (q) => q.neq('status', 'Draft')),
      countSupportersFallback(),
      exactCount('tasks', (q) => q.eq('status', 'Completed')),
    ]);
  const ideas =
    ideasSubmitted > 0 ? ideasSubmitted : await exactCount('ideas');
  const tasks =
    tasksCompleted > 0
      ? tasksCompleted
      : await exactCount('task_claims', (q) => q.eq('status', 'Completed'));
  return {
    members,
    ideasSubmitted: ideas,
    supporters,
    tasksCompleted: tasks,
    openTasks: null,
    source: 'fallback',
  };
}

/**
 * Claimable public tasks (supabase_launch_spike.sql, count_claimable_public_tasks).
 * null when the server doesn't send it yet (older SQL) so Home shows a fallback.
 */
export function parseOpenTasks(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.floor(n);
}

function mapRpc(row) {
  return {
    members: Number(row.members) || 0,
    ideasSubmitted: Number(row.ideas_submitted ?? row.ideasSubmitted) || 0,
    supporters: Number(row.supporters) || 0,
    tasksCompleted: Number(
      row.tasks_completed ?? row.tasksCompleted ?? 0
    ),
    openTasks: parseOpenTasks(row.open_tasks ?? row.openTasks),
    source: 'supabase',
  };
}

/**
 * Live Community Pulse stats for the Home page.
 * @returns {Promise<{
 *   members: number,
 *   ideasSubmitted: number,
 *   supporters: number,
 *   tasksCompleted: number,
 *   openTasks: number|null,
 *   source: 'supabase'|'fallback',
 * }>}
 */
export async function getHomeCommunityStats({ now = Date.now() } = {}) {
  if (homeStatsCache && now - homeStatsCache.at < HOME_STATS_CACHE_MS) {
    return homeStatsCache.value;
  }
  const value = await loadHomeCommunityStats();
  // Only a real server answer is cached; the fallback retries next time.
  if (value.source === 'supabase') homeStatsCache = { at: now, value };
  return value;
}

async function loadHomeCommunityStats() {
  try {
    const { data, error } = await supabase.rpc('get_public_community_stats');
    if (!error && data && typeof data === 'object') {
      const mapped = mapRpc(data);
      if (
        mapped.members > 0 ||
        mapped.ideasSubmitted > 0 ||
        mapped.supporters > 0 ||
        mapped.tasksCompleted > 0
      ) {
        return mapped;
      }
    }
    if (error) {
      console.warn(
        '[communityStats] RPC failed:',
        error.message || error
      );
    }
  } catch (err) {
    console.warn('[communityStats] RPC error:', err);
  }
  return fallbackStats();
}

export const communityStatsService = {
  getHomeCommunityStats,
  getHomeRecentActivity,
  getHomeFeed,
};

export default communityStatsService;
