/**
 * Global unread notices (avatar + dashboard cards).
 * Does not include Ideas new-activity.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useLocation } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import {
  hasMemberNoticePin,
  hasStaffQueuePin,
  keysFromNoticeSummary,
  asAutoReleaseNotice,
  filterUnseenAutoReleases,
  readDeletedNoticeIds,
  readSeenNoticeKeys,
  rememberNoticeKeys,
  summarizeUserNotices,
} from '../utils/userNotices';
import { EMPTY_STAFF_ATTENTION } from '../constants/staffAttention';
import { isSpikeMode } from '../utils/siteLoadMode';

/**
 * Backup poll for notices. Realtime on dashboard_notices covers the inbox, so
 * this only catches the rest (join requests, suggestions, claim notices).
 * In rush mode the poll and the page-change refresh are skipped; Realtime,
 * tab focus and explicit refreshes still work.
 */
export const NOTICES_POLL_MS = 120_000;

/**
 * The notice services are only needed for signed-in members, so they load on
 * demand instead of shipping in the first bundle every visitor downloads.
 */
function loadNoticeServices() {
  return Promise.all([
    import('../services/tasksService'),
    import('../services/taskSuggestionsService'),
    import('../services/dashboardNoticesService'),
    import('../services/openQuestionsService'),
  ]).then(([tasks, suggestions, dashboard, questions]) => ({
    tasksService: tasks.tasksService,
    taskSuggestionsService: suggestions.taskSuggestionsService,
    dashboardNoticesService: dashboard.dashboardNoticesService,
    openQuestionsService: questions.openQuestionsService,
  }));
}

async function loadStaffAttentionCounts(uid) {
  const mod = await import('../services/staffAttentionService');
  return mod.loadStaffAttentionCounts(uid);
}

/** Signed-in user id from the local session (no Auth server round trip). */
async function currentUserId() {
  const { data } = await supabase.auth.getSession();
  return data?.session?.user?.id || null;
}

const EMPTY = {
  joinRequests: false,
  suggestions: false,
  noticesCard: false,
  global: false,
  joinIds: [],
  suggestionIds: [],
  noticeIds: [],
  staffAttention: EMPTY_STAFF_ATTENTION,
};

const UserNoticesContext = createContext({
  ...EMPTY,
  memberPin: false,
  staffPin: false,
  refresh: async () => {},
  ingestItems: () => {},
  markDashboardSeen: () => {},
});

function filterLegacyClaimSplits(splits) {
  let seen = [];
  try {
    seen = JSON.parse(localStorage.getItem('tf_claim_split_seen') || '[]');
  } catch {
    seen = [];
  }
  return (splits || []).filter((n) => n?.id && !seen.includes(n.id));
}

async function loadNoticeItems() {
  const {
    tasksService,
    taskSuggestionsService,
    dashboardNoticesService,
    openQuestionsService,
  } = await loadNoticeServices();
  const [
    joinRequests,
    suggestions,
    claimSplits,
    autoReleases,
    inbox,
    hiddenReplies,
  ] = await Promise.all([
      tasksService.listMyPendingJoinRequests().catch(() => []),
      taskSuggestionsService.listMine().catch(() => []),
      tasksService.listMyRecentClaimSplits({ days: 14, limit: 20 }).catch(() => []),
      tasksService.listMyRecentAutoReleases({ days: 14, limit: 20 }).catch(() => []),
      dashboardNoticesService.listMine({ limit: 30 }).catch((err) => {
        console.warn('[notices] dashboard inbox', err);
        return [];
      }),
      openQuestionsService.listMyHiddenReplyNotices({ limit: 20 }).catch((err) => {
        console.warn('[notices] hidden OQ replies', err);
        return [];
      }),
    ]);
  const inboxSourceIds = new Set(
    (inbox || []).map((n) => n.sourceId).filter(Boolean)
  );
  const fallbackHides = (hiddenReplies || []).filter(
    (n) => n?.replyId && !inboxSourceIds.has(n.replyId)
  );
  return {
    joinRequests: joinRequests || [],
    suggestions: suggestions || [],
    noticeItems: [
      ...(inbox || []),
      ...fallbackHides,
      ...filterLegacyClaimSplits(claimSplits).map((n) => ({
        ...n,
        kind: n.kind || 'claim',
      })),
      ...filterUnseenAutoReleases(autoReleases)
        .map(asAutoReleaseNotice)
        .filter(Boolean),
    ],
  };
}

export function UserNoticesProvider({ children }) {
  const location = useLocation();
  const [userId, setUserId] = useState(null);
  const [flags, setFlags] = useState(EMPTY);
  const flagsRef = useRef(flags);
  flagsRef.current = flags;
  const pathRef = useRef(location.pathname);

  const refresh = useCallback(async () => {
    const uid = await currentUserId();
    if (!uid) {
      setFlags(EMPTY);
      return EMPTY;
    }
    let items;
    let staffAttention;
    try {
      [items, staffAttention] = await Promise.all([
        loadNoticeItems(),
        loadStaffAttentionCounts(uid),
      ]);
    } catch (err) {
      // e.g. a notice chunk missing right after a deploy: keep current pins
      console.warn('[notices] refresh failed', err);
      return flagsRef.current;
    }
    const next = {
      ...summarizeUserNotices({
        ...items,
        seen: readSeenNoticeKeys(uid),
        deleted: readDeletedNoticeIds(uid),
      }),
      staffAttention: staffAttention || EMPTY_STAFF_ATTENTION,
    };
    setFlags(next);
    return next;
  }, []);

  const ingestItems = useCallback((items) => {
    void (async () => {
      const uid = await currentUserId();
      if (!uid) return;
      const next = {
        ...summarizeUserNotices({
          joinRequests: items?.joinRequests || [],
          suggestions: items?.suggestions || [],
          noticeItems: items?.noticeItems || [],
          seen: readSeenNoticeKeys(uid),
          deleted: readDeletedNoticeIds(uid),
        }),
        staffAttention:
          flagsRef.current.staffAttention || EMPTY_STAFF_ATTENTION,
      };
      setFlags(next);
    })();
  }, []);

  const markDashboardSeen = useCallback(() => {
    if (!userId) return;
    rememberNoticeKeys(userId, keysFromNoticeSummary(flagsRef.current));
    void refresh();
  }, [userId, refresh]);

  useEffect(() => {
    let cancelled = false;
    supabase.auth.getSession().then(({ data }) => {
      if (!cancelled) setUserId(data?.session?.user?.id || null);
    });
    const { data: listener } = supabase.auth.onAuthStateChange(
      (event, session) => {
        if (
          event === 'INITIAL_SESSION' ||
          event === 'SIGNED_IN' ||
          event === 'SIGNED_OUT' ||
          event === 'USER_UPDATED' ||
          event === 'TOKEN_REFRESHED'
        ) {
          setUserId(session?.user?.id || null);
        }
      }
    );
    return () => {
      cancelled = true;
      listener?.subscription?.unsubscribe?.();
    };
  }, []);

  useEffect(() => {
    if (!userId) {
      setFlags(EMPTY);
      return undefined;
    }
    void refresh();
    const onRefresh = () => {
      void refresh();
    };
    window.addEventListener('tf-user-notices-refresh', onRefresh);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    const poll = window.setInterval(() => {
      if (document.visibilityState === 'visible' && !isSpikeMode()) {
        void refresh();
      }
    }, NOTICES_POLL_MS);
    const channel = supabase
      .channel(`dashboard-notices:${userId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'dashboard_notices',
          filter: `user_id=eq.${userId}`,
        },
        () => {
          void refresh();
        }
      )
      .subscribe();
    return () => {
      window.removeEventListener('tf-user-notices-refresh', onRefresh);
      document.removeEventListener('visibilitychange', onVisible);
      window.clearInterval(poll);
      supabase.removeChannel(channel);
    };
  }, [userId, refresh]);

  useEffect(() => {
    const prev = pathRef.current;
    pathRef.current = location.pathname;
    const wasDashboard = prev === '/dashboard' || prev.startsWith('/dashboard/');
    const onDashboard =
      location.pathname === '/dashboard' ||
      location.pathname.startsWith('/dashboard/');
    if (wasDashboard && !onDashboard) {
      markDashboardSeen();
    } else if (userId && !isSpikeMode()) {
      void refresh();
    }
  }, [location.pathname, markDashboardSeen, refresh, userId]);

  const value = useMemo(
    () => ({
      ...flags,
      memberPin: hasMemberNoticePin(flags),
      staffPin: hasStaffQueuePin(flags.staffAttention),
      refresh,
      ingestItems,
      markDashboardSeen,
    }),
    [flags, refresh, ingestItems, markDashboardSeen]
  );

  return (
    <UserNoticesContext.Provider value={value}>
      {children}
    </UserNoticesContext.Provider>
  );
}

export function useUserNotices() {
  return useContext(UserNoticesContext);
}
