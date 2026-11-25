import { describe, it, expect } from 'vitest';
import {
  IDEA_FILTER_OPTIONS,
  IDEA_SORT_OPTIONS,
  TRENDING_HALF_LIFE_HOURS,
  TRENDING_MAX_AGE_DAYS,
  computeTrendingScore,
  normalizeIdeaSort,
  normalizeIdeaStatusFilter,
} from '../utils/ideaListing';

const HOUR = 60 * 60 * 1000;
const NOW = Date.parse('2026-11-24T12:00:00Z');
const ago = (hours) => new Date(NOW - hours * HOUR).toISOString();

describe('idea listing options', () => {
  it('offers Trending, Newest, Most Liked, Title A–Z in that order', () => {
    expect(IDEA_SORT_OPTIONS.map((o) => o.label)).toEqual([
      'Trending',
      'Newest',
      'Most Liked',
      'Title A–Z',
    ]);
    expect(IDEA_SORT_OPTIONS.map((o) => o.value)).toEqual([
      'trending',
      'newest',
      'votes',
      'title',
    ]);
  });

  it('no longer offers a Hot filter', () => {
    expect(IDEA_FILTER_OPTIONS.map((o) => o.value)).not.toContain('Hot');
    expect(IDEA_FILTER_OPTIONS[0].value).toBe('all');
  });

  it('normalizes ?sort= values, keeping old ones working', () => {
    expect(normalizeIdeaSort('trending')).toBe('trending');
    expect(normalizeIdeaSort('votes')).toBe('votes');
    expect(normalizeIdeaSort('popular')).toBe('votes');
    expect(normalizeIdeaSort('discussed')).toBe('newest');
    expect(normalizeIdeaSort('title')).toBe('title');
    expect(normalizeIdeaSort('bogus')).toBe('newest');
    expect(normalizeIdeaSort(null)).toBe('newest');
  });

  it('falls back to no filter for ?status=Hot and old statuses', () => {
    expect(normalizeIdeaStatusFilter('Hot')).toBe('all');
    expect(normalizeIdeaStatusFilter('Proposed')).toBe('all');
    expect(normalizeIdeaStatusFilter('Linked')).toBe('all');
    expect(normalizeIdeaStatusFilter(null)).toBe('all');
    expect(normalizeIdeaStatusFilter('Promising')).toBe('Promising');
    expect(normalizeIdeaStatusFilter('Adopted')).toBe('Adopted');
    expect(normalizeIdeaStatusFilter('UnderReview')).toBe('UnderReview');
  });
});

describe('computeTrendingScore', () => {
  it('uses a 3 day half-life and a 30 day cutoff', () => {
    expect(TRENDING_HALF_LIFE_HOURS).toBe(72);
    expect(TRENDING_MAX_AGE_DAYS).toBe(30);
  });

  it('counts a fresh like as 1 and halves it every half-life', () => {
    expect(computeTrendingScore([ago(0)], NOW)).toBeCloseTo(1, 6);
    expect(computeTrendingScore([ago(72)], NOW)).toBeCloseTo(0.5, 6);
    expect(computeTrendingScore([ago(144)], NOW)).toBeCloseTo(0.25, 6);
    expect(computeTrendingScore([ago(168)], NOW)).toBeCloseTo(0.198, 3);
  });

  it('sums likes and ignores ones older than the cutoff', () => {
    expect(
      computeTrendingScore([ago(0), ago(72), ago(30 * 24), ago(40 * 24)], NOW)
    ).toBeCloseTo(1.5, 6);
  });

  it('lets a few recent likes beat many old ones', () => {
    const fresh = computeTrendingScore([ago(1), ago(2), ago(3)], NOW);
    const stale = computeTrendingScore(
      Array.from({ length: 20 }, () => ago(29 * 24)),
      NOW
    );
    expect(fresh).toBeGreaterThan(stale);
  });

  it('returns 0 with no likes and skips bad dates', () => {
    expect(computeTrendingScore([], NOW)).toBe(0);
    expect(computeTrendingScore(undefined, NOW)).toBe(0);
    expect(computeTrendingScore(['not a date'], NOW)).toBe(0);
  });

  it('treats future timestamps as brand new', () => {
    expect(computeTrendingScore([ago(-5)], NOW)).toBeCloseTo(1, 6);
  });
});
