import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  getRouteMeta,
  formatPageTitle,
  ideaDescription,
  profileDescription,
  summarizeText,
  DEFAULT_DESCRIPTION,
  HOME_TITLE,
  ORGANIZATION_JSON_LD,
  ROUTE_META,
} from '../utils/routeMeta';

describe('getRouteMeta', () => {
  it('uses the home title and site description on home', () => {
    expect(getRouteMeta('/')).toEqual({ title: '', description: DEFAULT_DESCRIPTION, known: true });
    expect(formatPageTitle('')).toBe(HOME_TITLE);
  });

  it('formats page titles as "Page · Together Forge"', () => {
    expect(formatPageTitle(getRouteMeta('/get-involved').title)).toBe('Get Involved · Together Forge');
  });

  it('matches exact routes, ignoring case and trailing slashes', () => {
    expect(getRouteMeta('/faq').title).toBe('FAQ');
    expect(getRouteMeta('/FAQ/').title).toBe('FAQ');
  });

  it('inherits from the longest matching prefix', () => {
    expect(getRouteMeta('/ideas/123').title).toBe('Ideas');
    expect(getRouteMeta('/ideas/submit').title).toBe('Submit an Idea');
    expect(getRouteMeta('/projects/tether/board').title).toBe('Tether');
    expect(getRouteMeta('/projects/other').title).toBe('Projects');
    expect(getRouteMeta('/profile/edit').title).toBe('Edit Profile');
  });

  it('does not match partial segments', () => {
    expect(getRouteMeta('/ideasx')).toMatchObject({ title: '', known: false });
    expect(getRouteMeta('/u/someone').title).toBe('Profile');
  });

  it('falls back to the default description', () => {
    expect(getRouteMeta('/nope').description).toBe(DEFAULT_DESCRIPTION);
    expect(getRouteMeta('/dashboard').description).toBe(DEFAULT_DESCRIPTION);
  });
});

describe('route copy', () => {
  const described = ROUTE_META.filter(([, m]) => m.description);

  it('gives every public page a description of at most 155 characters', () => {
    expect(DEFAULT_DESCRIPTION.length).toBeLessThanOrEqual(155);
    for (const path of [
      '/about', '/ideas', '/questions', '/polls', '/projects', '/projects/early',
      '/projects/mid', '/projects/late', '/projects/tether', '/open-work', '/contributors',
      '/get-involved', '/mechanic-lab', '/how-it-works', '/media', '/showcase', '/released',
      '/education', '/faq', '/bugs', '/suggestions', '/donate', '/support-runway', '/badges',
      '/contact', '/terms', '/privacy', '/guidelines', '/payments', '/transparency',
      '/founders-thoughts', '/u/someone',
    ]) {
      const meta = getRouteMeta(path);
      expect(meta.description, path).not.toBe(DEFAULT_DESCRIPTION);
    }
    for (const [prefix, meta] of described) {
      expect(meta.description.length, prefix).toBeLessThanOrEqual(155);
      expect(meta.description, prefix).toMatch(/Together Forge|Tether/);
    }
  });

  it('only names Tether on Tether pages', () => {
    for (const [prefix, meta] of described) {
      if (prefix.startsWith('/projects/tether')) continue;
      expect(`${meta.title} ${meta.description}`, prefix).not.toMatch(/tether/i);
    }
    expect(DEFAULT_DESCRIPTION).not.toMatch(/tether/i);
  });
});

describe('content descriptions', () => {
  it('says what an idea page is before the idea text', () => {
    const d = ideaDescription('Hold the line against waves.');
    expect(d).toBe('A community game idea on the Together Forge Ideas board. Hold the line against waves.');
    expect(ideaDescription('word '.repeat(100)).length).toBeLessThanOrEqual(155);
  });

  it('describes profiles with or without a bio', () => {
    expect(profileDescription('ada', '')).toMatch(/^ada is a member of Together Forge/);
    expect(profileDescription('ada', 'Level designer.')).toBe('ada on Together Forge. Level designer.');
    expect(profileDescription('ada', 'x '.repeat(200)).length).toBeLessThanOrEqual(155);
  });

  it('strips markdown when summarizing', () => {
    expect(summarizeText('**Bold** [link](https://x.example)')).toBe('Bold link');
  });
});

describe('index.html', () => {
  const html = readFileSync(resolve(__dirname, '../../index.html'), 'utf8');

  it('ships the same home title and description as the route table', () => {
    expect(html).toContain(`<title>${HOME_TITLE}</title>`);
    expect(html).toContain(`name="description" content="${DEFAULT_DESCRIPTION}"`);
    expect(html).toContain(`og:title" content="${HOME_TITLE}"`);
  });

  it('carries the Organization JSON-LD and no site-wide canonical', () => {
    const match = html.match(/<script type="application\/ld\+json">([^<]*)<\/script>/);
    expect(match).not.toBeNull();
    expect(JSON.parse(match[1])).toEqual(ORGANIZATION_JSON_LD);
    // index.html is served for every route; a canonical here would point them all at home
    expect(html).not.toMatch(/rel="canonical"/);
  });
});
