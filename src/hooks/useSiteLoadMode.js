import { useEffect, useState } from 'react';
import { getSiteLoadMode, subscribeSiteLoadMode } from '../utils/siteLoadMode';

/** Current rush-mode state; re-renders when a heartbeat reply changes it. */
export default function useSiteLoadMode() {
  const [mode, setMode] = useState(() => getSiteLoadMode());
  useEffect(() => {
    setMode(getSiteLoadMode());
    return subscribeSiteLoadMode((next) => setMode(next));
  }, []);
  return mode;
}
