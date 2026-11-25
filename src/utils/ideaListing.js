/**
 * Sort and filter options for the public Ideas listing (GameIdeas page,
 * ideasService.getIdeasListingPage), plus the Trending score rule.
 */

/** Sort dropdown, in display order. `votes` is the all-time like count. */
export const IDEA_SORT_OPTIONS = [
  { value: 'trending', label: 'Trending' },
  { value: 'newest', label: 'Newest' },
  { value: 'votes', label: 'Most Liked' },
  { value: 'title', label: 'Title A–Z' },
];

export const DEFAULT_IDEA_SORT = 'newest';

/** Heat / TF-engagement filters. First option is the control label. */
export const IDEA_FILTER_OPTIONS = [
  { value: 'all', label: 'Filters' },
  { value: 'UnderReview', label: 'Under Review' },
  { value: 'Promising', label: 'Promising' },
  { value: 'Adopted', label: 'Adopted by Together Forge' },
];

const SORT_ALIASES = {
  discussed: 'newest',
  popular: 'votes',
};

/** Map a `?sort=` value to a supported sort (old values keep working). */
export function normalizeIdeaSort(raw) {
  const value = String(raw || '').trim();
  const mapped = SORT_ALIASES[value] || value;
  return IDEA_SORT_OPTIONS.some((opt) => opt.value === mapped)
    ? mapped
    : DEFAULT_IDEA_SORT;
}

/**
 * Map a `?status=` value to a supported filter. Removed filters (Hot) and
 * old statuses fall back to no filter.
 */
export function normalizeIdeaStatusFilter(raw) {
  const value = String(raw || '').trim();
  return IDEA_FILTER_OPTIONS.some((opt) => opt.value === value)
    ? value
    : 'all';
}

/*
 * Trending score (time decay, like Reddit / Hacker News).
 * The database computes the real score hourly in
 * public.refresh_idea_trending_scores() (supabase/sql/supabase_ideas_trending.sql);
 * keep these numbers in sync with the constants there.
 */
/** A like loses half its weight every this many hours. */
export const TRENDING_HALF_LIFE_HOURS = 72;
/** Likes older than this many days are ignored. */
export const TRENDING_MAX_AGE_DAYS = 30;

const HOUR_MS = 60 * 60 * 1000;

/**
 * score = sum over likes of 0.5 ^ (age_in_hours / half-life), ignoring likes
 * older than the cutoff.
 *
 * @param {Array<string|number|Date>} likeTimes like created_at values
 * @param {number|Date} [now]
 */
export function computeTrendingScore(likeTimes, now = Date.now()) {
  const nowMs = now instanceof Date ? now.getTime() : Number(now);
  const maxAgeHours = TRENDING_MAX_AGE_DAYS * 24;
  let score = 0;
  for (const t of likeTimes || []) {
    const ms = t instanceof Date ? t.getTime() : new Date(t).getTime();
    if (!Number.isFinite(ms)) continue;
    const ageHours = Math.max(0, (nowMs - ms) / HOUR_MS);
    if (ageHours >= maxAgeHours) continue;
    score += 0.5 ** (ageHours / TRENDING_HALF_LIFE_HOURS);
  }
  return score;
}
