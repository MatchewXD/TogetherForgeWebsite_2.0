import { useEffect } from 'react';
import { DEFAULT_DESCRIPTION, SITE_URL, formatPageTitle } from '../utils/routeMeta';

function setMeta(attr, key, value) {
  let tag = document.head.querySelector(`meta[${attr}="${key}"]`);
  if (!tag) {
    tag = document.createElement('meta');
    tag.setAttribute(attr, key);
    document.head.appendChild(tag);
  }
  tag.setAttribute('content', value);
}

/**
 * Writes the tab title, meta description and the Open Graph / Twitter
 * title, description and URL for the current page. Search engines that run
 * JavaScript read these; link unfurlers get the same copy from api/og.js.
 *
 * @param {{ title?: string, description?: string, path?: string }} meta
 *   title is the bare page title ('' gives the home title).
 */
export function applyDocumentMeta({ title, description, path } = {}) {
  if (typeof document === 'undefined') return;
  const fullTitle = formatPageTitle(title);
  const desc = description || DEFAULT_DESCRIPTION;
  document.title = fullTitle;
  setMeta('name', 'description', desc);
  setMeta('property', 'og:title', fullTitle);
  setMeta('property', 'og:description', desc);
  setMeta('name', 'twitter:title', fullTitle);
  setMeta('name', 'twitter:description', desc);
  if (path) setMeta('property', 'og:url', `${SITE_URL}${path}`);
}

/**
 * Page-specific meta (an idea's title, a member's name). Runs after the
 * route-level RouteMeta effect, so it wins; pass null until data loads.
 *
 * @param {{ title?: string, description?: string } | null} meta
 */
export default function usePageMeta(meta) {
  const title = meta?.title;
  const description = meta?.description;
  useEffect(() => {
    if (!title) return;
    applyDocumentMeta({
      title,
      description,
      path: typeof window !== 'undefined' ? window.location.pathname : undefined,
    });
  }, [title, description]);
}
