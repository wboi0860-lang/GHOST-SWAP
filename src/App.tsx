import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Flame,
  Heart,
  LifeBuoy,
  MessageSquare,
  Plus,
  User,
} from 'lucide-react';
import { ChatWorkspace } from './components/ChatWorkspace';
import { LikesAndVipView } from './components/LikesAndVipView';
import { MatchCelebrationModal } from './components/MatchCelebrationModal';
import { PostItemSheet } from './components/PostItemSheet';
import { PublicProfileView } from './components/PublicProfileView';
import { SupportModal } from './components/SupportModal';
import { SwipeStage } from './components/SwipeStage';
import {
  clearAuthSession,
  fetchIncomingLikes,
  fetchItemById,
  fetchLiveUsers,
  fetchMatches,
  fetchMyState,
  fetchSwipeDeck,
  followUser,
  getMemorySessionToken,
  getStoredSwapId,
  lookupUserBySwapNumber,
  openDirectSwapChat,
  setStoredSwapId,
  submitSwipe,
  unfollowUser,
} from './lib/api';
import { AcceptTermsScreen } from './components/AcceptTermsScreen';
import { AuthOnboarding, SplashScreen } from './components/AuthOnboarding';
import { BANNED_DEVICE_MESSAGE } from './components/BannedDeviceScreen';
import { signOutSupabaseGoogle } from './lib/supabaseClient';
import type {
  ChatMessage,
  FollowUserSummary,
  GhostUser,
  IncomingLike,
  ItemCategory,
  LiveUserSummary,
  MatchView,
  PublicUserProfile,
  SwapItem,
} from './types';
 
type ActiveTab = 'swipe' | 'likes' | 'chats' | 'profile';

export default function App() {
  const [user, setUser] = useState<GhostUser | null>(null);
  const [myItems, setMyItems] = useState<SwapItem[]>([]);
  const [myFollowers, setMyFollowers] = useState<FollowUserSummary[]>([]);
  const [myFollowing, setMyFollowing] = useState<FollowUserSummary[]>([]);
  const [selectedOfferId, setSelectedOfferId] = useState<string | null>(null);
  const [deck, setDeck] = useState<SwapItem[]>([]);
  const [categoryFilter, setCategoryFilter] = useState<ItemCategory | 'All'>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [matches, setMatches] = useState<MatchView[]>([]);
  const [selectedMatchId, setSelectedMatchId] = useState<string | null>(null);
  const [likesData, setLikesData] = useState<{
    is_vip: boolean;
    count: number;
    likes: IncomingLike[];
  }>({ is_vip: false, count: 0, likes: [] });

  const [activeTab, setActiveTab] = useState<ActiveTab>('swipe');
  const [viewedProfile, setViewedProfile] = useState<PublicUserProfile | null>(null);
  const [showPostSheet, setShowPostSheet] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [supportModalState, setSupportModalState] = useState<{
    open: boolean;
    info?: string;
  }>({ open: false });
  const [openVipSignal, setOpenVipSignal] = useState(0);
  const [celebratingMatch, setCelebratingMatch] = useState<MatchView | null>(null);
  const [latestWsMessage, setLatestWsMessage] = useState<ChatMessage | null>(null);
  const [postedToast, setPostedToast] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);

  const [liveUsers, setLiveUsers] = useState<LiveUserSummary[]>([]);
  const [showSplash, setShowSplash] = useState(true);
  const [splashFading, setSplashFading] = useState(false);
  const [authChecked, setAuthChecked] = useState(false);
  const [bootError, setBootError] = useState<string | null>(null);
  const [actionBanner, setActionBanner] = useState<string | null>(null);
  const [isOffline, setIsOffline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? !navigator.onLine : false,
  );
  const [gmpQuotaExceeded, setGmpQuotaExceeded] = useState(false);
  const [loadingDeck, setLoadingDeck] = useState(true);
  const [swiping, setSwiping] = useState(false);

  useEffect(() => {
    const onQuota = () => setGmpQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuota);
  }, []);

  function sortMatchesNewestFirst(list: MatchView[]): MatchView[] {
    return [...list].sort((a, b) => {
      const aTime = a.last_message_at || a.created_at;
      const bTime = b.last_message_at || b.created_at;
      return bTime.localeCompare(aTime);
    });
  }

  const refreshAllForSession = useCallback(
    async (category: ItemCategory | 'All' = categoryFilter, query: string = searchQuery) => {
      const [meRes, deckRes, matchRes, likesRes, liveRes] = await Promise.all([
        fetchMyState(),
        fetchSwipeDeck(category, query),
        fetchMatches(),
        fetchIncomingLikes(),
        fetchLiveUsers().catch(() => [] as LiveUserSummary[]),
      ]);
      setUser(meRes.user);
      setStoredSwapId(meRes.user.swap_number);
      setMyItems(meRes.myItems);
      setMyFollowers(meRes.followers);
      setMyFollowing(meRes.following);
      setDeck(deckRes);
      setMatches(matchRes);
      setLikesData(likesRes);
      setLiveUsers(liveRes);
      const activeOwn = meRes.myItems.filter((i) => !i.is_swapped && !i.is_held);
      if (activeOwn.length > 0 && !activeOwn.some((i) => i.id === selectedOfferId)) {
        setSelectedOfferId(activeOwn[0]!.id);
      } else if (activeOwn.length === 0) {
        setSelectedOfferId(null);
      }
    },
    [categoryFilter, searchQuery, selectedOfferId],
  );

  const activeOfferItems = myItems.filter((i) => !i.is_swapped && !i.is_held);

  useEffect(() => {
    let cancelled = false;
    const fadeTimer = setTimeout(() => {
      if (!cancelled) setSplashFading(true);
    }, 2800);
    const splashTimer = setTimeout(() => {
      if (!cancelled) setShowSplash(false);
    }, 3300);

    async function boot() {
      try {
        const existingToken = getMemorySessionToken();
        const storedSwapId = getStoredSwapId();
        if (existingToken && storedSwapId) {
          try {
            await refreshAllForSession('All');
            return;
          } catch (err) {
            clearAuthSession();
            const message = err instanceof Error ? err.message : '';
            const lower = message.toLowerCase();
            if (lower.includes('has been banned') || lower.includes('device is banned')) {
              void signOutSupabaseGoogle();
              if (!cancelled) {
                setAuthError(BANNED_DEVICE_MESSAGE);
              }
            } else if (message.toLowerCase().includes('another device')) {
              void signOutSupabaseGoogle();
              if (!cancelled) {
                setAuthError(message);
              }
            }
          }
        } else {
          clearAuthSession();
        }
      } catch (err) {
        if (!cancelled) {
          setBootError(err instanceof Error ? err.message : 'Failed to initialize SWAP.');
        }
      } finally {
        if (!cancelled) {
          setAuthChecked(true);
          setLoadingDeck(false);
        }
      }
    }
    void boot();
    return () => {
      cancelled = true;
      clearTimeout(fadeTimer);
      clearTimeout(splashTimer);
    };
  }, []);

  const matchesRef = useRef<MatchView[]>([]);
  matchesRef.current = matches;

  // Real-time WebSocket connection with ping keepalive, exponential backoff, and online/visibility resync
  useEffect(() => {
    const token = getMemorySessionToken();
    if (!user?.ghost_id || !token) return;

    let closed = false;
    let socket: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let pingTimer: ReturnType<typeof setInterval> | null = null;
    let attempt = 0;

    function clearTimers() {
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (pingTimer) {
        clearInterval(pingTimer);
        pingTimer = null;
      }
    }

    function connect() {
      if (closed) return;
      clearTimers();
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
      socket = ws;
      wsRef.current = ws;

      ws.addEventListener('open', () => {
        attempt = 0;
        const currentToken = getMemorySessionToken();
        if (currentToken) {
          ws.send(JSON.stringify({ type: 'auth', token: currentToken }));
        }
        pingTimer = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping' }));
          }
        }, 25000);
      });

      ws.addEventListener('message', (event) => {
        try {
          const data = JSON.parse(String(event.data)) as {
            type?: string;
            match?: MatchView;
            message?: ChatMessage;
            matchId?: string;
            fromGhostId?: string;
            payload?: unknown;
            error?: string;
            reason?: string;
          };
          if (data.type === 'pong') return;
          if (data.type === 'auth:logout') {
            closed = true;
            clearTimers();
            clearAuthSession();
            void signOutSupabaseGoogle();
            setUser(null);
            setAuthError(
              data.reason ||
                'You were signed out because your account logged in on another device.',
            );
            return;
          }
          if (data.type === 'auth:ok' || data.type === 'presence:update') {
            void fetchLiveUsers().then(setLiveUsers).catch(() => {});
            void fetchMatches()
              .then((fresh) => setMatches(sortMatchesNewestFirst(fresh)))
              .catch(() => {});
          }
          if (
            (data.type === 'match:created' ||
              data.type === 'match:updated' ||
              data.type === 'chat:message') &&
            data.match
          ) {
            const incomingMatch = data.match;
            setMatches((prev) =>
              sortMatchesNewestFirst([
                incomingMatch,
                ...prev.filter((m) => m.id !== incomingMatch.id),
              ]),
            );
          }
          if (data.type === 'chat:message' && data.message) {
            setLatestWsMessage(data.message);
          }
        } catch {
          // Ignore malformed WS message
        }
      });

      ws.addEventListener('close', () => {
        if (wsRef.current === ws) wsRef.current = null;
        clearTimers();
        if (!closed) {
          const delayMs = Math.min(1000 * Math.pow(2, attempt), 10000);
          attempt += 1;
          reconnectTimer = setTimeout(connect, delayMs);
        }
      });
    }

    const handleOnline = () => {
      setIsOffline(false);
      setActionBanner(null);
      if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
        attempt = 0;
        connect();
      }
      void refreshAllForSession().catch(() => {});
    };

    const handleOffline = () => {
      setIsOffline(true);
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
          attempt = 0;
          connect();
        }
        void refreshAllForSession().catch(() => {});
      }
    };

    const handleSessionInvalidated = (evt: Event) => {
      const detail = (evt as CustomEvent<{ message?: string }>).detail;
      closed = true;
      clearTimers();
      clearAuthSession();
      void signOutSupabaseGoogle();
      setUser(null);
      setAuthError(
        detail?.message ||
          'You were signed out because your account logged in on another device.',
      );
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('swap-session-invalidated', handleSessionInvalidated);
    document.addEventListener('visibilitychange', handleVisibility);

    connect();
    return () => {
      closed = true;
      clearTimers();
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('swap-session-invalidated', handleSessionInvalidated);
      document.removeEventListener('visibilitychange', handleVisibility);
      if (wsRef.current === socket) wsRef.current = null;
      socket?.close();
    };
  }, [user?.ghost_id]);

  async function handleChangeCategory(nextCat: ItemCategory | 'All') {
    setCategoryFilter(nextCat);
    setLoadingDeck(true);
    try {
      const items = await fetchSwipeDeck(nextCat, searchQuery);
      setDeck(items);
    } catch (err) {
      setActionBanner(err instanceof Error ? err.message : 'Could not load items.');
    } finally {
      setLoadingDeck(false);
    }
  }

  async function handleSearchItems(nextQuery: string) {
    setSearchQuery(nextQuery);
    setLoadingDeck(true);
    try {
      const items = await fetchSwipeDeck(categoryFilter, nextQuery);
      setDeck(items);
    } catch (err) {
      setActionBanner(err instanceof Error ? err.message : 'Search failed.');
    } finally {
      setLoadingDeck(false);
    }
  }

  async function handleRefreshDeck() {
    setLoadingDeck(true);
    try {
      const items = await fetchSwipeDeck(categoryFilter, searchQuery);
      setDeck(items);
      setActionBanner(null);
    } catch (err) {
      setActionBanner(err instanceof Error ? err.message : 'Could not refresh items.');
    } finally {
      setLoadingDeck(false);
    }
  }

    async function handleSwipe(item: SwapItem, direction: 'like' | 'hate') {
    if (swiping) return;
    const removeCard = () => setDeck((prev) => prev.filter((d) => d.id !== item.id));
    if (direction === 'like' && item.owner_ghost_id === user?.ghost_id) {
      setActionBanner('This is your own post, so it cannot be liked.');
      return;
    }
    if (item.liked_by_me) {
      if (direction === 'hate') removeCard(); // move on, keep the saved like
      return;
    }
    setSwiping(true);
    setActionBanner(null);
    if (direction === 'hate') removeCard();
    try {
      const offerId =
        activeOfferItems.find((i) => i.id === selectedOfferId)?.id ||
        activeOfferItems[0]?.id ||
        null;
      const res = await submitSwipe(item.id, direction, offerId);
      setUser(res.user);
      if (direction === 'like') {
        setDeck((prev) =>
          prev.map((d) =>
            d.id === item.id
              ? { ...d, liked_by_me: true, likes_count: (d.likes_count ?? 0) + 1 }
              : d,
          ),
        );
      }
      if (res.matched && res.match) {
        const newMatch = res.match;
        setMatches((prev) => [newMatch, ...prev.filter((m) => m.id !== newMatch.id)]);
        setCelebratingMatch(newMatch);
      }
    } catch (err) {
      setDeck((prev) => (prev.some((d) => d.id === item.id) ? prev : [item, ...prev]));
      setActionBanner(err instanceof Error ? err.message : 'Swipe failed. Check connection.');
    } finally {
      setSwiping(false);
    }
  }

  async function handleItemPosted(item: SwapItem, updatedUser: GhostUser) {
    setMyItems((prev) => [item, ...prev]);
    setSelectedOfferId(item.id);
    setUser(updatedUser);
    setShowPostSheet(false);
    setViewedProfile(null);
    setCategoryFilter('All');
    setSearchQuery('');
    setActiveTab('swipe');
    setPostedToast('Posted!');
    window.setTimeout(() => {
      setPostedToast((prev) => (prev === 'Posted!' ? null : prev));
    }, 3000);
    const [likesRes, deckRes] = await Promise.all([
      fetchIncomingLikes(),
      fetchSwipeDeck('All', ''),
    ]);
    setLikesData(likesRes);
    setDeck(deckRes);
  }

  async function handleProfileItemUpdated(updatedItem: SwapItem, updatedUser: GhostUser) {
    setMyItems((prev) => {
      const next = prev.map((it) => (it.id === updatedItem.id ? updatedItem : it));
      const activeNext = next.filter((i) => !i.is_swapped && !i.is_held);
      if (!activeNext.some((i) => i.id === selectedOfferId)) {
        setSelectedOfferId(activeNext[0]?.id ?? null);
      }
      return next;
    });
    setUser(updatedUser);
    const [deckRes, likesRes, matchRes] = await Promise.all([
      fetchSwipeDeck(categoryFilter, searchQuery),
      fetchIncomingLikes(),
      fetchMatches(),
    ]);
    setDeck(deckRes);
    setLikesData(likesRes);
    setMatches(matchRes);
  }

  async function handleProfileItemDeleted(deletedId: string, updatedUser: GhostUser) {
    setMyItems((prev) => {
      const next = prev.filter((it) => it.id !== deletedId);
      const activeNext = next.filter((i) => !i.is_swapped && !i.is_held);
      if (!activeNext.some((i) => i.id === selectedOfferId)) {
        setSelectedOfferId(activeNext[0]?.id ?? null);
      }
      return next;
    });
    setDeck((prev) => prev.filter((d) => d.id !== deletedId));
    setUser(updatedUser);
    const [deckRes, likesRes, matchRes] = await Promise.all([
      fetchSwipeDeck(categoryFilter, searchQuery),
      fetchIncomingLikes(),
      fetchMatches(),
    ]);
    setDeck(deckRes);
    setLikesData(likesRes);
    setMatches(matchRes);
  }

  function handleOpenMatchFromModal(matchId: string) {
    setCelebratingMatch(null);
    setSelectedMatchId(matchId);
    setActiveTab('chats');
  }

  function handleMatchUpdated(updated: MatchView) {
    setMatches((prev) =>
      sortMatchesNewestFirst(
        prev.some((m) => m.id === updated.id)
          ? prev.map((m) => (m.id === updated.id ? updated : m))
          : [updated, ...prev],
      ),
    );
  }

  function handleOpenChatById(matchId: string) {
    setViewedProfile(null);
    setSelectedMatchId(matchId);
    setActiveTab('chats');
  }

  async function handleStartDirectChat(targetSwapNumber: string) {
    const match = await openDirectSwapChat(targetSwapNumber);
    setMatches((prev) =>
      sortMatchesNewestFirst([match, ...prev.filter((m) => m.id !== match.id)]),
    );
    setViewedProfile(null);
    setSelectedMatchId(match.id);
    setActiveTab('chats');
  }

  async function handleRefreshLikes() {
    const res = await fetchIncomingLikes();
    setLikesData(res);
  }

  async function handleSearchSwapNumber(rawQuery: string) {
    const profile = await lookupUserBySwapNumber(rawQuery);
    if (user && profile.ghost_id === user.ghost_id) {
      setViewedProfile(null);
      setActiveTab('profile');
      return;
    }
    setViewedProfile(profile);
  }

  async function handleToggleFollow(
    swapNumber: string,
    currentlyFollowing: boolean,
    openProfileAfter = true,
  ) {
    const res = currentlyFollowing
      ? await unfollowUser(swapNumber)
      : await followUser(swapNumber);
    if (openProfileAfter) {
      setViewedProfile(res.profile);
    }
    setUser(res.user);
    setMyFollowers(res.followers);
    setMyFollowing(res.following);
    const updatedDeck = await fetchSwipeDeck(categoryFilter, searchQuery);
    setDeck((prev) => {
      const activeId = prev[0]?.id;
      if (openProfileAfter || !activeId) return updatedDeck;
      const activeUpdated = updatedDeck.find((item) => item.id === activeId);
      if (!activeUpdated) return updatedDeck;
      return [activeUpdated, ...updatedDeck.filter((item) => item.id !== activeId)];
    });
  }

  function selectTab(nextTab: ActiveTab) {
    setViewedProfile(null);
    setActiveTab(nextTab);
    if (!user) return;
    if (nextTab === 'profile') {
      void fetchMyState()
        .then((meRes) => {
          setUser(meRes.user);
          setMyItems(meRes.myItems);
          setMyFollowers(meRes.followers);
          setMyFollowing(meRes.following);
        })
        .catch(() => {
          // silent background sync
        });
    } else if (nextTab === 'swipe') {
      void fetchSwipeDeck(categoryFilter, searchQuery)
        .then((items) => setDeck(items))
        .catch(() => {
          // silent background sync
        });
    }
  }

  function openProfileWithVipPopup() {
    setViewedProfile(null);
    setActiveTab('profile');
    setOpenVipSignal((n) => n + 1);
  }

  function handleAuthenticated(authedUser: GhostUser, notice?: string) {
    setBootError(null);
    setAuthError(null);
    setActionBanner(notice ?? null);
    setUser(authedUser);
    setStoredSwapId(authedUser.swap_number);
    setActiveTab('swipe');
    setViewedProfile(null);
    setLoadingDeck(true);
    void refreshAllForSession('All')
      .catch((err) => {
        const message = err instanceof Error ? err.message : 'Failed to load SWAP feed.';
        const lower = message.toLowerCase();
        if (lower.includes('has been banned') || lower.includes('device is banned')) {
          clearAuthSession();
          void signOutSupabaseGoogle();
          setUser(null);
          setAuthError(BANNED_DEVICE_MESSAGE);
          return;
        }
        setActionBanner(message);
      })
      .finally(() => {
        setLoadingDeck(false);
      });
  }

  function handleSignOut() {
    clearAuthSession();
    void signOutSupabaseGoogle();
    setAuthError(null);
    setActionBanner(null);
    setUser(null);
    setMyItems([]);
    setMyFollowers([]);
    setMyFollowing([]);
    setDeck([]);
    setMatches([]);
    setSelectedMatchId(null);
    setSelectedOfferId(null);
    setLikesData({ is_vip: false, count: 0, likes: [] });
    setViewedProfile(null);
    setShowPostSheet(false);
    setCelebratingMatch(null);
    setLiveUsers([]);
    setActiveTab('swipe');
  }

  async function handleOpenItemInSwipe(itemId: string) {
    try {
      const targetItem = await fetchItemById(itemId);
      setViewedProfile(null);
      setCategoryFilter('All');
      setSearchQuery('');
      setActiveTab('swipe');
      setDeck((prev) => [targetItem, ...prev.filter((i) => i.id !== targetItem.id)]);
      void fetchSwipeDeck('All', '')
        .then((fresh) => {
          setDeck([targetItem, ...fresh.filter((i) => i.id !== targetItem.id)]);
        })
        .catch(() => {});
    } catch (err) {
      setActionBanner(
        err instanceof Error ? err.message : 'This item could not be opened.',
      );
    }
  }

  if (showSplash || !authChecked) {
    return <SplashScreen exiting={splashFading} />;
  }

  if (bootError && !user) {
    return (
      <div className="min-h-screen bg-[#07070A] text-white flex items-center justify-center p-6">
        <div className="max-w-sm text-center space-y-4">
          <h1 className="font-display text-2xl font-bold">SWAP</h1>
          <p className="text-sm text-rose-300">{bootError}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="min-h-[44px] px-6 rounded-xl bg-violet-600 hover:bg-violet-500 text-sm font-semibold cursor-pointer"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <AuthOnboarding
        initialError={authError}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  if (!user.accepted_terms) {
    return (
      <AcceptTermsScreen
        onAccepted={(updatedUser) => {
          setUser(updatedUser);
        }}
      />
    );
  }

  return (
    <div className="h-[100svh] w-screen overflow-hidden bg-[#07070A] text-[#F4F3F8] flex flex-col lg:flex-row">
      {/* Desktop Left Navigation Rail */}
      <aside className="hidden lg:flex lg:w-[240px] shrink-0 flex-col justify-between border-r border-white/[0.07] bg-[#0B0A10] p-5">
        <div className="space-y-8">
          <div className="space-y-1">
            <div className="font-display text-xl font-extrabold tracking-tight text-white whitespace-nowrap">
              SWAP
            </div>
            <div className="font-mono-tabular text-xs text-violet-300">
              {user.swap_number}
            </div>
          </div>

          <nav className="space-y-1.5" aria-label="Main navigation">
            <button
              type="button"
              onClick={() => selectTab('swipe')}
              className={`w-full min-h-[44px] px-3.5 rounded-xl flex items-center gap-3 text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                activeTab === 'swipe' && !viewedProfile
                  ? 'bg-violet-600/20 text-white border border-violet-500/40'
                  : 'text-zinc-400 hover:text-white hover:bg-white/[0.04]'
              }`}
            >
              <Flame className="w-4 h-4 shrink-0" />
              <span>Swipe</span>
            </button>

            <button
              type="button"
              onClick={() => {
                selectTab('likes');
                void handleRefreshLikes();
              }}
              className={`w-full min-h-[44px] px-3.5 rounded-xl flex items-center justify-between text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                activeTab === 'likes' && !viewedProfile
                  ? 'bg-violet-600/20 text-white border border-violet-500/40'
                  : 'text-zinc-400 hover:text-white hover:bg-white/[0.04]'
              }`}
            >
              <span className="flex items-center gap-3">
                <Heart className="w-4 h-4 shrink-0" />
                <span>Likes</span>
              </span>
              {user.is_vip && likesData.count > 0 && (
                <span className="font-mono-tabular text-xs text-violet-300">
                  {likesData.count}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => selectTab('chats')}
              className={`w-full min-h-[44px] px-3.5 rounded-xl flex items-center justify-between text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                activeTab === 'chats' && !viewedProfile
                  ? 'bg-violet-600/20 text-white border border-violet-500/40'
                  : 'text-zinc-400 hover:text-white hover:bg-white/[0.04]'
              }`}
            >
              <span className="flex items-center gap-3">
                <MessageSquare className="w-4 h-4 shrink-0" />
                <span>Chats</span>
              </span>
              {(() => {
                const unread = matches.reduce((sum, m) => sum + m.unread_count, 0);
                if (unread > 0) {
                  return (
                    <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-violet-600 text-white font-mono-tabular text-[11px] font-bold flex items-center justify-center">
                      {unread}
                    </span>
                  );
                }
                return matches.length > 0 ? (
                  <span className="font-mono-tabular text-xs text-violet-300">
                    {matches.length}
                  </span>
                ) : null;
              })()}
            </button>

            <button
              type="button"
              onClick={() => selectTab('profile')}
              className={`w-full min-h-[44px] px-3.5 rounded-xl flex items-center justify-between text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                activeTab === 'profile' && !viewedProfile
                  ? user.has_gold_profile
                    ? 'bg-amber-500/20 text-amber-200 border border-amber-400/50'
                    : 'bg-violet-600/20 text-white border border-violet-500/40'
                  : 'text-zinc-400 hover:text-white hover:bg-white/[0.04]'
              }`}
            >
              <span className="flex items-center gap-3">
                <User className={`w-4 h-4 shrink-0 ${user.has_gold_profile ? 'text-amber-300' : ''}`} />
                <span>Profile</span>
              </span>
              {user.is_vip ? (
                <span className="font-mono-tabular text-[11px] text-amber-300">VIP</span>
              ) : user.is_100k_creator ? (
                <span className="font-mono-tabular text-[11px] text-amber-300">100K</span>
              ) : null}
            </button>
          </nav>
        </div>

        <div className="space-y-2.5">
          <button
            type="button"
            onClick={() => setShowPostSheet(true)}
            className="w-full min-h-[48px] rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold text-sm flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Post Item</span>
          </button>
          <button
            type="button"
            onClick={() => setSupportModalState({ open: true })}
            className="w-full min-h-[38px] px-3 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-zinc-300 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <LifeBuoy className="w-3.5 h-3.5 text-rose-300 shrink-0" />
            <span>Help / Scam Support</span>
          </button>
        </div>
      </aside>

      {/* Mobile Compact Header (<= 48px) */}
      <header className="lg:hidden h-12 px-4 border-b border-white/[0.07] bg-[#0B0A10] flex items-center justify-between gap-2 shrink-0">
        <span className="font-display text-base font-extrabold tracking-tight text-white whitespace-nowrap flex items-center gap-1.5">
          <span>SWAP</span>
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setSupportModalState({ open: true })}
            aria-label="Scam support and help"
            className="w-8 h-8 rounded-full bg-white/[0.06] text-rose-300 flex items-center justify-center cursor-pointer"
          >
            <LifeBuoy className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => selectTab('profile')}
            className={`text-xs font-mono-tabular whitespace-nowrap cursor-pointer ${
              user.is_vip ? 'text-amber-300' : 'text-violet-300'
            }`}
          >
            {user.is_vip ? `VIP · ${user.swap_number}` : user.swap_number}
          </button>
        </div>
      </header>

      {/* Main Content Canvas */}
      <main className="flex-1 min-w-0 min-h-0 relative overflow-hidden">
        {postedToast && (
          <div
            role="status"
            className="fixed top-4 left-1/2 -translate-x-1/2 z-50 px-5 py-2.5 rounded-full bg-violet-600 border border-violet-300/60 text-white text-sm font-bold shadow-xl flex items-center gap-2"
          >
            <span>{postedToast}</span>
          </div>
        )}
        {isOffline && (
          <div className="sticky top-0 z-40 px-4 py-2 bg-amber-950/95 border-b border-amber-400/50 text-xs text-amber-100 flex items-center justify-between gap-2">
            <span>No internet connection — waiting to reconnect automatically...</span>
          </div>
        )}
        {actionBanner && (
          <div className="sticky top-0 z-40 px-4 py-2 bg-rose-950/95 border-b border-rose-400/50 text-xs text-rose-100 flex items-center justify-between gap-2">
            <span>{actionBanner}</span>
            <button
              type="button"
              onClick={() => setActionBanner(null)}
              className="px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 text-white font-semibold cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}
        {gmpQuotaExceeded && (
          <div className="sticky top-0 z-40 px-4 py-2 bg-amber-950/95 border-b border-amber-400/50 text-xs text-amber-100 flex flex-wrap items-center justify-between gap-2">
            <span>
              Google Maps daily demo quota or key restriction reached. Upgrade or configure your Maps API key to continue using live maps.
            </span>
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="font-bold underline text-amber-200 whitespace-nowrap"
            >
              Fix Maps Key
            </a>
          </div>
        )}
        {viewedProfile ? (
          <PublicProfileView
            profile={viewedProfile}
            myItems={activeOfferItems}
            selectedOfferId={selectedOfferId}
            onBackToSwipe={() => setViewedProfile(null)}
            onOfferSwap={(targetItem) => handleSwipe(targetItem, 'like')}
            onOpenPost={() => setShowPostSheet(true)}
            onToggleFollow={handleToggleFollow}
            onSelectUser={handleSearchSwapNumber}
            onStartDirectChat={handleStartDirectChat}
          />
        ) : (
          <>
            {activeTab === 'swipe' && (
              <SwipeStage
                user={user}
                deck={deck}
                myItems={activeOfferItems}
                matches={matches}
                selectedOfferId={selectedOfferId}
                onSelectOfferId={setSelectedOfferId}
                categoryFilter={categoryFilter}
                onChangeCategory={(cat) => void handleChangeCategory(cat)}
                searchQuery={searchQuery}
                onSearchItems={handleSearchItems}
                onSwipe={handleSwipe}
                onOpenPost={() => setShowPostSheet(true)}
                onOpenVip={openProfileWithVipPopup}
                onOpenChat={handleOpenChatById}
                onRefreshDeck={() => void handleRefreshDeck()}
                onSearchSwapNumber={handleSearchSwapNumber}
                onOpenTraderProfile={handleSearchSwapNumber}
                onToggleFollow={(swapNum, isFollowing) =>
                  handleToggleFollow(swapNum, isFollowing, false)
                }
                loadingDeck={loadingDeck}
                swiping={swiping}
              />
            )}

            {activeTab === 'chats' && (
              <ChatWorkspace
                currentUser={user}
                myItems={myItems}
                matches={matches}
                liveUsers={liveUsers}
                selectedMatchId={selectedMatchId}
                latestWsMessage={latestWsMessage}
                onSelectMatchId={setSelectedMatchId}
                onStartDirectChat={handleStartDirectChat}
                onMatchUpdated={handleMatchUpdated}
                onUserLocationUpdated={setUser}
                onGoToSwipe={() => selectTab('swipe')}
                onOpenItemInSwipe={(id) => void handleOpenItemInSwipe(id)}
                onOpenSupport={(info) => setSupportModalState({ open: true, info })}
              />
            )}

            {(activeTab === 'likes' || activeTab === 'profile') && (
              <LikesAndVipView
                mode={activeTab}
                user={user}
                myItems={myItems}
                followers={myFollowers}
                following={myFollowing}
                likesData={likesData}
                openVipSignal={openVipSignal}
                onUserUpdated={(u) => {
                  setUser(u);
                }}
                onMatchedFromLike={(m) => {
                  setMatches((prev) => [m, ...prev.filter((x) => x.id !== m.id)]);
                  setCelebratingMatch(m);
                }}
                onRefreshLikes={() => void handleRefreshLikes()}
                onOpenVip={openProfileWithVipPopup}
                onOpenPost={() => setShowPostSheet(true)}
                onOpenSupport={() => setSupportModalState({ open: true })}
                onSelectUser={handleSearchSwapNumber}
                onItemUpdated={(item, updatedUser) => void handleProfileItemUpdated(item, updatedUser)}
                onItemDeleted={(itemId, updatedUser) => void handleProfileItemDeleted(itemId, updatedUser)}
                onSignOut={handleSignOut}
              />
            )}
          </>
        )}
      </main>

      {/* Mobile Bottom Navigation Bar (Pinned at Bottom — Nothing Moves It) */}
        <nav className={`${activeTab === 'chats' && selectedMatchId ? 'hidden' : 'lg:hidden'} fixed bottom-0 left-0 right-0 z-40 h-16 bg-[#0c0c10]/95 backdrop-blur-md border-t border-white/10 flex items-center justify-around px-1`}>
      
        <button
          type="button"
         onClick={() => selectTab('swipe')}
          className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 cursor-pointer ${
            activeTab === 'swipe' && !viewedProfile ? 'text-violet-400' : 'text-zinc-400'
          }`}
        >
          <Flame className="w-5 h-5" />
          <span className="text-[10px] font-medium">Swipe</span>
        </button>

        <button
          type="button"
          onClick={() => {
            selectTab('likes');
            void handleRefreshLikes();
          }}
          className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 cursor-pointer ${
            activeTab === 'likes' && !viewedProfile ? 'text-violet-400' : 'text-zinc-400'
          }`}
        >
          <Heart className="w-5 h-5" />
          <span className="text-[10px] font-medium">
            Likes{user.is_vip && likesData.count > 0 ? ` (${likesData.count})` : ''}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setShowPostSheet(true)}
          aria-label="Post item"
          className="flex items-center justify-center cursor-pointer"
        >
          <span className="w-12 h-12 rounded-2xl bg-violet-600 hover:bg-violet-500 text-white flex items-center justify-center shadow-lg shadow-violet-900/40">
            <Plus className="w-6 h-6" />
          </span>
        </button>

        <button
          type="button"
          onClick={() => selectTab('chats')}
          className={`relative min-h-[48px] flex flex-col items-center justify-center gap-0.5 cursor-pointer ${
            activeTab === 'chats' && !viewedProfile ? 'text-violet-400' : 'text-zinc-400'
          }`}
        >
          <MessageSquare className="w-5 h-5" />
          <span className="text-[10px] font-medium">
            Chats{matches.length > 0 ? ` (${matches.length})` : ''}
          </span>
          {(() => {
            const unread = matches.reduce((sum, m) => sum + m.unread_count, 0);
            return unread > 0 ? (
              <span className="absolute top-1 right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-violet-600 text-white text-[9px] font-bold font-mono-tabular flex items-center justify-center">
                {unread}
              </span>
            ) : null;
          })()}
        </button>

        <button
          type="button"
          onClick={() => selectTab('profile')}
          className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 cursor-pointer ${
            activeTab === 'profile' && !viewedProfile
              ? user.has_gold_profile
                ? 'text-amber-300'
                : 'text-violet-400'
              : 'text-zinc-400'
          }`}
        >
          <User className="w-5 h-5" />
          <span className="text-[10px] font-medium">Profile</span>
        </button>
      </nav>

      {/* Post Item Modal / Sheet */}
      {showPostSheet && (
        <PostItemSheet
          user={user}
          onClose={() => setShowPostSheet(false)}
          onPosted={(item, updatedUser) => void handleItemPosted(item, updatedUser)}
          onOpenVip={() => {
            setShowPostSheet(false);
            openProfileWithVipPopup();
          }}
        />
      )}

      {/* Full-Screen "IT'S A SWAP!" Celebration Modal */}
      {celebratingMatch && (
        <MatchCelebrationModal
          match={celebratingMatch}
          onOpenChat={handleOpenMatchFromModal}
        />
      )}

      {/* Direct Scam Support Modal (ytrut444@gmail.com, No Admin Portal) */}
      {supportModalState.open && (
        <SupportModal
          user={user}
          contextMatchInfo={supportModalState.info}
          onClose={() => setSupportModalState({ open: false })}
        />
      )}
    </div>
  );
}
