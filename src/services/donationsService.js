/**
 * Public support / donation data for Support + Transparency pages.
 * Source of truth: Supabase RPCs (security definer, anonymized).
 * Fallback: localStorage demo ledger when RPCs are not deployed.
 */

import { supabase } from '../lib/supabase';
import { canShowDonationAmount } from '../constants/donationAmounts';

/**
 * @returns {Promise<{
 *   studioTotalCents: number,
 *   studioPaymentCount: number,
 *   studioMrrCents: number,
 *   studioSubscriberCount: number,
 *   runwayTotalCents: number,
 *   runwayPaymentCount: number,
 *   runwayFeeCents: number|null,
 *   runwayAfterFeesCents: number|null,
 *   runwayMonthlyCostCents: number,
 *   lastPaymentAt: string|null,
 *   currency: string,
 *   source: 'supabase'|'local'|'empty',
 *   error: string|null
 * }>}
 */
export async function getPublicSupportSummary() {
  try {
    const { data, error } = await supabase.rpc('get_public_support_summary');

    if (error) {
      console.warn('[donations] summary RPC failed', error.message);
      const tableFallback = await sumFromDonationsTable();
      if (tableFallback) return tableFallback;

      const local = sumFromLocalStorage();
      return {
        ...local,
        source:
          local.studioTotalCents > 0 || local.runwayTotalCents > 0
            ? 'local'
            : 'empty',
        error: error.message,
      };
    }

    const row = typeof data === 'object' && data ? data : {};
    const fromRpc = {
      studioTotalCents: Number(row.studio_total_cents) || 0,
      studioPaymentCount: Number(row.studio_payment_count) || 0,
      studioMrrCents: Number(row.studio_mrr_cents) || 0,
      studioSubscriberCount: Number(row.studio_subscriber_count) || 0,
      runwayTotalCents: Number(row.runway_total_cents) || 0,
      runwayPaymentCount: Number(row.runway_payment_count) || 0,
      runwayFeeCents:
        row.runway_fee_cents == null ? null : Number(row.runway_fee_cents),
      runwayAfterFeesCents:
        row.runway_net_cents == null ? null : Number(row.runway_net_cents),
      runwayMonthlyCostCents:
        Number(row.runway_monthly_cost_cents) || 433800,
      lastPaymentAt: row.last_payment_at || null,
      currency: row.currency || 'usd',
      source: 'supabase',
      error: null,
    };

    // If DB is empty but this browser just recorded a successful checkout,
    // show local optimistic totals so the page does not stay at $0.
    const local = sumFromLocalStorage();
    if (fromRpc.studioTotalCents === 0 && local.studioTotalCents > 0) {
      return {
        ...fromRpc,
        ...local,
        source: 'local',
        error: null,
      };
    }
    // Runway stack is Ko-fi ledger only — never fill from local Stripe checkout.

    return fromRpc;
  } catch (e) {
    console.error('[donations] getPublicSupportSummary', e);
    const local = sumFromLocalStorage();
    return {
      ...local,
      source: local.studioTotalCents > 0 ? 'local' : 'empty',
      error: e?.message || 'Failed to load support totals',
    };
  }
}

/**
 * Unique people who have backed the studio (Transparency page). The summary
 * RPC counts payments; this counts supporters. Returns null when the RPC is
 * not deployed yet or fails, so callers can fall back to the payment count.
 * @returns {Promise<number|null>}
 */
export async function getPublicStudioSupporterCount() {
  try {
    const { data, error } = await supabase.rpc(
      'get_public_studio_supporter_count'
    );
    if (error) {
      console.warn('[donations] supporter count RPC failed', error.message);
      return null;
    }
    const n = Number(data);
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
  } catch (e) {
    console.warn('[donations] getPublicStudioSupporterCount', e);
    return null;
  }
}

/**
 * Monthly support totals (all gifts, named and anonymous) for the
 * Transparency "Money in" chart. Aggregates only: no per-gift amounts.
 * Returns oldest month first, as dollars. `null` when the RPC is not
 * deployed yet (callers fall back to the named amounts they have).
 * @param {{ fundType?: 'studio'|'runway', months?: number }} [opts]
 * @returns {Promise<number[]|null>}
 */
export async function getPublicMonthlySupport(opts = {}) {
  const fundType = opts.fundType === 'runway' ? 'runway' : 'studio';
  const months = Math.min(Math.max(Number(opts.months) || 6, 1), 12);
  try {
    const { data, error } = await supabase.rpc('get_public_monthly_support', {
      p_fund_type: fundType,
      p_months: months,
    });
    if (error || !Array.isArray(data)) return null;
    return data
      .filter((r) => r && typeof r.month === 'string')
      .sort((a, b) => a.month.localeCompare(b.month))
      .map((r) => (Number(r.amount_cents) || 0) / 100);
  } catch {
    return null;
  }
}

/**
 * Recent donations for social proof, scoped to studio or runway.
 * `amountCents` is set only for named supporters (see canShowDonationAmount);
 * anonymous gifts come back with `amountCents: null`.
 * @param {number} [limit=12]
 * @param {{ fundType?: 'studio'|'runway' }} [opts]
 */
export async function getPublicRecentDonations(limit = 12, opts = {}) {
  const lim = Math.min(Math.max(Number(limit) || 12, 1), 20);
  const fundType = opts.fundType === 'runway' ? 'runway' : 'studio';

  try {
    const { data, error } = await supabase.rpc('get_public_recent_donations', {
      limit_n: lim,
      p_fund_type: fundType,
    });

    if (error) {
      console.warn('[donations] recent RPC failed', error.message);
      const local = recentFromLocalStorage(lim, fundType);
      return {
        items: await hydrateContributorProfiles(local),
        source: local.length ? 'local' : 'empty',
        error: error.message,
      };
    }

    const rows = Array.isArray(data) ? data : [];
    const items = await hydrateContributorProfiles(
      rows.map(mapRecentRow).filter(Boolean)
    );

    if (items.length === 0) {
      const local = recentFromLocalStorage(lim, fundType);
      if (local.length) {
        return {
          items: await hydrateContributorProfiles(local),
          source: 'local',
          error: null,
        };
      }
    }

    return {
      items,
      source: 'supabase',
      error: null,
    };
  } catch (e) {
    console.error('[donations] getPublicRecentDonations', e);
    const local = recentFromLocalStorage(lim, fundType);
    return {
      items: await hydrateContributorProfiles(local),
      source: local.length ? 'local' : 'empty',
      error: e?.message || 'Failed to load recent support',
    };
  }
}

export function mapRecentRow(row) {
  if (!row) return null;
  const rawCents =
    Number(row.amount_cents) ||
    (row.amount != null ? Math.round(Number(row.amount) * 100) : 0);

  const flaggedAnonymous = row.is_anonymous ?? row.isAnonymous;
  const displayName = String(
    row.display_name || row.displayName || row.username || ''
  ).trim();
  const usernameRaw = String(row.username || '').trim();
  // Named only when not anonymous and we have a display label
  const isNamed =
    flaggedAnonymous !== true && Boolean(displayName || usernameRaw);
  const username = isNamed ? usernameRaw || displayName || null : null;
  const avatarUrl =
    isNamed && (row.avatar_url || row.avatarUrl)
      ? String(row.avatar_url || row.avatarUrl).trim() || null
      : null;
  const label = isNamed
    ? usernameRaw || displayName || 'Supporter'
    : 'Anonymous Supporter';
  const createdAt = row.created_at || row.createdAt || null;

  // Amounts only for named supporters who chose credit after the checkout
  // said "name and amount". Anonymous gifts never carry an amount, even if
  // an older RPC still sends one.
  const showAmount =
    rawCents > 0 && canShowDonationAmount({ isAnonymous: !isNamed, createdAt });

  return {
    amountCents: showAmount ? rawCents : null,
    createdAt,
    isRecurring: Boolean(row.is_recurring ?? row.interval === 'month'),
    isAnonymous: !isNamed,
    username: isNamed ? username : null,
    avatarUrl,
    pinnedBadgeKey: isNamed
      ? row.pinned_badge_key || row.pinnedBadgeKey || null
      : null,
    label,
  };
}

async function sumFromDonationsTable() {
  try {
    const { data, error } = await supabase
      .from('donations')
      .select(
        'amount_cents, amount, fund_type, status, created_at, interval, stripe_subscription_id'
      );

    if (error || !data) return null;

    let studioTotalCents = 0;
    let studioPaymentCount = 0;
    let runwayTotalCents = 0;
    let runwayPaymentCount = 0;
    let lastPaymentAt = null;
    const subLatest = new Map();

    for (const row of data) {
      const st = row.status || 'completed';
      if (!['completed', 'paid', 'succeeded'].includes(st)) continue;
      const cents =
        Number(row.amount_cents) ||
        (row.amount != null ? Math.round(Number(row.amount) * 100) : 0);
      if (!cents) continue;

      if (row.fund_type === 'runway') {
        runwayTotalCents += cents;
        runwayPaymentCount += 1;
      } else {
        studioTotalCents += cents;
        studioPaymentCount += 1;
        if (
          row.interval === 'month' &&
          row.stripe_subscription_id
        ) {
          const prev = subLatest.get(row.stripe_subscription_id);
          if (!prev || (row.created_at && row.created_at > prev.at)) {
            subLatest.set(row.stripe_subscription_id, {
              cents,
              at: row.created_at || '',
            });
          }
        }
      }
      if (
        row.created_at &&
        (!lastPaymentAt || row.created_at > lastPaymentAt)
      ) {
        lastPaymentAt = row.created_at;
      }
    }

    let studioMrrCents = 0;
    for (const v of subLatest.values()) studioMrrCents += v.cents;

    return {
      studioTotalCents,
      studioPaymentCount,
      studioMrrCents,
      studioSubscriberCount: subLatest.size,
      runwayTotalCents,
      runwayPaymentCount,
      runwayMonthlyCostCents: 433800,
      lastPaymentAt,
      currency: 'usd',
      source: 'supabase',
      error: null,
    };
  } catch {
    return null;
  }
}

function sumFromLocalStorage() {
  const studio = readLocalList('tf_donations');
  const runway = readLocalList('tf_runway_donations');

  const sum = (list) =>
    list.reduce((acc, d) => {
      if (d.amountCents) return acc + Number(d.amountCents);
      return acc + Math.round((Number(d.amount) || 0) * 100);
    }, 0);

  const mrr = studio
    .filter((d) => d.interval === 'month')
    .reduce((acc, d) => {
      if (d.amountCents) return acc + Number(d.amountCents);
      return acc + Math.round((Number(d.amount) || 0) * 100);
    }, 0);

  return {
    studioTotalCents: sum(studio),
    studioPaymentCount: studio.length,
    studioMrrCents: mrr,
    studioSubscriberCount: studio.filter((d) => d.interval === 'month').length,
    runwayTotalCents: sum(runway),
    runwayPaymentCount: runway.length,
    runwayMonthlyCostCents: 433800,
    lastPaymentAt: studio[0]?.timestamp || runway[0]?.timestamp || null,
    currency: 'usd',
  };
}

/**
 * Unique opted-in supporters for one fund (studio or runway).
 * @param {'studio'|'runway'} [fundType]
 */
export async function getPublicFundContributors(fundType = 'studio') {
  const fund = fundType === 'runway' ? 'runway' : 'studio';
  try {
    const { data, error } = await supabase.rpc(
      'get_public_fund_contributors',
      { p_fund_type: fund }
    );
    if (error) {
      console.warn('[donations] fund contributors RPC failed', error.message);
      const local = uniqueContributorsFromLocal(fund);
      return {
        items: await hydrateContributorProfiles(local),
        source: local.length ? 'local' : 'empty',
        error: error.message,
      };
    }
    const rows = Array.isArray(data) ? data : [];
    const items = await hydrateContributorProfiles(
      rows.map(mapContributorRow).filter(Boolean)
    );
    if (items.length === 0) {
      const local = uniqueContributorsFromLocal(fund);
      if (local.length) {
        return {
          items: await hydrateContributorProfiles(local),
          source: 'local',
          error: null,
        };
      }
    }
    return { items, source: 'supabase', error: null };
  } catch (e) {
    const local = uniqueContributorsFromLocal(fund);
    return {
      items: await hydrateContributorProfiles(local),
      source: local.length ? 'local' : 'empty',
      error: e?.message || 'Failed to load contributors',
    };
  }
}

function mapContributorRow(row) {
  if (!row) return null;
  const username = String(row.username || '').trim() || null;
  const displayName =
    String(row.display_name || row.displayName || username || '').trim() ||
    null;
  if (!displayName && !username) return null;
  return {
    userId: row.user_id || row.userId || null,
    username,
    displayName: displayName || username,
    avatarUrl: row.avatar_url || row.avatarUrl || null,
    pinnedBadgeKey: row.pinned_badge_key || row.pinnedBadgeKey || null,
    firstAt: row.first_at || row.firstAt || null,
  };
}

/**
 * Overlay live profile avatar + pinned badge (same source as public credit).
 * Ko-fi / snapshot rows only store a name; credit lists must follow profiles.
 */
export async function hydrateContributorProfiles(items) {
  if (!Array.isArray(items) || items.length === 0) return items;

  const ids = [
    ...new Set(items.map((item) => item.userId).filter(Boolean)),
  ];
  const names = [
    ...new Set(
      items
        .flatMap((item) => [item.username, item.displayName, item.label])
        .map((n) => String(n || '').trim())
        .filter(Boolean)
    ),
  ];

  const byId = new Map();
  const byName = new Map();

  const remember = (profile) => {
    if (!profile) return;
    if (profile.id) byId.set(profile.id, profile);
    if (profile.username) byName.set(profile.username.toLowerCase(), profile);
  };

  try {
    if (ids.length) {
      const { data, error } = await supabase
        .from('profiles')
        .select('id, username, avatar_url, pinned_badge_key')
        .in('id', ids);
      if (!error) (data || []).forEach(remember);
    }

    const missingNames = names.filter((n) => !byName.has(n.toLowerCase()));
    if (missingNames.length) {
      const clauses = missingNames
        .slice(0, 80)
        .map((n) => {
          const safe = String(n).trim().replace(/[,()%*_]/g, '');
          return safe ? `username.ilike.${safe}` : null;
        })
        .filter(Boolean);
      if (clauses.length) {
        const { data, error } = await supabase
          .from('profiles')
          .select('id, username, avatar_url, pinned_badge_key')
          .or(clauses.join(','));
        if (!error) (data || []).forEach(remember);
      }
    }
  } catch (e) {
    console.warn('[donations] hydrate contributor profiles', e);
    return items;
  }

  if (byId.size === 0 && byName.size === 0) return items;

  return items.map((item) => {
    const profile =
      (item.userId && byId.get(item.userId)) ||
      byName.get(String(item.username || '').trim().toLowerCase()) ||
      byName.get(String(item.displayName || '').trim().toLowerCase()) ||
      byName.get(String(item.label || '').trim().toLowerCase()) ||
      null;
    if (!profile) return item;
    return {
      ...item,
      userId: item.userId || profile.id || null,
      username: profile.username || item.username,
      displayName: item.displayName || profile.username,
      avatarUrl: profile.avatar_url || null,
      pinnedBadgeKey: profile.pinned_badge_key || null,
    };
  });
}

/** Unique named supporters from the local device ledger (opt-in only). */
export function uniqueContributorsFromLocal(fundType = 'studio') {
  const list = readLocalList(
    fundType === 'runway' ? 'tf_runway_donations' : 'tf_donations'
  );
  const seen = new Set();
  const out = [];
  for (const d of list) {
    if (d.isAnonymous === true) continue;
    const username = d.username ? String(d.username).trim() : null;
    if (!username) continue;
    const key = username.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      username,
      displayName: username,
      avatarUrl: d.avatarUrl || null,
      pinnedBadgeKey: null,
      firstAt: d.timestamp || null,
    });
  }
  out.sort((a, b) =>
    String(a.displayName || '').localeCompare(String(b.displayName || ''), undefined, {
      sensitivity: 'base',
    })
  );
  return out;
}

function recentFromLocalStorage(limit, fundType = 'studio') {
  const studio = readLocalList(
    fundType === 'runway' ? 'tf_runway_donations' : 'tf_donations'
  );
  return studio.slice(0, limit).map((d) => {
    const amountCents =
      Number(d.amountCents) || Math.round((Number(d.amount) || 0) * 100);
    const isAnonymous = d.isAnonymous !== false && !d.username;
    const username =
      !isAnonymous && d.username ? String(d.username).trim() : null;
    const createdAt = d.timestamp || null;
    const showAmount =
      amountCents > 0 &&
      canShowDonationAmount({ isAnonymous: !username, createdAt });
    return {
      amountCents: showAmount ? amountCents : null,
      createdAt,
      isRecurring: d.interval === 'month',
      isAnonymous: !username,
      username,
      avatarUrl: !isAnonymous && d.avatarUrl ? d.avatarUrl : null,
      pinnedBadgeKey: null,
      label: username || 'Anonymous Supporter',
    };
  });
}

function readLocalList(key) {
  try {
    const stored = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(stored) ? stored : [];
  } catch {
    return [];
  }
}

/** Relative time for feed display */
export function formatTimeAgo(iso) {
  if (!iso) return 'Recently';
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return 'Recently';
  const sec = Math.max(0, Math.floor((Date.now() - then) / 1000));
  if (sec < 60) return 'Just now';
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min} minute${min === 1 ? '' : 's'} ago`;
  const hr = Math.floor(min / 60);
  if (hr < 48) return `${hr} hour${hr === 1 ? '' : 's'} ago`;
  const day = Math.floor(hr / 24);
  if (day < 30) return `${day} day${day === 1 ? '' : 's'} ago`;
  const mo = Math.floor(day / 30);
  if (mo < 12) return `${mo} month${mo === 1 ? '' : 's'} ago`;
  const yr = Math.floor(day / 365);
  return `${yr} year${yr === 1 ? '' : 's'} ago`;
}

export function formatUsdFromCents(cents) {
  const n = (Number(cents) || 0) / 100;
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: n % 1 === 0 ? 0 : 2,
  }).format(n);
}

export default {
  getPublicSupportSummary,
  getPublicStudioSupporterCount,
  getPublicRecentDonations,
  getPublicMonthlySupport,
  getPublicFundContributors,
  hydrateContributorProfiles,
  uniqueContributorsFromLocal,
  formatTimeAgo,
  formatUsdFromCents,
};
