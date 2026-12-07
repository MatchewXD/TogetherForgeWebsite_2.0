/**
 * Share-preview HTML for link unfurlers (Discord, X, Slack, ...).
 * Pure helpers: no network, no Vercel APIs, so they are unit tested.
 *
 * Page titles and descriptions come from src/utils/routeMeta.js, the same
 * table the app uses for the browser tab, so both always agree.
 */

import {
  DEFAULT_DESCRIPTION,
  HOME_TITLE,
  ORGANIZATION_JSON_LD,
  SITE_NAME,
  SITE_URL,
  formatPageTitle,
  getRouteMeta,
  ideaDescription,
  normalizePath,
  profileDescription,
  summarizeText,
} from '../../src/utils/routeMeta.js';

export { DEFAULT_DESCRIPTION, SITE_NAME, SITE_URL };
export const DEFAULT_IMAGE = `${SITE_URL}/og-image.jpg`;
export const DEFAULT_IMAGE_ALT = 'Together Forge game development studio emblem';

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Collapse whitespace / markdown noise and cut at a word boundary. */
export function summarize(text, max = 155) {
  return summarizeText(text, max);
}

/** Only absolute https images are safe to hand to unfurlers. */
export function safeImage(url) {
  const s = String(url ?? '').trim();
  return /^https:\/\/[^\s"'<>]+$/i.test(s) ? s : DEFAULT_IMAGE;
}

/**
 * @param {{ title?: string, description?: string, image?: string, path?: string,
 *   type?: string, card?: 'summary' | 'summary_large_image', jsonLd?: object }} meta
 *   title is the bare page title; '' or missing gives the home title.
 */
export function renderOgHtml(meta = {}) {
  const title = formatPageTitle(meta.title);
  const description = summarize(meta.description) || DEFAULT_DESCRIPTION;
  const image = safeImage(meta.image);
  const isDefaultImage = image === DEFAULT_IMAGE;
  const card = meta.card === 'summary' && !isDefaultImage ? 'summary' : 'summary_large_image';
  const path = String(meta.path || '/').startsWith('/') ? meta.path || '/' : '/';
  const url = `${SITE_URL}${path}`;
  const e = escapeHtml;
  const defaultImageTags = isDefaultImage
    ? `
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta property="og:image:alt" content="${e(DEFAULT_IMAGE_ALT)}" />`
    : '';
  // JSON in a data block: escape "<" so text can never close the script tag
  const jsonLd = meta.jsonLd
    ? `
    <script type="application/ld+json">${JSON.stringify(meta.jsonLd).replace(/</g, '\\u003c')}</script>`
    : '';
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <title>${e(title)}</title>
    <meta name="description" content="${e(description)}" />
    <link rel="canonical" href="${e(url)}" />
    <meta property="og:type" content="${e(meta.type || 'article')}" />
    <meta property="og:site_name" content="${e(SITE_NAME)}" />
    <meta property="og:title" content="${e(title)}" />
    <meta property="og:description" content="${e(description)}" />
    <meta property="og:url" content="${e(url)}" />
    <meta property="og:image" content="${e(image)}" />${defaultImageTags}
    <meta name="twitter:card" content="${card}" />
    <meta name="twitter:site" content="@TogetherForge" />
    <meta name="twitter:title" content="${e(title)}" />
    <meta name="twitter:description" content="${e(description)}" />
    <meta name="twitter:image" content="${e(image)}" />${jsonLd}
  </head>
  <body>
    <h1>${e(title)}</h1>
    <p>${e(description)}</p>
    <p><a href="${e(url)}">Open on ${e(SITE_NAME)}</a></p>
  </body>
</html>
`;
}

/** Any app path → preview meta from the shared route table. */
export function pageMeta(pathname) {
  const path = normalizePath(pathname);
  if (path === '/') {
    return {
      title: '',
      description: DEFAULT_DESCRIPTION,
      path: '/',
      type: 'website',
      jsonLd: ORGANIZATION_JSON_LD,
    };
  }
  const meta = getRouteMeta(path);
  if (!meta.known) return { title: '', description: DEFAULT_DESCRIPTION, path: '/', type: 'website' };
  return { title: meta.title, description: meta.description, path, type: 'website' };
}

/** Idea row → preview meta. Drafts never get a specific preview. */
export function ideaMeta(row, id) {
  const path = `/ideas/${id}`;
  if (!row || String(row.status || '').toLowerCase() === 'draft') {
    return { ...pageMeta('/ideas'), path };
  }
  return {
    title: row.title || 'Idea',
    description: ideaDescription(row.summary || row.description || row.problem_statement || ''),
    image: row.image_url,
    path,
  };
}

/** Project row → preview meta. Curated copy (route table) wins over the row. */
export function projectMeta(row, slug) {
  const path = `/projects/${slug}`;
  const route = getRouteMeta(path);
  if (route.known && route.title !== 'Projects') {
    return { title: route.title, description: route.description, path, type: 'website' };
  }
  if (!row) return { ...pageMeta('/projects'), path };
  return {
    title: row.title || 'Project',
    description: row.summary || row.description || route.description,
    path,
  };
}

/** Public profile row → preview meta. Banned or missing profiles get the generic card. */
export function profileMeta(row, username) {
  const path = `/u/${encodeURIComponent(username)}`;
  if (!row || String(row.moderation_status || '').toLowerCase() === 'banned') {
    return { ...pageMeta('/u'), path, type: 'website' };
  }
  const name = row.username || username;
  return {
    title: name,
    description: profileDescription(name, row.bio),
    image: row.avatar_url,
    card: 'summary',
    path: `/u/${encodeURIComponent(name)}`,
    type: 'profile',
  };
}

export { HOME_TITLE };
