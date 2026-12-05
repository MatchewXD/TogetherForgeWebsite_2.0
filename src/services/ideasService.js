import { supabase } from '../lib/supabase';
import { ideaTagsService } from './ideaTagsService';
import {
  getParentIdeaId,
  humanizeParentLinkError,
  normalizeParentIdeaId,
} from '../utils/ideaRelations';
import {
  asUserError,
  humanizeAbuseError,
  isMissingRpcError,
} from '../utils/abuseErrors';
import { rpcWithFreshAuth } from '../utils/ensureAuthSession';
import {
  canonicalProjectSlug,
  expandProjectSlugAliases,
  HOT_MIN_VOTES,
  PROMISING_MIN_VOTES,
} from '../utils/ideaStatus';

/** Optional supporting image on ideas */
export const IDEA_IMAGE_BUCKET = 'idea-images';
export const IDEA_IMAGE_MAX_BYTES = 5 * 1024 * 1024; // 5MB
export const IDEA_IMAGE_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
];

/**
 * Normalize a profiles row into a stable creator/commenter shape.
 * Always includes both avatar_url and avatarUrl for UI flexibility.
 */
export function mapProfile(profile, fallbackName = 'Member') {
  if (!profile) {
    return {
      username: fallbackName,
      avatar_url: null,
      avatarUrl: null,
      pinned_badge_key: null,
      pinnedBadgeKey: null,
    };
  }
  const username = profile.username || fallbackName;
  const avatar_url =
    (typeof profile.avatar_url === 'string' && profile.avatar_url.trim()) ||
    (typeof profile.avatarUrl === 'string' && profile.avatarUrl.trim()) ||
    null;
  const pinned =
    profile.pinned_badge_key || profile.pinnedBadgeKey || null;

  return {
    id: profile.id || null,
    username,
    avatar_url,
    avatarUrl: avatar_url,
    pinned_badge_key: pinned,
    pinnedBadgeKey: pinned,
  };
}

/** Build id → profile map from a profiles query result. */
export function buildProfileMap(profiles = []) {
  return Object.fromEntries(
    (profiles || []).map((p) => [p.id, mapProfile(p)])
  );
}

/** Public-facing vote total (delayed / bucketed when the column exists). */
export function displayIdeaVotes(idea) {
  if (!idea) return 0;
  const raw =
    idea.votes_public != null && idea.votes_public !== ''
      ? idea.votes_public
      : idea.votes;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** Replace raw `votes` with the public figure so listings cannot leak exact counts. */
export function mapPublicIdeaMetrics(idea) {
  if (!idea) return idea;
  return { ...idea, votes: displayIdeaVotes(idea) };
}

/** Page size for the public Ideas hub (server-side fetch). */
export const IDEAS_PAGE_SIZE = 12;

/**
 * Strip characters that break PostgREST `or=()` values.
 * @param {unknown} raw
 */
export function escapePostgrestOrValue(raw) {
  return String(raw || '')
    .replace(/[%_,()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Attach creator profiles to idea rows. */
export function attachCreators(ideas = [], profileMap = {}) {
  return (ideas || []).map((idea) => ({
    ...mapPublicIdeaMetrics(idea),
    creator: idea.user_id
      ? profileMap[idea.user_id] || mapProfile(null, 'Member')
      : null,
  }));
}

/** Attach author profiles to comment rows. */
export function attachCommentProfiles(comments = [], profileMap = {}) {
  return (comments || []).map((c) => ({
    ...c,
    profiles: c.user_id
      ? profileMap[c.user_id] || mapProfile(null, 'User')
      : mapProfile(null, 'Anonymous'),
  }));
}

/**
 * Collect string keys that may identify a project on ideas.project_id
 * (slug, uuid, or both).
 */
export function normalizeProjectKeys(projectKey) {
  if (!projectKey) return [];
  const raw = [];
  if (typeof projectKey === 'string' || typeof projectKey === 'number') {
    const s = String(projectKey).trim();
    if (s) raw.push(s);
  } else {
    raw.push(
      ...[projectKey.slug, projectKey.id, projectKey.project_id]
        .filter((v) => v != null && String(v).trim() !== '')
        .map((v) => String(v).trim())
    );
  }
  const keys = [];
  for (const item of raw) {
    const aliases = expandProjectSlugAliases(item);
    if (aliases.length) keys.push(...aliases);
    else keys.push(item);
  }
  return [...new Set(keys)];
}

/**
 * getIdeasForProject: when the exact project_id filter finds nothing, only the
 * newest this-many ideas are checked for a key mismatch (never the whole table).
 */
export const PROJECT_IDEAS_FALLBACK_LIMIT = 200;

/** Whether an idea row belongs to any of the given project keys. */
export function ideaMatchesProject(idea, keys = []) {
  if (!idea || !keys.length) return false;
  const keySet = new Set(
    keys.flatMap((k) =>
      expandProjectSlugAliases(k).map((s) => String(s).trim().toLowerCase())
    )
  );
  const candidates = [
    idea.project_id,
    idea.projectId,
    idea.project,
    idea.project_slug,
    idea.projectSlug,
  ]
    .filter((v) => v != null && String(v).trim() !== '')
    .flatMap((v) => expandProjectSlugAliases(v))
    .map((v) => String(v).trim().toLowerCase());
  return candidates.some((c) => keySet.has(c));
}

/**
 * Build guided_data JSONB from the guided wizard / edit form.
 *
 * Multi-entry: features (array of {name, description}), additional_notes (string[])
 * Single optional: art_style, target_platforms, core_loop_length, primary_inspiration,
 * estimated_scope, twitch_community, environmental_storytelling, economy_system, story_narrative
 */
export function buildGuidedData(raw = {}) {
  const existing =
    raw.guided_data && typeof raw.guided_data === 'object' && !Array.isArray(raw.guided_data)
      ? raw.guided_data
      : {};

  const trim = (v) => {
    if (v == null) return null;
    const s = String(v).trim();
    return s || null;
  };

  // Features: prefer form array, then guided_data, filter empties
  let features = [];
  if (Array.isArray(raw.features)) {
    features = raw.features
      .map((f) => {
        if (typeof f === 'string') {
          const t = f.trim();
          return t ? { name: '', description: t } : null;
        }
        if (f && typeof f === 'object') {
          const name = trim(f.name) || '';
          const description = trim(f.description) || '';
          if (!name && !description) return null;
          return { name, description };
        }
        return null;
      })
      .filter(Boolean);
  } else if (Array.isArray(existing.features)) {
    features = existing.features
      .map((f) => {
        if (typeof f === 'string') {
          const t = f.trim();
          return t ? { name: '', description: t } : null;
        }
        if (f && (f.name || f.description)) {
          return {
            name: trim(f.name) || '',
            description: trim(f.description) || '',
          };
        }
        return null;
      })
      .filter(Boolean);
  }

  // Additional notes: string array
  let notes = [];
  const notesRaw = raw.additionalNotes ?? raw.additional_notes ?? existing.additional_notes;
  if (Array.isArray(notesRaw)) {
    notes = notesRaw.map((n) => String(n || '').trim()).filter(Boolean);
  } else if (typeof notesRaw === 'string' && notesRaw.trim()) {
    notes = [notesRaw.trim()];
  }

  const single = (formKey, snakeKey, legacyKeys = []) => {
    const candidates = [
      raw[formKey],
      raw[snakeKey],
      existing[snakeKey],
      ...legacyKeys.map((k) => raw[k] ?? existing[k]),
    ];
    for (const c of candidates) {
      const t = trim(c);
      if (t) return t;
    }
    return null;
  };

  const guided = {
    features: features.length ? features : null,
    art_style: single('artStyle', 'art_style', ['visual_style', 'visualStyle']),
    target_platforms: single('targetPlatforms', 'target_platforms', [
      'platforms',
      'targetPlatform',
    ]),
    core_loop_length: single('coreLoopLength', 'core_loop_length', [
      'loop_length',
      'sessionLength',
    ]),
    primary_inspiration: single('primaryInspiration', 'primary_inspiration', [
      'inspiration',
      'comparable_games',
      'comparableGames',
    ]),
    estimated_scope: single('estimatedScope', 'estimated_scope', [
      'scope',
      'team_size',
    ]),
    twitch_community: single('twitchIntegration', 'twitch_community', [
      'twitch_integration',
      'twitchIntegration',
    ]),
    environmental_storytelling: single(
      'environmentalStorytelling',
      'environmental_storytelling'
    ),
    economy_system: single('economySystem', 'economy_system', [
      'economy_description',
      'economyResource',
      'economy_resource',
    ]),
    story_narrative: single('storyNarrative', 'story_narrative', [
      'story_overview',
      'storyOverview',
    ]),
    additional_notes: notes.length ? notes : null,
    wizard_version: 3,
  };

  Object.keys(guided).forEach((k) => {
    if (guided[k] === null || guided[k] === undefined || guided[k] === '') {
      if (k !== 'wizard_version') delete guided[k];
    }
  });

  return guided;
}

/** True when an idea is an unpublished draft (hidden from public listings). */
export function isDraftIdea(idea) {
  if (!idea) return false;
  const s = String(idea.status || '').trim().toLowerCase();
  return s === 'draft';
}

/** Drop draft rows from public listing arrays. */
export function filterPublicIdeas(ideas = []) {
  return (ideas || []).filter((idea) => !isDraftIdea(idea));
}

/**
 * Resolve the public URL for an idea's optional supporting image.
 * Prefers image_url column; falls back to guided_data.supporting_image_url
 * when the dedicated column was never migrated.
 */
export function getIdeaImageUrl(idea) {
  if (!idea) return null;
  const trim = (v) => {
    if (v == null) return null;
    const s = String(v).trim();
    return s || null;
  };
  const direct = trim(idea.image_url ?? idea.imageUrl);
  if (direct) return direct;

  let guided = idea.guided_data;
  if (typeof guided === 'string') {
    try {
      guided = JSON.parse(guided);
    } catch {
      guided = null;
    }
  }
  if (guided && typeof guided === 'object' && !Array.isArray(guided)) {
    return trim(
      guided.supporting_image_url ??
        guided.supportingImageUrl ??
        guided.image_url ??
        guided.imageUrl
    );
  }
  return null;
}

/**
 * Map a rich form payload into columns that exist on the base ideas table
 * (see supabase/sql/supabase_schema.sql) plus optional project_id, status, guided_data.
 */
export function buildSafeIdeaPayload(raw = {}) {
  const asText = (v) => {
    if (v == null) return null;
    if (typeof v === 'string') return v.trim() || null;
    if (Array.isArray(v)) {
      const joined = v
        .map((item) => {
          if (typeof item === 'string') return item.trim();
          if (item && typeof item === 'object') {
            return [item.name, item.description].filter(Boolean).join(': ');
          }
          return String(item);
        })
        .filter(Boolean)
        .join('\n');
      return joined || null;
    }
    if (typeof v === 'object') {
      try {
        return JSON.stringify(v);
      } catch {
        return null;
      }
    }
    return String(v);
  };

  // Prefer explicit guided_data from caller; otherwise build from form fields
  const guided =
    raw.guided_data && typeof raw.guided_data === 'object' && !Array.isArray(raw.guided_data)
      ? { ...buildGuidedData({ ...raw, guided_data: undefined }), ...raw.guided_data }
      : buildGuidedData(raw);

  const description = asText(raw.description);

  const payload = {
    title: (raw.title || '').trim(),
    summary: asText(raw.summary),
    description,
    category: asText(raw.category) || 'Idea',
    votes: 0,
    tags: asText(raw.tags),
    // Mirror optional guided fields into legacy flat columns when present
    twitch_integration: asText(
      raw.twitch_integration ?? raw.twitchIntegration ?? guided.twitch_community
    ),
    environmental_storytelling: asText(
      raw.environmental_storytelling ??
        raw.environmentalStorytelling ??
        guided.environmental_storytelling
    ),
    economy_description: asText(
      raw.economy_description ?? raw.economySystem ?? guided.economy_system
    ),
    story_overview: asText(
      raw.story_overview ?? raw.storyNarrative ?? guided.story_narrative
    ),
    additional_notes: asText(
      raw.additional_notes ??
        raw.additionalNotes ??
        (Array.isArray(guided.additional_notes)
          ? guided.additional_notes.join('\n')
          : null)
    ),
    // Workflow: default Proposed for new ideas
    status: asText(raw.status) || 'Proposed',
    guided_data: guided,
    user_id: raw.user_id || null,
  };

  // Optional primary supporting image (public Storage URL).
  // Dual-write into guided_data so the image still shows if image_url
  // column is missing but guided_data exists.
  // When image_url is explicitly null/'' on the raw payload, clear both stores
  // (used by draft save when the user removes the image).
  const imageKeyPresent =
    Object.prototype.hasOwnProperty.call(raw, 'image_url') ||
    Object.prototype.hasOwnProperty.call(raw, 'imageUrl');
  const imageUrl = asText(raw.image_url ?? raw.imageUrl);
  const baseGuided =
    payload.guided_data &&
    typeof payload.guided_data === 'object' &&
    !Array.isArray(payload.guided_data)
      ? { ...payload.guided_data }
      : {};

  if (imageUrl) {
    payload.image_url = imageUrl;
    payload.guided_data = {
      ...baseGuided,
      supporting_image_url: imageUrl,
    };
  } else if (imageKeyPresent) {
    payload.image_url = null;
    if (baseGuided.supporting_image_url != null) {
      delete baseGuided.supporting_image_url;
    }
    if (baseGuided.image_url != null) delete baseGuided.image_url;
    if (baseGuided.imageUrl != null) delete baseGuided.imageUrl;
    payload.guided_data = baseGuided;
  }

  if (Array.isArray(guided.features) && guided.features.length) {
    payload.features = guided.features;
  } else if (Array.isArray(raw.features) && raw.features.length) {
    payload.features = raw.features.filter(
      (f) => f && (f.name || f.description || (typeof f === 'string' && f.trim()))
    );
  }

  const projectId = raw.project_id ?? raw.projectId ?? null;
  if (projectId != null && String(projectId).trim()) {
    const trimmed = String(projectId).trim();
    payload.project_id = canonicalProjectSlug(trimmed) || trimmed;
  }

  // Related idea parent (optional). Explicit null clears the link on update.
  const parentKeyPresent =
    Object.prototype.hasOwnProperty.call(raw, 'parent_idea_id') ||
    Object.prototype.hasOwnProperty.call(raw, 'parentIdeaId');
  if (parentKeyPresent) {
    const pid = normalizeParentIdeaId(raw.parent_idea_id ?? raw.parentIdeaId);
    payload.parent_idea_id = pid;
  }

  // Drop nulls so we don't trip optional column issues — except image_url
  // when explicitly clearing an image on draft update, and parent_idea_id when clearing.
  Object.keys(payload).forEach((k) => {
    if (payload[k] === null || payload[k] === undefined) {
      if (k === 'image_url' && imageKeyPresent && !imageUrl) return;
      if (k === 'parent_idea_id' && parentKeyPresent) return;
      delete payload[k];
    }
  });

  return payload;
}

function isMissingColumnError(error, column) {
  const msg = error?.message || String(error || '');
  const details = error?.details || '';
  const hint = error?.hint || '';
  const blob = `${msg} ${details} ${hint}`.toLowerCase();
  return (
    blob.includes(column.toLowerCase()) &&
    (blob.includes('column') ||
      blob.includes('schema cache') ||
      blob.includes('could not find'))
  );
}

export const ideasService = {
  async getProfilesByIds(userIds = []) {
    const ids = [...new Set((userIds || []).filter(Boolean))];
    if (ids.length === 0) return {};

    // Prefer pin flair when migration applied; fall back if column missing
    let { data, error } = await supabase
      .from('profiles')
      .select('id, username, avatar_url, pinned_badge_key')
      .in('id', ids);

    if (error) {
      const msg = String(error.message || error.details || '');
      if (
        msg.includes('pinned_badge_key') ||
        msg.toLowerCase().includes('column')
      ) {
        const fallback = await supabase
          .from('profiles')
          .select('id, username, avatar_url')
          .in('id', ids);
        data = fallback.data;
        error = fallback.error;
      }
    }

    if (error) {
      console.warn('[ideasService.getProfilesByIds]', error);
      return {};
    }
    return buildProfileMap(data || []);
  },

  async _withCreators(ideas = []) {
    const list = ideas || [];
    const profileMap = await this.getProfilesByIds(list.map((i) => i.user_id));
    return attachCreators(list, profileMap);
  },

  async getAllIdeas() {
    const { data, error } = await supabase
      .from('ideas')
      .select('*')
      .order('created_at', { ascending: false });
    if (error) throw error;
    return filterPublicIdeas(data || []);
  },

  /**
   * Ideas with creator: { username, avatar_url, avatarUrl }.
   */
  async getAllIdeasWithCreators() {
    const { data, error } = await supabase
      .from('ideas')
      .select('*')
      .order('created_at', { ascending: false });
    if (error) throw error;
    return this._withCreators(filterPublicIdeas(data || []));
  },

  /**
   * Comment counts keyed by idea_id (for listing cards).
   * Prefer getCommentCountsForIds on paginated views so we do not scan
   * the whole comments table.
   */
  async getCommentCounts() {
    const { data, error } = await supabase.from('comments').select('idea_id');
    if (error) {
      console.warn('[ideasService.getCommentCounts]', error);
      return {};
    }
    const counts = {};
    for (const row of data || []) {
      if (row.idea_id == null) continue;
      counts[row.idea_id] = (counts[row.idea_id] || 0) + 1;
    }
    return counts;
  },

  async getCommentCountsForIds(ids = []) {
    const list = [...new Set((ids || []).filter((id) => id != null))];
    if (!list.length) return {};
    const { data, error } = await supabase
      .from('comments')
      .select('idea_id')
      .in('idea_id', list);
    if (error) {
      console.warn('[ideasService.getCommentCountsForIds]', error);
      return {};
    }
    const counts = {};
    for (const row of data || []) {
      if (row.idea_id == null) continue;
      counts[row.idea_id] = (counts[row.idea_id] || 0) + 1;
    }
    return counts;
  },

  /**
   * One page of the public Ideas hub, filtered/sorted in the database.
   * Does not download the full ideas or comments tables.
   *
   * @param {{
   *   limit?: number,
   *   offset?: number,
   *   search?: string,
   *   sort?: string,
   *   categories?: string[],
   *   tags?: string[],
   *   statusFilter?: string,
   *   feedMode?: string,
   *   projectKeys?: string[],
   * }} [opts]
   */
  async getIdeasListingPage(opts = {}) {
    const limit = Math.max(1, Math.min(48, Number(opts.limit) || IDEAS_PAGE_SIZE));
    const offset = Math.max(0, Number(opts.offset) || 0);
    const search = escapePostgrestOrValue(opts.search || '');
    const sort = String(opts.sort || 'newest');
    const categories = Array.isArray(opts.categories)
      ? opts.categories.filter(Boolean)
      : [];
    const tags = Array.isArray(opts.tags)
      ? opts.tags.map(escapePostgrestOrValue).filter(Boolean)
      : [];
    const statusFilter = String(opts.statusFilter || 'all');
    const feedMode = String(opts.feedMode || 'community');
    const projectKeys = Array.isArray(opts.projectKeys)
      ? [...new Set(opts.projectKeys.map((k) => String(k).trim()).filter(Boolean))]
      : [];

    let creatorIds = [];
    if (search) {
      try {
        const { data: profiles } = await supabase
          .from('profiles')
          .select('id')
          .ilike('username', `%${search}%`)
          .limit(25);
        creatorIds = (profiles || []).map((p) => p.id).filter(Boolean);
      } catch {
        creatorIds = [];
      }
    }

    const applyFilters = (query) => {
      let q = query.or('status.is.null,status.not.ilike.draft');

      if (categories.length) q = q.in('category', categories);

      if (tags.length) {
        q = q.or(tags.map((t) => `tags.ilike.%${t}%`).join(','));
      }

      if (search) {
        const parts = [
          `title.ilike.%${search}%`,
          `summary.ilike.%${search}%`,
          `tags.ilike.%${search}%`,
        ];
        if (creatorIds.length) {
          parts.push(`user_id.in.(${creatorIds.join(',')})`);
        }
        q = q.or(parts.join(','));
      }

      if (statusFilter === 'Adopted') {
        q = q.eq('status', 'Adopted');
      } else if (statusFilter === 'UnderReview') {
        q = q.eq('status', 'UnderReview');
      } else if (statusFilter === 'Promising') {
        q = q.gte('votes', PROMISING_MIN_VOTES).lt('votes', HOT_MIN_VOTES);
      }
      // Any other value (including the removed "Hot" filter) means no filter.

      if (projectKeys.length) {
        const parts = projectKeys.flatMap((k) => {
          const safe = escapePostgrestOrValue(k);
          return safe
            ? [`project_id.eq.${safe}`, `project_slug.eq.${safe}`]
            : [];
        });
        if (parts.length) q = q.or(parts.join(','));
      } else if (feedMode === 'together') {
        q = q.or('project_id.not.is.null,project_slug.not.is.null');
      }

      if (sort === 'trending') {
        // Hourly time-decayed like score (supabase_ideas_trending.sql);
        // unscored ideas (0) fall below, newest first.
        q = q
          .order('trending_score', { ascending: false })
          .order('created_at', { ascending: false });
      } else if (sort === 'votes') {
        q = q.order('votes', { ascending: false, nullsFirst: false });
      } else if (sort === 'title') {
        q = q.order('title', { ascending: true });
      } else {
        q = q.order('created_at', { ascending: false });
      }

      return q.range(offset, offset + limit - 1);
    };

    let { data, error, count } = await applyFilters(
      supabase.from('ideas').select('*', { count: 'exact' })
    );

    // Older databases: no project_slug / trending_score column yet. Retry
    // with the basics; Trending falls back to newest.
    if (
      error &&
      /project_slug|trending_score|column .* does not exist/i.test(
        String(error.message || '')
      )
    ) {
      const retry = supabase
        .from('ideas')
        .select('*', { count: 'exact' })
        .or('status.is.null,status.not.ilike.draft');
      let q = retry;
      if (categories.length) q = q.in('category', categories);
      if (search) {
        const parts = [
          `title.ilike.%${search}%`,
          `summary.ilike.%${search}%`,
          `tags.ilike.%${search}%`,
        ];
        if (creatorIds.length) {
          parts.push(`user_id.in.(${creatorIds.join(',')})`);
        }
        q = q.or(parts.join(','));
      }
      if (projectKeys.length) {
        q = q.in('project_id', projectKeys);
      } else if (feedMode === 'together') {
        q = q.not('project_id', 'is', null);
      }
      if (sort === 'votes') {
        q = q.order('votes', { ascending: false, nullsFirst: false });
      } else if (sort === 'title') {
        q = q.order('title', { ascending: true });
      } else {
        q = q.order('created_at', { ascending: false });
      }
      const second = await q.range(offset, offset + limit - 1);
      data = second.data;
      error = second.error;
      count = second.count;
    }

    if (error) throw error;

    const rows = filterPublicIdeas(data || []);
    const withCreators = await this._withCreators(rows);
    const withParents = await this._attachParentSummaries(withCreators);
    const ids = withParents.map((idea) => idea.id).filter((id) => id != null);
    const commentCounts = await this.getCommentCountsForIds(ids);
    const ideas = withParents.map((idea) => ({
      ...idea,
      commentCount: commentCounts[idea.id] || 0,
    }));
    const fetched = (data || []).length;
    const total = typeof count === 'number' ? count : offset + ideas.length;
    return {
      ideas,
      total,
      hasMore:
        typeof count === 'number'
          ? offset + fetched < count
          : fetched >= limit,
      commentCounts,
    };
  },

  /**
   * Full listing payload for the global Ideas hub.
   * Attaches parent summary when parent_idea_id is set (card indicator).
   */
  async getIdeasListing() {
    const [ideas, commentCounts] = await Promise.all([
      this.getAllIdeasWithCreators(),
      this.getCommentCounts(),
    ]);
    const withParents = await this._attachParentSummaries(ideas || []);
    return {
      ideas: withParents.map((idea) => ({
        ...idea,
        commentCount: commentCounts[idea.id] || 0,
      })),
      commentCounts,
    };
  },

  /**
   * Batch-attach lightweight parent idea + creator for list cards.
   * Safe if parent_idea_id column is missing.
   * @param {object[]} ideas
   */
  async _attachParentSummaries(ideas = []) {
    const list = ideas || [];
    const parentIds = [
      ...new Set(
        list
          .map((i) => getParentIdeaId(i))
          .filter((id) => id != null)
      ),
    ];
    if (!parentIds.length) return list;

    try {
      const { data, error } = await supabase
        .from('ideas')
        .select('id, title, user_id, parent_idea_id')
        .in('id', parentIds);
      if (error) throw error;
      const parents = data || [];
      const profileMap = await this.getProfilesByIds(
        parents.map((p) => p.user_id)
      );
      const byId = new Map(
        parents.map((p) => [
          Number(p.id),
          {
            id: p.id,
            title: p.title || 'Untitled idea',
            user_id: p.user_id || null,
            creator: p.user_id
              ? profileMap[p.user_id] || mapProfile(null, 'Member')
              : null,
          },
        ])
      );
      return list.map((idea) => {
        const pid = getParentIdeaId(idea);
        if (pid == null) return idea;
        const parent = byId.get(pid) || {
          id: pid,
          title: `Idea #${pid}`,
          creator: null,
        };
        return { ...idea, parent, parentIdea: parent };
      });
    } catch (err) {
      if (!/parent_idea_id|column .* does not exist/i.test(String(err?.message || ''))) {
        console.warn('[ideasService._attachParentSummaries]', err);
      }
      return list;
    }
  },

  /**
   * Single idea with creator profile (+ optional parent summary).
   */
  async getIdeaWithCreator(ideaId) {
    const { data, error } = await supabase
      .from('ideas')
      .select('*')
      .eq('id', ideaId)
      .single();
    if (error) throw error;
    if (!data) return null;

    let idea = mapPublicIdeaMetrics(data);
    if (data.user_id) {
      const profileMap = await this.getProfilesByIds([data.user_id]);
      idea = {
        ...idea,
        creator: profileMap[data.user_id] || mapProfile(null, 'Member'),
      };
    } else {
      idea = { ...idea, creator: null };
    }

    const parentId = getParentIdeaId(idea);
    if (parentId != null) {
      try {
        const parent = await this.getIdeaWithCreator(parentId);
        // Avoid recursive parent chain on parent object
        if (parent) {
          idea = {
            ...idea,
            parent: {
              id: parent.id,
              title: parent.title || 'Untitled idea',
              user_id: parent.user_id || null,
              creator: parent.creator || null,
              summary: parent.summary || null,
            },
            parentIdea: {
              id: parent.id,
              title: parent.title || 'Untitled idea',
              creator: parent.creator || null,
            },
          };
        }
      } catch (err) {
        console.warn('[ideasService.getIdeaWithCreator] parent', err);
      }
    }

    return idea;
  },

  /**
   * Ideas that build on a parent (public, with creators).
   * @param {number|string} parentId
   */
  async getChildIdeas(parentId) {
    const id = Number(parentId);
    if (!Number.isFinite(id)) return [];
    try {
      const { data, error } = await supabase
        .from('ideas')
        .select('*')
        .eq('parent_idea_id', id)
        .order('created_at', { ascending: false });
      if (error) throw error;
      return this._withCreators(filterPublicIdeas(data || []));
    } catch (err) {
      if (/parent_idea_id|column .* does not exist/i.test(String(err?.message || ''))) {
        return [];
      }
      console.warn('[ideasService.getChildIdeas]', err);
      return [];
    }
  },

  /**
   * Count children per parent id (for dashboard / optional badges).
   * @param {number[]} parentIds
   * @returns {Promise<Record<string, number>>}
   */
  async getChildCounts(parentIds = []) {
    const ids = [...new Set((parentIds || []).map(Number).filter(Number.isFinite))];
    if (!ids.length) return {};
    try {
      const { data, error } = await supabase
        .from('ideas')
        .select('parent_idea_id')
        .in('parent_idea_id', ids);
      if (error) throw error;
      const counts = {};
      for (const row of data || []) {
        if (row.parent_idea_id == null) continue;
        const k = String(row.parent_idea_id);
        counts[k] = (counts[k] || 0) + 1;
      }
      return counts;
    } catch (err) {
      if (!/parent_idea_id|column .* does not exist/i.test(String(err?.message || ''))) {
        console.warn('[ideasService.getChildCounts]', err);
      }
      return {};
    }
  },

  /**
   * Root public ideas eligible as parents (for picker).
   * @param {{ excludeIdeaId?: number|null, search?: string, limit?: number }} [opts]
   */
  async listParentCandidates(opts = {}) {
    const exclude =
      opts.excludeIdeaId != null ? Number(opts.excludeIdeaId) : null;
    const limit = Math.min(80, Math.max(10, Number(opts.limit) || 40));
    const search = String(opts.search || '').trim();

    try {
      let query = supabase
        .from('ideas')
        .select('id, title, summary, category, user_id, parent_idea_id, created_at, status, votes, votes_public')
        .is('parent_idea_id', null)
        .order('votes', { ascending: false })
        .limit(limit * 2);

      if (search) {
        query = query.ilike('title', `%${search}%`);
      }

      let { data, error } = await query;
      if (error && /votes_public/i.test(String(error.message || ''))) {
        query = supabase
          .from('ideas')
          .select('id, title, summary, category, user_id, parent_idea_id, created_at, status, votes')
          .is('parent_idea_id', null)
          .order('votes', { ascending: false })
          .limit(limit * 2);
        if (search) query = query.ilike('title', `%${search}%`);
        ({ data, error } = await query);
      }
      if (error) throw error;

      let list = filterPublicIdeas(data || []);
      if (exclude != null && Number.isFinite(exclude)) {
        // Also exclude ideas that have this idea as... N/A
        // Exclude self; exclude ideas that already have children if we're
        // only showing roots — already filtered by parent_idea_id is null.
        list = list.filter((i) => Number(i.id) !== exclude);
        // If exclude idea has children, it can still be a parent (it is a root).
        // Candidate list is fine.
      }

      // Prefer not offering an idea that already has max nesting concerns —
      // roots only. Optionally drop ideas that cannot accept children later.

      list = list.slice(0, limit);
      return this._withCreators(list);
    } catch (err) {
      // Column missing: fall back to all public ideas without parent filter
      if (/parent_idea_id|column .* does not exist/i.test(String(err?.message || ''))) {
        const { data } = await supabase
          .from('ideas')
          .select('id, title, summary, category, user_id, created_at, status, votes')
          .order('votes', { ascending: false })
          .limit(limit);
        let list = filterPublicIdeas(data || []);
        if (exclude != null) {
          list = list.filter((i) => Number(i.id) !== exclude);
        }
        if (search) {
          const q = search.toLowerCase();
          list = list.filter((i) =>
            String(i.title || '')
              .toLowerCase()
              .includes(q)
          );
        }
        return this._withCreators(list.slice(0, limit));
      }
      throw new Error(humanizeParentLinkError(err));
    }
  },

  /**
   * Like totals per comment id ({ [commentId]: n }).
   * comment_likes rows are own-row only (supabase_votes_likes_lockdown.sql), so
   * totals come from the aggregate-only get_comment_like_counts RPC. Before that
   * SQL is applied the RPC is missing and the old row count still works.
   */
  async getCommentLikeCounts(commentIds = []) {
    const ids = (commentIds || []).filter((id) => id != null);
    const likeCounts = {};
    if (!ids.length) return likeCounts;

    const { data, error } = await supabase.rpc('get_comment_like_counts', {
      p_comment_ids: ids,
    });
    if (!error) {
      for (const row of data || []) {
        const n = Number(row.likes);
        if (row.comment_id != null && Number.isFinite(n) && n > 0) {
          likeCounts[row.comment_id] = n;
        }
      }
      return likeCounts;
    }
    if (!isMissingRpcError(error)) {
      console.warn('[ideasService.getCommentLikeCounts]', error);
      return likeCounts;
    }

    const { data: likes, error: likeErr } = await supabase
      .from('comment_likes')
      .select('comment_id')
      .in('comment_id', ids);
    if (!likeErr && likes) {
      for (const row of likes) {
        likeCounts[row.comment_id] = (likeCounts[row.comment_id] || 0) + 1;
      }
    }
    return likeCounts;
  },

  /**
   * Threaded comments with author profiles + like counts (get_comment_like_counts).
   */
  async getCommentsWithProfiles(ideaId) {
    let commentsData = null;
    let error = null;

    // Prefer parent_id for threads; fall back if column missing
    ({ data: commentsData, error } = await supabase
      .from('comments')
      .select('id, content, created_at, user_id, parent_id, hidden_at')
      .eq('idea_id', ideaId)
      .is('hidden_at', null)
      .order('created_at', { ascending: true }));

    if (error && isMissingColumnError(error, 'hidden_at')) {
      ({ data: commentsData, error } = await supabase
        .from('comments')
        .select('id, content, created_at, user_id, parent_id')
        .eq('idea_id', ideaId)
        .order('created_at', { ascending: true }));
    }

    if (error && isMissingColumnError(error, 'parent_id')) {
      ({ data: commentsData, error } = await supabase
        .from('comments')
        .select('id, content, created_at, user_id')
        .eq('idea_id', ideaId)
        .order('created_at', { ascending: true }));
    }

    if (error) throw error;

    const comments = commentsData || [];
    const profileMap = await this.getProfilesByIds(
      comments.map((c) => c.user_id)
    );

    const likeCounts = await this.getCommentLikeCounts(comments.map((c) => c.id));

    return attachCommentProfiles(
      comments.map((c) => ({
        ...c,
        parent_id: c.parent_id ?? null,
        votes: likeCounts[c.id] || 0,
      })),
      profileMap
    );
  },

  /**
   * Recent community ideas (not project-scoped). Prefer getIdeasForProject for workspaces.
   */
  async getRecentIdeasWithCreators({ limit = 8 } = {}) {
    let { data, error } = await supabase
      .from('ideas')
      .select('*')
      .order('votes', { ascending: false })
      .limit(limit);

    if (error) {
      const fallback = await supabase
        .from('ideas')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(limit);
      if (fallback.error) throw fallback.error;
      data = fallback.data;
    }

    return this._withCreators(filterPublicIdeas(data || []));
  },

  /**
   * Ideas linked to a project (project_id matches slug and/or uuid).
   * Falls back to client-side filtering if the column is missing or the
   * server filter returns nothing while client matches exist.
   */
  async getIdeasForProject(projectKey) {
    const keys = normalizeProjectKeys(projectKey);
    if (keys.length === 0) {
      console.warn('[ideasService.getIdeasForProject] no project keys');
      return [];
    }

    // --- Prefer server-side filter ---
    try {
      let query = supabase.from('ideas').select('*');
      if (keys.length === 1) {
        query = query.eq('project_id', keys[0]);
      } else {
        query = query.in('project_id', keys);
      }

      const { data, error } = await query.order('created_at', {
        ascending: false,
      });

      if (error) throw error;

      if ((data || []).length > 0) {
        return this._withCreators(filterPublicIdeas(data));
      }

      // Empty from server: check recent project-linked ideas in case of a
      // key mismatch (e.g. stored uuid vs slug, case, whitespace). Bounded so
      // a project with no ideas never scans the whole table.
      const { data: recent, error: recentErr } = await supabase
        .from('ideas')
        .select('*')
        .not('project_id', 'is', null)
        .order('created_at', { ascending: false })
        .limit(PROJECT_IDEAS_FALLBACK_LIMIT);

      if (recentErr) {
        console.warn(
          '[ideasService.getIdeasForProject] fallback after empty filter failed',
          recentErr
        );
        return [];
      }

      const filtered = filterPublicIdeas(
        (recent || []).filter((idea) => ideaMatchesProject(idea, keys))
      );
      return this._withCreators(filtered);
    } catch (err) {
      console.warn(
        '[ideasService.getIdeasForProject] server filter failed, client fallback',
        err
      );

      // Column missing or query error → recent ideas, filtered in JS (bounded)
      const { data: recent, error: recentErr } = await supabase
        .from('ideas')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(PROJECT_IDEAS_FALLBACK_LIMIT);

      if (recentErr) throw recentErr;

      const filtered = filterPublicIdeas(
        (recent || []).filter((idea) => ideaMatchesProject(idea, keys))
      );
      return this._withCreators(filtered);
    }
  },

  /**
   * Current user's draft ideas (status = Draft).
   */
  async getMyDrafts(userId) {
    if (!userId) return [];
    // ideas table uses created_at (updated_at is not in base schema — ordering by
    // it returns PostgREST 400). Sort by updated_at client-side when present.
    const { data, error } = await supabase
      .from('ideas')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false });

    if (error) {
      console.warn('[ideasService.getMyDrafts]', error);
      throw error;
    }

    return (data || [])
      .filter((i) => isDraftIdea(i))
      .sort((a, b) => {
        const ta = new Date(a.updated_at || a.created_at || 0).getTime();
        const tb = new Date(b.updated_at || b.created_at || 0).getTime();
        return tb - ta;
      });
  },

  /**
   * Published (non-draft) ideas owned by the user, with comment activity stats.
   * Used by Dashboard "My Ideas".
   */
  async getMyIdeasWithActivity(userId) {
    if (!userId) return [];

    let { data, error } = await supabase
      .from('ideas')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false });

    if (error) {
      console.warn('[ideasService.getMyIdeasWithActivity]', error);
      throw error;
    }

    const published = filterPublicIdeas(data || []).filter(
      (i) => !isDraftIdea(i)
    );
    if (!published.length) return [];

    const ids = published.map((i) => i.id).filter((id) => id != null);

    // Comments on the user's ideas
    const commentMeta = {};
    try {
      const { data: comments, error: cErr } = await supabase
        .from('comments')
        .select('idea_id, created_at, user_id')
        .in('idea_id', ids);
      if (!cErr && comments) {
        for (const row of comments) {
          if (row.idea_id == null) continue;
          const key = row.idea_id;
          if (!commentMeta[key]) {
            commentMeta[key] = {
              count: 0,
              latestAt: null,
              byOthers: 0,
              latestOtherAt: null,
            };
          }
          const m = commentMeta[key];
          m.count += 1;
          const t = row.created_at ? new Date(row.created_at).getTime() : 0;
          if (t && (!m.latestAt || t > m.latestAt)) m.latestAt = t;
          // Activity from others is what owners care about
          if (row.user_id && row.user_id !== userId) {
            m.byOthers += 1;
            if (t && (!m.latestOtherAt || t > m.latestOtherAt)) {
              m.latestOtherAt = t;
            }
          }
        }
      }
    } catch (err) {
      console.warn('[ideasService.getMyIdeasWithActivity] comments', err);
    }

    const childCounts = await this.getChildCounts(ids);

    // Latest related child activity per parent
    const relatedMeta = {};
    try {
      const { data: kids, error: kErr } = await supabase
        .from('ideas')
        .select('parent_idea_id, created_at')
        .in('parent_idea_id', ids);
      if (!kErr && kids) {
        for (const row of kids) {
          if (row.parent_idea_id == null) continue;
          const key = String(row.parent_idea_id);
          const t = row.created_at ? new Date(row.created_at).getTime() : 0;
          if (!relatedMeta[key] || t > relatedMeta[key]) {
            relatedMeta[key] = t;
          }
        }
      }
    } catch {
      /* parent_idea_id may be missing */
    }

    return published.map((idea) => {
      const c = commentMeta[idea.id] || commentMeta[String(idea.id)] || {};
      // Prefer activity from others; fall back to any comment time
      const latestCommentAt = c.latestOtherAt || c.latestAt || null;
      const relatedCount =
        childCounts[idea.id] || childCounts[String(idea.id)] || 0;
      const latestRelatedMs =
        relatedMeta[idea.id] || relatedMeta[String(idea.id)] || null;
      return {
        ...idea,
        commentCount: c.count || 0,
        commentsByOthers: c.byOthers || 0,
        latestCommentAt: latestCommentAt
          ? new Date(latestCommentAt).toISOString()
          : null,
        relatedCount,
        latestRelatedAt: latestRelatedMs
          ? new Date(latestRelatedMs).toISOString()
          : null,
      };
    });
  },

  /**
   * Save or update a draft. Requires auth user_id.
   * Title may be empty → stored as "Untitled draft".
   * @returns {Promise<object>} saved idea row
   */
  async saveDraft(idea = {}) {
    const userId = idea.user_id;
    if (!userId) throw new Error('You must be signed in to save a draft.');

    const title =
      (idea.title || '').trim() || 'Untitled draft';

    const payload = buildSafeIdeaPayload({
      ...idea,
      title,
      status: 'Draft',
      user_id: userId,
      votes: typeof idea.votes === 'number' ? idea.votes : 0,
    });

    const draftId = idea.id != null ? Number(idea.id) : null;

    if (draftId && Number.isFinite(draftId)) {
      // Update existing draft (owner only via RLS)
      let body = { ...payload };
      delete body.user_id; // do not reassign ownership
      delete body.votes;

      const { data, error } = await supabase
        .from('ideas')
        .update(body)
        .eq('id', draftId)
        .eq('user_id', userId)
        .select()
        .maybeSingle();

      if (error) {
        // Strip optional columns and retry
        let retryBody = { ...body };
        const optional = [
          'features',
          'guided_data',
          'status',
          'project_id',
          'image_url',
          'parent_idea_id',
          'twitch_integration',
          'environmental_storytelling',
          'economy_description',
          'story_overview',
          'additional_notes',
        ];
        let lastErr = error;
        for (const col of optional) {
          if (
            lastErr &&
            retryBody[col] !== undefined &&
            isMissingColumnError(lastErr, col)
          ) {
            delete retryBody[col];
            const retry = await supabase
              .from('ideas')
              .update(retryBody)
              .eq('id', draftId)
              .eq('user_id', userId)
              .select()
              .maybeSingle();
            if (!retry.error) return retry.data;
            lastErr = retry.error;
          }
        }
        throw asUserError(
          lastErr,
          humanizeParentLinkError(lastErr) || 'Failed to update draft'
        );
      }
      if (!data) {
        throw new Error(
          'Draft not found or you do not have permission to update it.'
        );
      }
      try {
        await ideaTagsService.syncTagsAfterSave(data?.tags ?? idea.tags, {
          userId,
        });
      } catch (tagErr) {
        console.warn('[ideasService.saveDraft] tag sync', tagErr);
      }
      return data;
    }

    // Insert new draft
    return this.createIdea({
      ...idea,
      title,
      status: 'Draft',
      user_id: userId,
      votes: 0,
    });
  },

  /**
   * Publish a draft (or create new) as Proposed.
   * If idea.id is a draft, updates it; otherwise inserts.
   */
  async publishIdea(idea = {}) {
    const userId = idea.user_id;
    if (!userId) throw new Error('You must be signed in to publish an idea.');
    if (!(idea.title || '').trim()) throw new Error('Title is required.');

    const intendedImage =
      (typeof idea.image_url === 'string' && idea.image_url.trim()) ||
      (typeof idea.imageUrl === 'string' && idea.imageUrl.trim()) ||
      null;

    const payload = buildSafeIdeaPayload({
      ...idea,
      status: 'Proposed',
      user_id: userId,
    });

    const draftId = idea.id != null ? Number(idea.id) : null;
    if (draftId && Number.isFinite(draftId)) {
      let body = { ...payload };
      delete body.user_id;
      // Keep existing votes if any
      delete body.votes;

      let data = null;
      let error = null;
      ({ data, error } = await supabase
        .from('ideas')
        .update(body)
        .eq('id', draftId)
        .eq('user_id', userId)
        .select()
        .maybeSingle());

      // Strip optional missing columns and retry (same as create/saveDraft)
      if (error) {
        let retryBody = { ...body };
        let lastErr = error;
        for (let i = 0; i < 6; i++) {
          const { payload: next, stripped } = this._stripOptionalColumns(
            retryBody,
            lastErr
          );
          if (!stripped) break;
          retryBody = next;
          const retry = await supabase
            .from('ideas')
            .update(retryBody)
            .eq('id', draftId)
            .eq('user_id', userId)
            .select()
            .maybeSingle();
          data = retry.data;
          lastErr = retry.error;
          if (!lastErr) {
            error = null;
            break;
          }
        }
        if (lastErr) {
          throw new Error(
            humanizeParentLinkError(lastErr) ||
              lastErr.message ||
              'Failed to publish draft'
          );
        }
      }

      if (!data) {
        throw new Error(
          'Draft not found or you do not have permission to publish it.'
        );
      }

      data = await this._ensureIdeaImagePersisted(data, intendedImage, userId);
      try {
        await ideaTagsService.syncTagsAfterSave(data?.tags ?? idea.tags, {
          userId,
        });
      } catch (tagErr) {
        console.warn('[ideasService.publishIdea] tag sync', tagErr);
      }
      return data;
    }

    return this.createIdea({
      ...idea,
      status: 'Proposed',
      user_id: userId,
      votes: 0,
    });
  },

  /**
   * Delete a draft owned by the user.
   */
  async deleteDraft(draftId, userId) {
    if (!userId) throw new Error('You must be signed in to delete a draft.');
    const id = Number(draftId);
    if (!Number.isFinite(id)) throw new Error('Invalid draft id.');

    const { error } = await supabase
      .from('ideas')
      .delete()
      .eq('id', id)
      .eq('user_id', userId);

    if (error) throw new Error(error.message || 'Failed to delete draft');
    return true;
  },

  /**
   * Strip optional columns one-by-one when the remote schema is missing them.
   * Order: features → guided_data → status → project_id.
   */
  _stripOptionalColumns(payload, error) {
    if (!error || !payload) return { payload, stripped: null };
    const optional = [
      'features',
      'guided_data',
      'status',
      'project_id',
      'image_url',
      'parent_idea_id',
    ];
    for (const col of optional) {
      if (payload[col] !== undefined && isMissingColumnError(error, col)) {
        const next = { ...payload };
        delete next[col];
        return { payload: next, stripped: col };
      }
    }
    return { payload, stripped: null };
  },

  /**
   * Persist image_url on an existing idea row (owner update).
   * Also merges supporting_image_url into guided_data when possible.
   * @returns {Promise<object|null>} updated row, or null if column/update failed
   */
  async setIdeaImageUrl(ideaId, imageUrl, userId) {
    const id = Number(ideaId);
    if (!Number.isFinite(id) || !imageUrl || !userId) return null;

    const url = String(imageUrl).trim();
    if (!url) return null;

    // Primary: dedicated column
    let { data, error } = await supabase
      .from('ideas')
      .update({ image_url: url })
      .eq('id', id)
      .eq('user_id', userId)
      .select()
      .maybeSingle();

    if (!error && data) {
      // Best-effort dual-write into guided_data
      try {
        let guided = data.guided_data;
        if (typeof guided === 'string') {
          try {
            guided = JSON.parse(guided);
          } catch {
            guided = {};
          }
        }
        if (!guided || typeof guided !== 'object' || Array.isArray(guided)) {
          guided = {};
        }
        if (guided.supporting_image_url !== url) {
          const merged = { ...guided, supporting_image_url: url };
          const gUp = await supabase
            .from('ideas')
            .update({ guided_data: merged })
            .eq('id', id)
            .eq('user_id', userId)
            .select()
            .maybeSingle();
          if (!gUp.error && gUp.data) data = gUp.data;
          else data = { ...data, image_url: url, guided_data: merged };
        }
      } catch {
        /* optional */
      }
      return { ...data, image_url: data.image_url || url };
    }

    // Column missing: store URL inside guided_data only
    if (error && isMissingColumnError(error, 'image_url')) {
      const { data: existing } = await supabase
        .from('ideas')
        .select('id, guided_data')
        .eq('id', id)
        .eq('user_id', userId)
        .maybeSingle();
      if (!existing) return null;

      let guided = existing.guided_data;
      if (typeof guided === 'string') {
        try {
          guided = JSON.parse(guided);
        } catch {
          guided = {};
        }
      }
      if (!guided || typeof guided !== 'object' || Array.isArray(guided)) {
        guided = {};
      }
      const merged = { ...guided, supporting_image_url: url };
      const gUp = await supabase
        .from('ideas')
        .update({ guided_data: merged })
        .eq('id', id)
        .eq('user_id', userId)
        .select()
        .maybeSingle();
      if (gUp.error || !gUp.data) {
        console.warn(
          '[ideasService.setIdeaImageUrl] guided_data fallback failed',
          gUp.error || error
        );
        return null;
      }
      return {
        ...gUp.data,
        image_url: url,
        _image_url_in_guided_only: true,
      };
    }

    if (error) {
      console.warn('[ideasService.setIdeaImageUrl]', error);
    }
    return null;
  },

  /**
   * After create/publish: if an image URL was intended but not on the row, attach it.
   */
  async _ensureIdeaImagePersisted(row, intendedUrl, userId) {
    if (!row?.id || !intendedUrl) return row;
    if (getIdeaImageUrl(row) === String(intendedUrl).trim()) {
      return { ...row, image_url: row.image_url || intendedUrl };
    }
    // Already has a different URL stored (unlikely on create)
    if (getIdeaImageUrl(row)) {
      return row;
    }

    const attached = await this.setIdeaImageUrl(row.id, intendedUrl, userId);
    if (attached) {
      return {
        ...row,
        ...attached,
        image_url: attached.image_url || intendedUrl,
      };
    }

    return {
      ...row,
      _image_url_not_persisted: true,
      _intended_image_url: intendedUrl,
    };
  },

  /**
   * Upload optional idea image to Supabase Storage.
   * Path: {userId}/{timestamp}-{rand}.ext
   * @param {File} file
   * @param {string} userId
   * @returns {Promise<string>} public URL
   */
  async uploadIdeaImage(file, userId) {
    if (!file) return null;
    if (!userId) throw new Error('Sign in to upload an image.');
    if (!IDEA_IMAGE_TYPES.includes(file.type)) {
      throw new Error('Image must be JPEG, PNG, WebP, or GIF.');
    }
    if (file.size > IDEA_IMAGE_MAX_BYTES) {
      throw new Error('Image must be under 5MB.');
    }

    const ext =
      (file.name && file.name.split('.').pop()?.toLowerCase()) ||
      (file.type === 'image/png' ? 'png' : 'jpg');
    const safeExt = ['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(ext)
      ? ext
      : 'jpg';
    const path = `${userId}/${Date.now()}-${Math.random()
      .toString(36)
      .slice(2, 10)}.${safeExt}`;

    const { error: upErr } = await supabase.storage
      .from(IDEA_IMAGE_BUCKET)
      .upload(path, file, {
        cacheControl: '31536000', // unique path per upload, never overwritten
        upsert: false,
        contentType: file.type,
      });

    if (upErr) {
      if (/bucket|not found|does not exist/i.test(upErr.message || '')) {
        throw new Error(
          'Image storage is not set up. Create a public "idea-images" bucket or run supabase/sql/supabase_ideas_image.sql.'
        );
      }
      throw upErr;
    }

    const { data } = supabase.storage
      .from(IDEA_IMAGE_BUCKET)
      .getPublicUrl(path);
    return data?.publicUrl || null;
  },

  /**
   * Best-effort remove a stored idea image by public URL (owner folder only).
   */
  async deleteIdeaImageByUrl(publicUrl, userId) {
    if (!publicUrl || !userId) return false;
    try {
      const marker = `/${IDEA_IMAGE_BUCKET}/`;
      const idx = String(publicUrl).indexOf(marker);
      if (idx === -1) return false;
      const path = decodeURIComponent(
        String(publicUrl).slice(idx + marker.length).split('?')[0]
      );
      if (!path.startsWith(`${userId}/`)) return false;
      const { error } = await supabase.storage
        .from(IDEA_IMAGE_BUCKET)
        .remove([path]);
      if (error) {
        console.warn('[ideasService] deleteIdeaImage', error);
        return false;
      }
      return true;
    } catch (err) {
      console.warn('[ideasService] deleteIdeaImage', err);
      return false;
    }
  },

  /**
   * Insert a new idea. Uses a schema-safe payload and retries without
   * optional columns (guided_data, status, project_id, features, image_url) if missing.
   */
  async createIdea(idea) {
    let payload = buildSafeIdeaPayload(idea);

    if (!payload.title) {
      throw new Error('Title is required.');
    }

    const intendedImage =
      (typeof idea.image_url === 'string' && idea.image_url.trim()) ||
      (typeof idea.imageUrl === 'string' && idea.imageUrl.trim()) ||
      (typeof payload.image_url === 'string' && payload.image_url.trim()) ||
      null;

    const attempt = async (body) => {
      const { data, error } = await supabase
        .from('ideas')
        .insert([body])
        .select()
        .single();
      return { data, error };
    };

    payload.votes = 0;
    delete payload.votes_public;
    delete payload.votes_public_at;

    let data = null;
    let error = null;
    let meta = {
      _project_id_not_persisted: false,
      _guided_data_not_persisted: false,
      _status_not_persisted: false,
      _image_url_stripped: false,
    };

    // Up to a few strip-and-retry cycles for missing columns
    for (let i = 0; i < 6; i++) {
      ({ data, error } = await attempt(payload));
      if (!error) break;

      const { payload: next, stripped } = this._stripOptionalColumns(payload, error);
      if (!stripped) break;

      console.warn(
        `[ideasService.createIdea] column "${stripped}" missing - retrying without it. Run supabase/sql/supabase_ideas_image.sql or supabase_ideas_guided.sql as needed.`
      );
      if (stripped === 'project_id') meta._project_id_not_persisted = true;
      if (stripped === 'guided_data') meta._guided_data_not_persisted = true;
      if (stripped === 'status') meta._status_not_persisted = true;
      if (stripped === 'image_url') meta._image_url_stripped = true;
      payload = next;
    }

    // Retry with absolute minimum columns if still failing
    if (error) {
      console.warn('[ideasService.createIdea] retrying minimal payload', error);
      const minimal = {
        title: payload.title,
        summary: payload.summary || null,
        description: payload.description || null,
        category: payload.category || 'Idea',
        votes: 0,
        user_id: payload.user_id || null,
      };
      if (payload.project_id) minimal.project_id = payload.project_id;
      if (payload.status) minimal.status = payload.status;
      if (payload.image_url) minimal.image_url = payload.image_url;
      if (payload.guided_data) minimal.guided_data = payload.guided_data;

      let body = minimal;
      for (let i = 0; i < 6; i++) {
        const retry = await attempt(body);
        data = retry.data;
        error = retry.error;
        if (!error) break;
        const { payload: next, stripped } = this._stripOptionalColumns(body, error);
        if (!stripped) break;
        if (stripped === 'project_id') meta._project_id_not_persisted = true;
        if (stripped === 'guided_data') meta._guided_data_not_persisted = true;
        if (stripped === 'status') meta._status_not_persisted = true;
        if (stripped === 'image_url') meta._image_url_stripped = true;
        body = next;
      }
    }

    if (error) {
      throw asUserError(
        error,
        humanizeParentLinkError(error) || 'Failed to create idea'
      );
    }

    // Re-attach pseudo fields for client navigation when not persisted
    if (meta._project_id_not_persisted && idea.project_id) {
      data = {
        ...data,
        project_id: idea.project_id || idea.projectId,
        _project_id_not_persisted: true,
      };
    }
    if (meta._guided_data_not_persisted) {
      data = { ...data, _guided_data_not_persisted: true };
    }
    if (meta._status_not_persisted) {
      data = { ...data, status: 'Proposed', _status_not_persisted: true };
    }

    // Always try to attach the image after insert (handles strip + race cases)
    if (intendedImage) {
      data = await this._ensureIdeaImagePersisted(
        data,
        intendedImage,
        idea.user_id || payload.user_id
      );
    }

    // Hybrid tags: ensure suggested catalog rows + recompute usage
    try {
      await ideaTagsService.syncTagsAfterSave(data?.tags ?? payload.tags, {
        userId: idea.user_id || payload.user_id,
      });
    } catch (tagErr) {
      console.warn('[ideasService.createIdea] tag sync', tagErr);
    }

    return data;
  },

  // -------------------------------------------------------------------------
  // VOTES - simple insert / delete + recount (no RPC)
  // Requires supabase/sql/supabase_votes_rls.sql (SELECT + DELETE policies, unique index).
  // -------------------------------------------------------------------------

  /** @private */
  _toIdeaId(ideaId) {
    const id = Number(ideaId);
    if (!Number.isFinite(id)) {
      throw new Error(`Invalid idea id: ${ideaId}`);
    }
    return id;
  },

  /**
   * Public vote total for an idea (delayed column when present).
   */
  async getIdeaVoteCount(ideaId) {
    const id = this._toIdeaId(ideaId);
    let { data, error } = await supabase
      .from('ideas')
      .select('votes, votes_public')
      .eq('id', id)
      .maybeSingle();

    if (error && /votes_public/i.test(String(error.message || ''))) {
      ({ data, error } = await supabase
        .from('ideas')
        .select('votes')
        .eq('id', id)
        .maybeSingle());
    }

    if (error) {
      return 0;
    }
    return displayIdeaVotes(data || {});
  },

  /**
   * Does this user currently have a vote row for the idea?
   */
  async userHasVoted(ideaId, userId) {
    if (!userId) return false;
    const id = this._toIdeaId(ideaId);
    const { data, error } = await supabase
      .from('votes')
      .select('id')
      .eq('idea_id', id)
      .eq('user_id', userId)
      .maybeSingle();

    if (error) {
      if (error.code === 'PGRST116') return false;
      console.warn('[votes] userHasVoted failed', error);
      // If SELECT is blocked by RLS, this will always be false until SQL is applied
      return false;
    }
    return !!data;
  },

  /**
   * All idea ids the user has voted on (string keys).
   */
  async getUserVotedIdeaIds(userId) {
    if (!userId) return [];
    const { data, error } = await supabase
      .from('votes')
      .select('idea_id')
      .eq('user_id', userId);

    if (error) {
      console.warn('[votes] getUserVotedIdeaIds failed', error);
      return [];
    }
    return (data || [])
      .map((row) => (row.idea_id == null ? null : String(row.idea_id)))
      .filter(Boolean);
  },

  /**
   * Single toggle entry point used by listing + detail.
   *
   * Pattern:
   *  1. SELECT existing vote for (idea, user)
   *  2. DELETE if exists, else INSERT
   *  3. COUNT votes for idea
   *  4. Return { voted, votes }
   */
  async toggleVote(ideaId, userId) {
    const id = this._toIdeaId(ideaId);

    const rpc = await rpcWithFreshAuth('idea_cast_vote', { p_idea_id: id });
    const actorId = rpc.user?.id || userId;
    if (!actorId) throw new Error('You must be signed in to vote.');
    if (!rpc.error && rpc.data && typeof rpc.data === 'object') {
      return {
        voted: Boolean(rpc.data.voted),
        votes: Math.max(0, Number(rpc.data.votes) || 0),
      };
    }
    if (rpc.error && !isMissingRpcError(rpc.error)) {
      throw asUserError(rpc.error, 'Could not update vote.');
    }

    const { data: existing, error: findError } = await supabase
      .from('votes')
      .select('id')
      .eq('idea_id', id)
      .eq('user_id', actorId)
      .maybeSingle();

    if (findError && findError.code !== 'PGRST116') {
      throw asUserError(findError, 'Could not update vote.');
    }

    const hadVote = !!existing;

    if (hadVote) {
      const { error: delError } = await supabase
        .from('votes')
        .delete()
        .eq('idea_id', id)
        .eq('user_id', actorId);
      if (delError) throw asUserError(delError, 'Could not update vote.');
    } else {
      const { error: insError } = await supabase
        .from('votes')
        .insert([{ idea_id: id, user_id: actorId }]);
      if (insError) {
        if (
          insError.code === '23505' ||
          /duplicate|unique/i.test(insError.message || '')
        ) {
          /* already voted */
        } else {
          throw asUserError(insError, 'Could not update vote.');
        }
      }
    }

    const [voted, votes] = await Promise.all([
      this.userHasVoted(id, actorId),
      this.getIdeaVoteCount(id),
    ]);

    return { voted: !!voted, votes: Math.max(0, votes || 0) };
  },

  async postComment({ ideaId, userId, content, parentId = null }) {
    if (!userId) throw new Error('You must be signed in to comment.');
    const text = String(content || '').trim();
    if (text.length < 2) throw new Error('Comment is too short.');
    const id = this._toIdeaId(ideaId);
    const row = {
      idea_id: id,
      user_id: userId,
      content: text.slice(0, 4000),
    };
    if (parentId != null) row.parent_id = parentId;
    const { error } = await supabase.from('comments').insert(row);
    if (error) throw asUserError(error, 'Could not post comment.');
    return true;
  },

  /** @deprecated use toggleVote - kept for call sites during transition */
  async toggleVoteAndSync(ideaId, userId) {
    return this.toggleVote(ideaId, userId);
  },

  /** @deprecated */
  async addVote(ideaId, userId) {
    const id = this._toIdeaId(ideaId);
    const { error } = await supabase
      .from('votes')
      .insert([{ idea_id: id, user_id: userId }]);
    if (
      error &&
      error.code !== '23505' &&
      !/duplicate|unique/i.test(error.message || '')
    ) {
      throw error;
    }
    const votes = await this.getIdeaVoteCount(id);
    return { ok: true, votes };
  },

  /** @deprecated */
  async removeVote(ideaId, userId) {
    const id = this._toIdeaId(ideaId);
    const { error } = await supabase
      .from('votes')
      .delete()
      .eq('idea_id', id)
      .eq('user_id', userId);
    if (error) throw error;
    const votes = await this.getIdeaVoteCount(id);
    return { ok: true, votes };
  },
};

export default ideasService;
