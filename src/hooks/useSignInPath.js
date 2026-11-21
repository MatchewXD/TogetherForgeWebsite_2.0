import { useLocation } from 'react-router-dom';
import { signInPath } from '../utils/safeNextPath';

/**
 * Sign-in link for the current page: /account?next=<this page>, so a new
 * visitor lands back where they were after signing in or joining.
 * @returns {string}
 */
export function useSignInPath() {
  const location = useLocation();
  return signInPath(`${location.pathname}${location.search}`);
}
