import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { getRouteMeta, normalizePath } from '../utils/routeMeta';
import { applyDocumentMeta } from '../hooks/usePageMeta';

/**
 * Sets the tab title, meta description and share tags for the current
 * route (copy lives in utils/routeMeta.js). Pages with their own data (an
 * idea, a profile) refine it with usePageMeta; their effects run after this
 * one, so theirs wins.
 */
export default function RouteMeta() {
  const { pathname } = useLocation();

  useEffect(() => {
    const meta = getRouteMeta(pathname);
    applyDocumentMeta({
      title: meta.title,
      description: meta.description,
      path: normalizePath(pathname) === '/' ? '/' : pathname,
    });
  }, [pathname]);

  return null;
}
