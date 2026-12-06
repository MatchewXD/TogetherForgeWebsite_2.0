/**
 * Contribution count rules (Forge #495): what counts, labels, links, and that
 * the SQL that builds the list + stored total still follows the same rules.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  CONTRIBUTION_KINDS,
  CONTRIBUTION_SOURCE_PREFIXES,
  CONTRIBUTIONS_ANCHOR,
  CONTRIBUTIONS_MAX_PAGE_SIZE,
  FEEDBACK_SUBCATEGORIES,
  classifyMemorialCredit,
  contributionKindLabel,
  contributionsPath,
  formatContributionCount,
  isContributionKind,
} from '../constants/contributions';
import { staffCreditSourceKey } from '../constants/staffCredit';

const sql = readFileSync(
  resolve(__dirname, '../../supabase/sql/supabase_contribution_counts.sql'),
  'utf8'
);

describe('classifyMemorialCredit', () => {
  it('maps memorial source keys to their kind', () => {
    expect(classifyMemorialCredit({ category: 'development', source_key: 'task-claim:abc' })).toBe('task');
    expect(classifyMemorialCredit({ category: 'community', subcategory: 'Feedback', source_key: 'idea:12' })).toBe('idea');
    expect(classifyMemorialCredit({ category: 'marketing', source_key: 'showcase:abc' })).toBe('showcase');
    expect(classifyMemorialCredit({ category: 'marketing', sourceKey: 'official-media:v1:u1' })).toBe('media');
  });

  it('counts community feedback and playtests as feedback', () => {
    expect(classifyMemorialCredit({ category: 'community', subcategory: 'Playtesting' })).toBe('feedback');
    expect(classifyMemorialCredit({ category: 'community', subcategory: 'feedback' })).toBe('feedback');
    expect(
      classifyMemorialCredit({
        category: 'community',
        subcategory: 'Playtesting',
        source_key: staffCreditSourceKey('g1'),
      })
    ).toBe('feedback');
  });

  it('counts other memorial and staff credits as credit', () => {
    expect(classifyMemorialCredit({ category: 'community', subcategory: 'Moderation' })).toBe('credit');
    expect(
      classifyMemorialCredit({ category: 'development', source_key: staffCreditSourceKey('g2') })
    ).toBe('credit');
    expect(classifyMemorialCredit({ category: 'marketing', subcategory: null })).toBe('credit');
  });

  it('does not count donation mirrors, anonymous or archived credits', () => {
    expect(classifyMemorialCredit({ category: 'donations', amount_cents: 500 })).toBeNull();
    expect(classifyMemorialCredit({ category: 'development', is_anonymous: true })).toBeNull();
    expect(
      classifyMemorialCredit({ category: 'development', archived_at: '2026-01-01T00:00:00Z' })
    ).toBeNull();
    expect(classifyMemorialCredit(null)).toBeNull();
  });
});

describe('labels and links', () => {
  it('formats the count', () => {
    expect(formatContributionCount(0)).toBe('0 contributions');
    expect(formatContributionCount(1)).toBe('1 contribution');
    expect(formatContributionCount(42)).toBe('42 contributions');
    expect(formatContributionCount(1234)).toBe('1,234 contributions');
    expect(formatContributionCount(null)).toBe('0 contributions');
  });

  it('links to the profile Contributions section', () => {
    expect(CONTRIBUTIONS_ANCHOR).toBe('contributions');
    expect(contributionsPath('ada')).toBe('/u/ada#contributions');
    expect(contributionsPath('a b')).toBeNull();
    expect(contributionsPath(null)).toBeNull();
  });

  it('knows every kind', () => {
    expect(CONTRIBUTION_KINDS.map((k) => k.id)).toEqual([
      'task',
      'idea',
      'feedback',
      'showcase',
      'media',
      'credit',
      'support',
    ]);
    expect(isContributionKind('task')).toBe(true);
    expect(isContributionKind('votes')).toBe(false);
    expect(contributionKindLabel('support')).toBe('Support');
    expect(contributionKindLabel('nope')).toBe('Contribution');
  });
});

describe('SQL follows the same rules', () => {
  const itemsFn = sql.slice(
    sql.indexOf('create or replace function public.contribution_items'),
    sql.indexOf('revoke all on function public.contribution_items')
  );

  it('classifies each source prefix the same way', () => {
    for (const { prefix, kind } of CONTRIBUTION_SOURCE_PREFIXES) {
      expect(itemsFn).toContain(`when pc.source_key like '${prefix}%' then '${kind}'`);
    }
  });

  it('uses the same feedback subcategories', () => {
    const list = FEEDBACK_SUBCATEGORIES.map((s) => `'${s}'`).join(', ');
    expect(itemsFn).toContain(`in (${list})`);
  });

  it('returns every kind', () => {
    for (const { id } of CONTRIBUTION_KINDS) {
      expect(itemsFn).toContain(`'${id}'`);
    }
  });

  it('skips archived, anonymous and donation mirror rows, and only counts public gifts', () => {
    expect(itemsFn).toContain('pc.archived_at is null');
    expect(itemsFn).toContain('coalesce(pc.is_anonymous, false) = false');
    expect(itemsFn).toContain("pc.category <> 'donations'");
    expect(itemsFn).toContain('coalesce(d.is_anonymous, true) = false');
  });

  it('never returns amounts or private notes', () => {
    const returns = itemsFn.slice(0, itemsFn.indexOf('language sql'));
    expect(returns).not.toMatch(/amount|notes|email/i);
  });

  it('caps the page size and keeps the internal function private', () => {
    expect(sql).toContain(`least(greatest(coalesce(p_limit, 20), 1), ${CONTRIBUTIONS_MAX_PAGE_SIZE})`);
    expect(sql).toMatch(
      /revoke all on function public\.contribution_items\(uuid\) from public, anon, authenticated;/
    );
    expect(sql).toMatch(
      /revoke all on function public\.refresh_contribution_count\(uuid\) from public, anon, authenticated;/
    );
    expect(sql).toContain(
      'grant select on table public.profile_contribution_counts to anon, authenticated;'
    );
    expect(sql).not.toMatch(/grant (insert|update|delete)[^;]*profile_contribution_counts[^;]*(anon|authenticated)/i);
  });
});
