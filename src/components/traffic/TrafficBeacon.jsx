/**
 * Lightweight first-party heartbeat. Failures are swallowed.
 * Skips the Moderator Traffic tab so staff viewing it do not inflate Active now.
 *
 * The interval comes from the server (beat_ms in the reply: 40 s normally,
 * longer under load). In rush mode nothing is sent except one check every
 * few minutes (utils/siteLoadMode.js).
 */
import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import {
  isModeratorTrafficTab,
  sanitizeTrafficPath,
} from '../../utils/trafficPath';
import { recordTrafficHeartbeat } from '../../services/trafficService';
import {
  nextHeartbeatDelayMs,
  shouldSendHeartbeat,
} from '../../utils/siteLoadMode';

const TrafficBeacon = () => {
  const { pathname, search } = useLocation();
  const lastPath = useRef('');
  const lastBeat = useRef(0);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    if (isModeratorTrafficTab(pathname, search)) return undefined;

    let timer = 0;
    let stopped = false;

    const schedule = () => {
      if (stopped) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(tick, nextHeartbeatDelayMs());
    };

    const beat = (isPageview) => {
      lastBeat.current = Date.now();
      void Promise.resolve(
        recordTrafficHeartbeat({
          path: sanitizeTrafficPath(window.location.pathname),
          isPageview,
        })
      ).finally(schedule);
    };

    function tick() {
      // Background tabs are not "active now" and must not keep writing
      if (document.visibilityState === 'hidden') {
        schedule();
        return;
      }
      if (isModeratorTrafficTab(window.location.pathname, window.location.search)) {
        return;
      }
      if (!shouldSendHeartbeat()) {
        schedule();
        return;
      }
      beat(false);
    }

    const path = sanitizeTrafficPath(pathname);
    const isPageview = lastPath.current !== path;
    lastPath.current = path;
    if (shouldSendHeartbeat()) {
      beat(isPageview);
    } else {
      schedule();
    }

    // Returning to the tab: report presence again without waiting a full interval
    const onVisible = () => {
      if (
        document.visibilityState === 'visible' &&
        Date.now() - lastBeat.current >= nextHeartbeatDelayMs()
      ) {
        window.clearTimeout(timer);
        tick();
      }
    };

    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [pathname, search]);

  return null;
};

export default TrafficBeacon;
