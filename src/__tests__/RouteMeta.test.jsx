import { describe, it, expect, beforeEach } from 'vitest';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import RouteMeta from '../components/RouteMeta';
import usePageMeta from '../hooks/usePageMeta';
import { HOME_TITLE, DEFAULT_DESCRIPTION } from '../utils/routeMeta';

const content = (selector) => document.head.querySelector(selector)?.getAttribute('content');

function IdeaPage() {
  usePageMeta({ title: 'Bastion', description: 'A community game idea.' });
  return null;
}

describe('RouteMeta', () => {
  beforeEach(() => {
    document.head.innerHTML = '';
    document.title = '';
  });

  it('sets the tab title, description and share tags for the route', () => {
    render(
      <MemoryRouter initialEntries={['/get-involved']}>
        <RouteMeta />
      </MemoryRouter>
    );
    expect(document.title).toBe('Get Involved · Together Forge');
    expect(content('meta[name="description"]')).toMatch(/^How to help Together Forge/);
    expect(content('meta[property="og:title"]')).toBe('Get Involved · Together Forge');
    expect(content('meta[name="twitter:description"]')).toBe(content('meta[name="description"]'));
    expect(content('meta[property="og:url"]')).toBe('https://togetherforge.net/get-involved');
  });

  it('uses the home title on home', () => {
    render(
      <MemoryRouter initialEntries={['/']}>
        <RouteMeta />
      </MemoryRouter>
    );
    expect(document.title).toBe(HOME_TITLE);
    expect(content('meta[name="description"]')).toBe(DEFAULT_DESCRIPTION);
  });

  it('lets a page refine the route meta', () => {
    render(
      <MemoryRouter initialEntries={['/ideas/7']}>
        <RouteMeta />
        <IdeaPage />
      </MemoryRouter>
    );
    expect(document.title).toBe('Bastion · Together Forge');
    expect(content('meta[property="og:description"]')).toBe('A community game idea.');
  });
});
