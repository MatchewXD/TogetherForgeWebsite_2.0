/**
 * Per-route page titles and descriptions (browser tab, history, search,
 * share previews). Matched by longest path prefix, so "/ideas/123" inherits
 * "/ideas".
 *
 * Pure data + helpers, no DOM and no Vite env: api/og.js (the share-preview
 * function for link unfurlers) imports this file too, so crawlers and the
 * app always show the same copy.
 *
 * Copy rules: the first sentence says what the page is and who it is from,
 * descriptions stay under about 155 characters, and only Tether's own pages
 * name Tether.
 */

export const SITE_NAME = 'Together Forge';
export const SITE_URL = 'https://togetherforge.net';
export const TITLE_SEPARATOR = ' · ';

export const HOME_TITLE = `${SITE_NAME}${TITLE_SEPARATOR}Community-supported indie game studio`;

export const DEFAULT_DESCRIPTION =
  'Together Forge is a community-supported indie game studio building co-op games in the open. Share ideas, claim real tasks, and see how support is used.';

const PROFILE = {
  title: 'Profile',
  description:
    'A member profile on Together Forge, the community-supported indie game studio: contributions, badges, and public credit.',
};

const ROUTE_LIST = [
  ['/about', { title: 'About', description: 'About Together Forge, a community-first indie game studio: who we are, why the studio exists, and how it is run in the open.' }],
  ['/ideas/submit', { title: 'Submit an Idea', description: 'Pitch a game idea, mechanic, or system to the Together Forge community. Ideas are public, and members vote and comment on them.' }],
  ['/ideas/wizard', { title: 'Idea Wizard', description: 'A guided, step-by-step way to shape a game idea before posting it to the Together Forge Ideas board.' }],
  ['/ideas', { title: 'Ideas', description: 'The Together Forge Ideas board: game ideas, mechanics, and systems from the community. Read, vote, comment, or pitch your own.' }],
  ['/questions', { title: 'Open Questions', description: 'Open design questions from the Together Forge team. Members post answers and vote them up, and the votes help staff make the call.' }],
  ['/polls', { title: 'Polls', description: 'Community polls from Together Forge. Vote on decisions that shape the studio and its games.' }],
  ['/projects/early', { title: 'Early Game Projects', description: 'Early Game is the first stage of the Together Forge roadmap: smaller co-op games built with the community.' }],
  ['/projects/mid', { title: 'Mid Game Projects', description: 'Mid Game is the next stage of the Together Forge roadmap: large multiplayer games on the scale of Halo, built with the community.' }],
  ['/projects/late', { title: 'Late Game Projects', description: 'Late Game is the long-term goal on the Together Forge roadmap: a community-shaped MMORPG.' }],
  ['/projects/tether', { title: 'Tether', description: 'Tether is a co-op game in development at Together Forge: a linked crew crosses an alien world to bring back the core that keeps their colony alive.' }],
  ['/projects', { title: 'Projects', description: 'The Together Forge roadmap, from Early Game to Late Game, and the project in active development with its public task board.' }],
  ['/open-work', { title: 'Open Work', description: 'Open tasks on the Together Forge project task boards. Pick one, claim it, and get public credit when it ships.' }],
  ['/task-boards', { title: 'Open Work', description: 'Open tasks on the Together Forge project task boards. Pick one, claim it, and get public credit when it ships.' }],
  ['/contributors', { title: 'Contributors', description: 'The people building Together Forge: contributors credited for ideas, tasks, playtests, media, and support.' }],
  ['/get-involved', { title: 'Get Involved', description: 'How to help Together Forge: game development, ideas and feedback, media, community care, platform skills, and optional support.' }],
  ['/demos', { title: 'Mechanic Lab', description: 'The Together Forge Mechanic Lab: a shared testing ground where the community tries, discusses, and votes on game mechanics.' }],
  ['/mechanic-lab', { title: 'Mechanic Lab', description: 'The Together Forge Mechanic Lab: a shared testing ground where the community tries, discusses, and votes on game mechanics.' }],
  ['/how-it-works', { title: 'How It Works', description: 'How Together Forge works: how ideas become tasks, tasks become games, and contributors get credit along the way.' }],
  ['/media', { title: 'Media', description: 'Official Together Forge videos: studio overviews, progress reports, and guides on how to help.' }],
  ['/videos', { title: 'Media', description: 'Official Together Forge videos: studio overviews, progress reports, and guides on how to help.' }],
  ['/showcase/submit', { title: 'Submit to the Showcase', description: 'Share something you made with the Together Forge community. Staff review submissions before they appear in the Showcase.' }],
  ['/showcase', { title: 'Community Showcase', description: 'The Together Forge Community Showcase: work made and shared by members of the community.' }],
  ['/released', { title: 'Released Games', description: 'Games Together Forge has finished and shipped, each with full credits, links, and the story of how it was made.' }],
  ['/education', { title: 'Education & Apprenticeships', description: 'The Together Forge education and apprenticeship program: a long-term plan for mentorship, paid apprenticeships, and real skill transfer.' }],
  ['/apprenticeships', { title: 'Education & Apprenticeships', description: 'The Together Forge education and apprenticeship program: a long-term plan for mentorship, paid apprenticeships, and real skill transfer.' }],
  ['/faq', { title: 'FAQ', description: 'Answers to common questions about Together Forge: how the studio works, how to contribute, how support is used, and what is being built.' }],
  ['/bugs/report', { title: 'Report a Bug', description: 'Report a problem with the Together Forge website so the team can track it and fix it.' }],
  ['/report-bug', { title: 'Report a Bug', description: 'Report a problem with the Together Forge website so the team can track it and fix it.' }],
  ['/bugs', { title: 'Bug Tracker', description: 'Known issues with the Together Forge website and community bug reports, with the status of each fix.' }],
  ['/report-a-concern', { title: 'Report a Concern', description: 'Report a safety, conduct, or other concern to the Together Forge moderation team.' }],
  ['/report-concern', { title: 'Report a Concern', description: 'Report a safety, conduct, or other concern to the Together Forge moderation team.' }],
  ['/suggestions', { title: 'Platform Suggestions', description: 'Suggestions for the Together Forge website itself, not the games: payments, task boards, sign-in, and more. Vote or add your own.' }],
  ['/platform-suggestions', { title: 'Platform Suggestions', description: 'Suggestions for the Together Forge website itself, not the games: payments, task boards, sign-in, and more. Vote or add your own.' }],
  ['/donate', { title: 'Support the Studio', description: 'Support Together Forge, an independent game studio with no venture capital, and see exactly how community support is used.' }],
  ['/support-runway', { title: 'Founder Runway', description: "The Founder Runway: personal support for Together Forge's founder, kept separate from studio donations, which never pay founder wages." }],
  ['/support', { title: 'Support the Studio', description: 'Support Together Forge, an independent game studio with no venture capital, and see exactly how community support is used.' }],
  ['/donations', { title: 'Support the Studio', description: 'Support Together Forge, an independent game studio with no venture capital, and see exactly how community support is used.' }],
  ['/badges', { title: 'Badges', description: 'Together Forge badges: earned for first steps, helpful posts, collaboration, support, and shipped work, and shown on member profiles.' }],
  ['/achievements', { title: 'Badges', description: 'Together Forge badges: earned for first steps, helpful posts, collaboration, support, and shipped work, and shown on member profiles.' }],
  ['/contact', { title: 'Contact', description: 'Contact Together Forge: send a message to the studio team.' }],
  ['/terms', { title: 'Terms of Service', description: 'The Together Forge Terms of Service: the rules for using the website, its community features, and its task boards.' }],
  ['/privacy', { title: 'Privacy Policy', description: 'The Together Forge Privacy Policy: what data the website collects, why, and how it is stored and protected.' }],
  ['/guidelines', { title: 'Community Guidelines', description: 'The Together Forge Community Guidelines: how members are expected to treat each other, and how moderation works.' }],
  ['/community-guidelines', { title: 'Community Guidelines', description: 'The Together Forge Community Guidelines: how members are expected to treat each other, and how moderation works.' }],
  ['/code-of-conduct', { title: 'Community Guidelines', description: 'The Together Forge Community Guidelines: how members are expected to treat each other, and how moderation works.' }],
  ['/payments', { title: 'Payments & Refunds', description: 'How payments work at Together Forge: donations, subscriptions, refunds, and billing questions.' }],
  ['/transparency', { title: 'Transparency', description: 'The Together Forge transparency hub: legal structure, public finances, roadmaps, credits, decisions, and founder notes, published in the open.' }],
  ['/founders-thoughts', { title: "Founder's Thoughts", description: 'Notes from the founder of Together Forge: why the studio exists, how founder pay works, and why transparency matters.' }],
  ['/u', PROFILE],
  ['/profile', PROFILE],
  // Private or utility pages: a title only (robots.txt disallows most of them)
  ['/profile/edit', { title: 'Edit Profile' }],
  ['/moderator', { title: 'Moderator Dashboard' }],
  ['/dashboard', { title: 'Dashboard' }],
  ['/account', { title: 'Account' }],
  ['/confirm-email', { title: 'Confirm Email' }],
  ['/reset-password', { title: 'Reset Password' }],
];

/** Read-only view of the table (tests check every description's length). */
export const ROUTE_META = Object.freeze(
  ROUTE_LIST.map(([prefix, meta]) => Object.freeze([prefix, Object.freeze({ ...meta })]))
);

/** "Get Involved" → "Get Involved · Together Forge"; '' → home title. */
export function formatPageTitle(title) {
  const t = String(title || '').trim();
  return t ? `${t}${TITLE_SEPARATOR}${SITE_NAME}` : HOME_TITLE;
}

/** Lowercased path without a trailing slash ('/' for home). */
export function normalizePath(pathname) {
  const path = String(pathname || '/').split(/[?#]/)[0];
  return path.toLowerCase().replace(/\/+$/, '') || '/';
}

/**
 * @param {string} pathname
 * @returns {{ title: string, description: string, known: boolean }}
 *   title is the bare page title ('' on home and unknown routes);
 *   known is false when no route matched (404s get the site defaults).
 */
export function getRouteMeta(pathname) {
  const path = normalizePath(pathname);
  if (path === '/') return { title: '', description: DEFAULT_DESCRIPTION, known: true };
  let best = null;
  let bestLen = -1;
  for (const [prefix, meta] of ROUTE_LIST) {
    if (
      (path === prefix || path.startsWith(`${prefix}/`)) &&
      prefix.length > bestLen
    ) {
      best = meta;
      bestLen = prefix.length;
    }
  }
  return {
    title: best?.title || '',
    description: best?.description || DEFAULT_DESCRIPTION,
    known: Boolean(best),
  };
}

/** Collapse whitespace / markdown noise and cut at a word boundary. */
export function summarizeText(text, max = 155) {
  const clean = String(text ?? '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#*_`>~]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

/** Description for a single idea (browser tab and share preview). */
export function ideaDescription(summary) {
  return summarizeText(
    `A community game idea on the Together Forge Ideas board. ${summary || ''}`
  );
}

/** Description for a member profile (browser tab and share preview). */
export function profileDescription(username, bio) {
  const name = String(username || '').trim() || 'A member';
  const text = String(bio || '').trim();
  return text
    ? summarizeText(`${name} on Together Forge. ${text}`)
    : summarizeText(`${name} is a member of Together Forge, the community-supported indie game studio: contributions, badges, and public credit.`);
}

/** JSON-LD Organization for the home page (index.html carries the same). */
export const ORGANIZATION_JSON_LD = Object.freeze({
  '@context': 'https://schema.org',
  '@type': 'Organization',
  name: SITE_NAME,
  url: `${SITE_URL}/`,
  logo: `${SITE_URL}/favicon.png`,
  description: DEFAULT_DESCRIPTION,
  sameAs: [
    'https://www.youtube.com/@TogetherForge',
    'https://x.com/TogetherForge',
    'https://discord.gg/fHjR5q4Puv',
  ],
});
