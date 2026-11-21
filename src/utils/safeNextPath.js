/**
 * Validate a `?next=` value before redirecting after sign-in.
 *
 * Only same-site paths are allowed ("/dashboard", "/report-bug?x=1").
 * Rejects absolute URLs, protocol-relative "//host", backslash tricks
 * ("/\\host" is read as "//host" by browsers) and control characters.
 *
 * @param {unknown} raw
 * @returns {string|null} the path, or null when it is not safe
 */
export function safeNextPath(raw) {
  const s = String(raw ?? '').trim();
  if (!s.startsWith('/') || s.startsWith('//')) return null;
  if (s.includes('\\') || s.includes('://')) return null;
  for (const ch of s) {
    const code = ch.charCodeAt(0);
    if (code < 0x20 || code === 0x7f) return null;
  }
  return s;
}

/**
 * Sign-in link that brings the visitor back to `next` afterwards.
 * Falls back to plain `/account` when `next` is missing, unsafe, or is the
 * account page itself.
 *
 * @param {unknown} next same-site path, e.g. "/projects/tether/board"
 * @returns {string}
 */
export function signInPath(next) {
  const safe = safeNextPath(next);
  if (!safe) return '/account';
  const pathOnly = safe.split(/[?#]/)[0];
  if (pathOnly === '/account' || pathOnly.startsWith('/account/')) {
    return '/account';
  }
  return `/account?next=${encodeURIComponent(safe)}`;
}
