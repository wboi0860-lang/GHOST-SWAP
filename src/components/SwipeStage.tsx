import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { motion, useMotionValue, useTransform, type PanInfo } from 'motion/react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Crown,
  Heart,
  MapPin,
  MessageSquare,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  User,
  X,
} from 'lucide-react';
import { TESTING_UNLOCK_ALL } from '../shared/testingMode';
import {
  ITEM_CATEGORIES,
  type GhostUser,
  type ItemCategory,
  type MatchView,
  type SwapItem,
} from '../types';
import { ItemImage } from './ItemImage';
import { SwappedStamp } from './SwappedStamp';

interface SwipeStageProps {
  user: GhostUser;
  deck: SwapItem[];
  myItems: SwapItem[];
  matches: MatchView[];
  selectedOfferId: string | null;
  onSelectOfferId: (id: string) => void;
  categoryFilter: ItemCategory | 'All';
  onChangeCategory: (cat: ItemCategory | 'All') => void;
  searchQuery: string;
  onSearchItems: (query: string) => Promise<void>;
  onSwipe: (item: SwapItem, direction: 'like' | 'hate') => Promise<void>;
  onOpenPost: () => void;
  onOpenVip: () => void;
  onOpenChat: (matchId: string) => void;
  onRefreshDeck: () => void;
  onSearchSwapNumber: (swapNumber: string) => Promise<void>;
  onOpenTraderProfile: (swapNumber: string) => Promise<void>;
  onToggleFollow: (swapNumber: string, currentlyFollowing: boolean) => Promise<void>;
  loadingDeck: boolean;
  swiping: boolean;
}

const EXPLICIT_SWAP_CODE = /^#?SWAP-?[ABCDEFGHJKLMNPQRSTUVWXYZ2-9]{6}$/;

function isExplicitSwapCode(raw: string): string | null {
  const cleaned = raw.trim().toUpperCase().replace(/\s+/g, '');
  if (!EXPLICIT_SWAP_CODE.test(cleaned)) return null;
  const noHash = cleaned.replace(/^#/, '');
  const formatted = noHash.startsWith('SWAP-') ? noHash : `SWAP-${noHash.slice(4)}`;
  const code = formatted.slice(5);
  return /[A-Z]/.test(code) && /[2-9]/.test(code) ? formatted : null;
}

export function SwipeStage({
  user,
  deck,
  myItems,
  matches,
  selectedOfferId,
  onSelectOfferId,
  categoryFilter,
  onChangeCategory,
  searchQuery,
  onSearchItems,
  onSwipe,
  onOpenPost,
  onOpenVip,
  onOpenChat,
  onRefreshDeck,
  onSearchSwapNumber,
  onOpenTraderProfile,
  onToggleFollow,
  loadingDeck,
  swiping,
}: SwipeStageProps) {
  const currentItem = deck[0] ?? null;
  const nextItem = deck[1] ?? null;
  const [photoIndex, setPhotoIndex] = useState(0);
  const [offerWarning, setOfferWarning] = useState(false);
  const [searchInput, setSearchInput] = useState(searchQuery);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [mobileChatsOpen, setMobileChatsOpen] = useState(false);
  const [holdRevealOpen, setHoldRevealOpen] = useState(false);
  const [togglingFollow, setTogglingFollow] = useState(false);
  const [doubleTapHeart, setDoubleTapHeart] = useState(false);
  const [hintSwipes, setHintSwipes] = useState<number>(() => {
    try {
      const raw = window.localStorage.getItem('swap_swipe_hint_swipes');
      const parsed = raw ? Number.parseInt(raw, 10) : 0;
      return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
    } catch {
      return 0;
    }
  });

  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdStartPosRef = useRef<{ x: number; y: number } | null>(null);
  const holdTriggeredRef = useRef(false);
  const backdropPressedRef = useRef(false);
  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null);

  const sortedMatches = useMemo(
    () =>
      [...matches].sort((a, b) => {
        const aTime = a.last_message_at || a.created_at;
        const bTime = b.last_message_at || b.created_at;
        return bTime.localeCompare(aTime);
      }),
    [matches],
  );
  const totalUnread = sortedMatches.reduce((sum, m) => sum + m.unread_count, 0);

  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const rotate = useTransform(x, [-220, 0, 220], [-10, 0, 10]);
  const likeOpacity = useTransform(x, [35, 130], [0, 1]);
  const hateOpacity = useTransform(x, [-130, -35], [1, 0]);
  const nextPhotoHintOpacity = useTransform(y, [-110, -25], [1, 0]);

  function clearHoldTimer() {
    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  }

  useEffect(() => {
    setPhotoIndex(0);
    setHoldRevealOpen(false);
    setDoubleTapHeart(false);
    clearHoldTimer();
    holdStartPosRef.current = null;
    holdTriggeredRef.current = false;
    x.set(0);
    y.set(0);
  }, [currentItem?.id, x, y]);

  useEffect(() => {
    return () => clearHoldTimer();
  }, []);

  useEffect(() => {
    const urlsToPreload: string[] = [];
    if (currentItem?.photo_urls?.length) {
      for (const u of currentItem.photo_urls) {
        if (u) urlsToPreload.push(u);
      }
    } else if (currentItem?.image_url) {
      urlsToPreload.push(currentItem.image_url);
    }
    const nextUrl = nextItem?.photo_urls[0] || nextItem?.image_url;
    if (nextUrl) {
      urlsToPreload.push(nextUrl);
    }
    for (const url of urlsToPreload) {
      const img = new Image();
      img.referrerPolicy = 'no-referrer';
      img.src = url;
    }
  }, [currentItem?.id, nextItem?.id]);

  useEffect(() => {
    setSearchInput(searchQuery);
  }, [searchQuery]);

  const outOfSwipes = !TESTING_UNLOCK_ALL && user.swipes_remaining <= 0;

  async function triggerSwipe(direction: 'like' | 'hate') {
    if (!currentItem || swiping || outOfSwipes) return;
    if (direction === 'like' && currentItem.is_swapped) {
      x.set(0);
      y.set(0);
      return;
    }
    if (direction === 'like' && myItems.length === 0) {
      setOfferWarning(true);
      x.set(0);
      y.set(0);
      return;
    }
    setOfferWarning(false);
    setHintSwipes((prev) => {
      const next = prev + 1;
      try {
        window.localStorage.setItem('swap_swipe_hint_swipes', String(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
    await onSwipe(currentItem, direction);
  }

  async function runUnifiedSearch(raw: string) {
    const trimmed = raw.trim();
    setSearchError(null);
    if (!trimmed) {
      await onSearchItems('');
      return;
    }

    const explicitSwap = isExplicitSwapCode(trimmed);
    if (explicitSwap) {
      setSearching(true);
      try {
        await onSearchSwapNumber(explicitSwap);
        setSearchInput('');
      } catch (err) {
        setSearchError(err instanceof Error ? err.message : 'Trader not found.');
      } finally {
        setSearching(false);
      }
      return;
    }

    setSearching(true);
    try {
      await onSearchItems(trimmed);
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Item search failed.');
    } finally {
      setSearching(false);
    }
  }

  function handleSearchChange(raw: string) {
    setSearchInput(raw);
    setSearchError(null);
    const explicitSwap = isExplicitSwapCode(raw);
    if (explicitSwap) {
      void runUnifiedSearch(explicitSwap);
      return;
    }
    if (!raw.trim() && searchQuery) {
      void onSearchItems('');
    }
  }

  function handleSearchSubmit(e: FormEvent) {
    e.preventDefault();
    void runUnifiedSearch(searchInput);
  }

  function handleClearSearch() {
    setSearchInput('');
    setSearchError(null);
    void onSearchItems('');
  }

  function handleCardPointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    if (holdRevealOpen) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    holdStartPosRef.current = { x: e.clientX, y: e.clientY };
    holdTriggeredRef.current = false;
    clearHoldTimer();

    holdTimerRef.current = setTimeout(() => {
      holdTriggeredRef.current = true;
      lastTapRef.current = null;
      setHoldRevealOpen(true);
    }, 380);
  }

  function handleCardPointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    if (!holdStartPosRef.current) return;
    const dx = e.clientX - holdStartPosRef.current.x;
    const dy = e.clientY - holdStartPosRef.current.y;
    if (Math.hypot(dx, dy) > 10) {
      clearHoldTimer();
      holdStartPosRef.current = null;
    }
  }

  function handleCardPointerUp(e: ReactPointerEvent<HTMLDivElement>) {
    clearHoldTimer();
    const startPos = holdStartPosRef.current;
    holdStartPosRef.current = null;

    if (holdTriggeredRef.current) {
      holdTriggeredRef.current = false;
      return;
    }
    if (holdRevealOpen || !startPos) return;

    const moved = Math.hypot(e.clientX - startPos.x, e.clientY - startPos.y);
    if (moved > 12) return;

    const now = Date.now();
    const prev = lastTapRef.current;
    if (prev && now - prev.time < 320 && Math.hypot(e.clientX - prev.x, e.clientY - prev.y) < 40) {
      lastTapRef.current = null;
      setDoubleTapHeart(true);
      setTimeout(() => setDoubleTapHeart(false), 450);
      void triggerSwipe('like');
    } else {
      lastTapRef.current = { time: now, x: e.clientX, y: e.clientY };
    }
  }

  function handleCardPointerCancel() {
    clearHoldTimer();
    holdStartPosRef.current = null;
  }

  async function handleToggleHoldFollow() {
    if (!currentItem?.owner_swap_number || togglingFollow) return;
    setTogglingFollow(true);
    try {
      await onToggleFollow(
        currentItem.owner_swap_number,
        Boolean(currentItem.owner_is_following),
      );
    } finally {
      setTogglingFollow(false);
    }
  }

  function handleDragEnd(_event: MouseEvent | TouchEvent | PointerEvent, info: PanInfo) {
    clearHoldTimer();
    holdStartPosRef.current = null;
    const totalPhotos = currentItem?.photo_urls.length ?? 0;
    const absX = Math.abs(info.offset.x);
    const absY = Math.abs(info.offset.y);

    // Swipe UP / DOWN changes photos from SAME user — NEVER advances to next user
    if (absY > absX) {
      if (info.offset.y < -35 && totalPhotos > 1) {
        setPhotoIndex((i) => (i + 1) % totalPhotos);
      } else if (info.offset.y > 35 && totalPhotos > 1) {
        setPhotoIndex((i) => (i > 0 ? i - 1 : totalPhotos - 1));
      }
      x.set(0);
      y.set(0);
      return;
    }

    if (info.offset.x > 105) {
      y.set(0);
      void triggerSwipe('like');
    } else if (info.offset.x < -105) {
      y.set(0);
      void triggerSwipe('hate');
    } else {
      x.set(0);
      y.set(0);
    }
  }

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return;
      }
      const totalPhotos = currentItem?.photo_urls.length ?? 0;
      if (e.key === 'ArrowLeft') {
        void triggerSwipe('hate');
      } else if (e.key === 'ArrowRight') {
        void triggerSwipe('like');
      } else if (e.key === 'ArrowUp' && totalPhotos > 1) {
        e.preventDefault();
        setPhotoIndex((i) => (i + 1) % totalPhotos);
      } else if (e.key === 'ArrowDown' && totalPhotos > 1) {
        e.preventDefault();
        setPhotoIndex((i) => (i > 0 ? i - 1 : totalPhotos - 1));
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const activePhotos = currentItem?.photo_urls?.length
    ? currentItem.photo_urls
    : currentItem?.image_url
      ? [currentItem.image_url]
      : [];
  const safePhotoIdx = photoIndex < activePhotos.length ? photoIndex : 0;
  const currentPhotoUrl = activePhotos[safePhotoIdx] || currentItem?.image_url || '';

  return (
    <div className="flex flex-col lg:flex-row h-full w-full overflow-hidden">
      {/* Main Full-Screen Swipe Stage */}
      <div className="flex-1 flex flex-col min-h-0 px-2 sm:px-5 pt-2 pb-18 lg:pb-5">
        {/* Top Full-Width Tall Search (Items or SWAP Number) + Category Filter */}
        <div className="flex flex-col gap-2 pb-2.5 shrink-0">
          <form
            onSubmit={handleSearchSubmit}
            className="w-full flex items-center gap-2"
          >
            <div className="relative flex-1">
              <Search className="w-5 h-5 text-violet-300 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => handleSearchChange(e.target.value)}
                placeholder="Search items (phones, bags, hoodies...) or SWAP Number"
                aria-label="Search items or SWAP Number"
                maxLength={60}
                className="w-full h-13 pl-12 pr-10 rounded-2xl bg-[#14121E] border border-violet-500/40 text-sm sm:text-base text-white placeholder:text-zinc-300 focus:outline-none focus:border-violet-400 shadow-sm"
              />
              {(searchInput || searchQuery) && (
                <button
                  type="button"
                  onClick={handleClearSearch}
                  aria-label="Clear search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-zinc-200 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
            <button
              type="submit"
              disabled={searching || (!searchInput.trim() && !searchQuery)}
              className="h-13 px-5 sm:px-6 rounded-2xl bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-sm font-bold text-white flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Search className="w-5 h-5 shrink-0" />
              <span>{searching ? 'Finding...' : 'Search'}</span>
            </button>
          </form>

          {searchError && (
            <div className="text-xs text-rose-300 bg-rose-950/60 border border-rose-500/40 rounded-lg px-3 py-1.5">
              {searchError}
            </div>
          )}

          {searchQuery && (
            <div className="flex items-center justify-between gap-2 text-xs text-violet-200 bg-violet-950/40 border border-violet-500/30 rounded-xl px-3 py-1.5">
              <span className="truncate">
                Showing items for <strong className="text-white">&ldquo;{searchQuery}&rdquo;</strong> ({deck.length})
              </span>
              <button
                type="button"
                onClick={handleClearSearch}
                className="font-semibold text-violet-300 hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
              >
                Clear
              </button>
            </div>
          )}

          {/* Interactive Category Filter Buttons */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            {(['All', ...ITEM_CATEGORIES] as const).map((cat) => {
              const active = categoryFilter === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => onChangeCategory(cat)}
                  className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    active
                      ? 'bg-violet-600 text-white'
                      : 'bg-[#121119] text-zinc-400 hover:text-white border border-white/[0.06]'
                  }`}
                >
                  {cat}
                </button>
              );
            })}
          </div>

          {/* Mobile Home Chat List Bar (All Matches, Newest Message First + Unread Badge) */}
          <div className="lg:hidden">
            <button
              type="button"
              onClick={() => setMobileChatsOpen((v) => !v)}
              className="w-full min-h-[40px] px-3.5 rounded-xl bg-[#111018] border border-white/[0.08] flex items-center justify-between gap-2 text-xs text-white cursor-pointer"
            >
              <span className="flex items-center gap-2 font-semibold">
                <MessageSquare className="w-3.5 h-3.5 text-violet-400" />
                <span>
                  Chats ({sortedMatches.length} {sortedMatches.length === 1 ? 'match' : 'matches'})
                </span>
                {totalUnread > 0 && (
                  <span className="min-w-[18px] h-[18px] px-1.5 rounded-full bg-violet-600 text-white text-[10px] font-bold font-mono-tabular flex items-center justify-center">
                    {totalUnread}
                  </span>
                )}
              </span>
              {mobileChatsOpen ? (
                <ChevronUp className="w-4 h-4 text-zinc-400" />
              ) : (
                <ChevronDown className="w-4 h-4 text-zinc-400" />
              )}
            </button>

            {mobileChatsOpen && (
              <div className="mt-2 max-h-56 overflow-y-auto rounded-xl bg-[#111018] border border-white/[0.08] divide-y divide-white/[0.06]">
                {sortedMatches.length === 0 ? (
                  <div className="p-3 text-xs text-zinc-400 text-center">
                    No matches yet — like items to start a Swap Chat.
                  </div>
                ) : (
                  sortedMatches.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        setMobileChatsOpen(false);
                        onOpenChat(m.id);
                      }}
                      className="w-full text-left p-2.5 flex items-center gap-2.5 hover:bg-white/[0.04] cursor-pointer"
                    >
                      <div className="flex items-center shrink-0">
                        <ItemImage
                          src={m.my_item.photo_urls[0] || ''}
                          alt={m.my_item.title}
                          className="w-9 h-10 rounded-md object-cover border border-blue-500/40"
                        />
                        <ItemImage
                          src={m.partner_item.photo_urls[0] || ''}
                          alt={m.partner_item.title}
                          className="w-9 h-10 rounded-md object-cover border border-purple-500/40 -ml-2"
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="flex items-center gap-1 text-xs font-semibold text-violet-300 truncate">
                            {m.partner_is_vip && (
                              <Crown className="w-3 h-3 text-amber-400 fill-amber-400/30 shrink-0" />
                            )}
                            <span className="truncate">@{m.partner_username}</span>
                            <span className="font-mono-tabular text-[10px] text-zinc-400">
                              · {m.partner_swap_number}
                            </span>
                          </span>
                          {m.unread_count > 0 && (
                            <span className="min-w-[18px] h-[18px] px-1.5 rounded-full bg-violet-600 text-white text-[10px] font-bold font-mono-tabular flex items-center justify-center shrink-0">
                              {m.unread_count}
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-zinc-300 truncate mt-0.5">
                          {m.last_message || `${m.my_item.title} ↔ ${m.partner_item.title}`}
                        </div>
                      </div>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>
        </div>

        {/* Centerpiece Swipe Deck */}
        <div className="relative flex-1 min-h-[410px] flex items-center justify-center">
          {outOfSwipes ? (
            <div className="w-full max-w-md rounded-3xl bg-[#111018] border border-white/[0.08] p-7 text-center space-y-4">
              <Sparkles className="w-9 h-9 text-violet-400 mx-auto" />
              <h2 className="font-display text-2xl font-bold text-white">
                {user.swipes_limit} daily swipes used
              </h2>
              <p className="text-sm text-zinc-400 leading-relaxed">
                {user.is_vip
                  ? 'You have used all 50 VIP swipes for today. Your daily counter resets tomorrow.'
                  : 'Free accounts get 30 swipes per day. Upgrade to VIP ($5/week or $15/month) for 50 swipes/day, Gold Profile, VIP badge, and Likes You access.'}
              </p>
              {!user.is_vip && (
                <button
                  type="button"
                  onClick={onOpenVip}
                  className="w-full min-h-[48px] rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold text-sm transition-colors cursor-pointer"
                >
                  Open Profile &amp; VIP
                </button>
              )}
            </div>
          ) : loadingDeck ? (
            <div className="w-full max-w-[540px] h-full max-h-[820px] rounded-3xl bg-[#111018] border border-white/[0.06] flex items-center justify-center text-sm text-zinc-400">
              Loading global swap deck...
            </div>
          ) : !currentItem ? (
            <div className="w-full max-w-md rounded-3xl bg-[#111018] border border-white/[0.08] p-7 text-center space-y-4">
              <h2 className="font-display text-2xl font-bold text-white">
                {searchQuery
                  ? `No items found for "${searchQuery}"`
                  : categoryFilter === 'All'
                    ? 'No items yet. Be the first to post!'
                    : `No items yet in ${categoryFilter}. Be the first to post!`}
              </h2>
              <p className="text-sm text-zinc-400 leading-relaxed">
                {searchQuery
                  ? 'No real items match that search yet. Clear your search to browse all real items.'
                  : 'Only real items posted by SWAP users appear here. Post yours so others can swap with you.'}
              </p>
              <div className="flex flex-col sm:flex-row gap-3 pt-1">
                {searchQuery ? (
                  <button
                    type="button"
                    onClick={handleClearSearch}
                    className="flex-1 min-h-[46px] rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold text-sm transition-colors cursor-pointer"
                  >
                    Clear Search
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onOpenPost}
                    className="flex-1 min-h-[46px] rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold text-sm transition-colors cursor-pointer"
                  >
                    Post Item
                  </button>
                )}
                <button
                  type="button"
                  onClick={onRefreshDeck}
                  className="flex-1 min-h-[46px] rounded-xl bg-[#1A1826] hover:bg-[#232033] text-zinc-200 font-medium text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4" />
                  Refresh Deck
                </button>
              </div>
            </div>
          ) : (
            <div className="relative w-full max-w-[540px] h-full max-h-[820px] flex flex-col">
              {/* Next Card Preview Underlay */}
              {nextItem && (
                <div
                  key={nextItem.id}
                  className="absolute inset-0 bottom-16 rounded-3xl overflow-hidden bg-[#111018] border border-white/[0.06] scale-[0.96] translate-y-2 opacity-60 pointer-events-none"
                >
                  <ItemImage
                    src={nextItem.photo_urls[0] || nextItem.image_url || ''}
                    alt={nextItem.title}
                    className={`w-full h-full object-cover ${nextItem.is_swapped ? 'opacity-80' : ''}`}
                  />
                  {nextItem.is_swapped && <SwappedStamp size="lg" />}
                </div>
              )}

              {/* Active Draggable Card (Double-Tap = Like, Hold = Profile Circle + Follow, Swipe Up/Down = Photos, Swipe Left/Right = Hate/Like) */}
              <motion.div
                key={currentItem.id}
                style={{ x, y, rotate }}
                drag={!holdRevealOpen}
                dragConstraints={{ top: 0, bottom: 0, left: 0, right: 0 }}
                dragElastic={0.85}
                onDragStart={() => {
                  clearHoldTimer();
                  holdStartPosRef.current = null;
                }}
                onDragEnd={handleDragEnd}
                onPointerDown={handleCardPointerDown}
                onPointerMove={handleCardPointerMove}
                onPointerUp={handleCardPointerUp}
                onPointerCancel={handleCardPointerCancel}
                onContextMenu={(e) => e.preventDefault()}
                whileTap={{ cursor: 'grabbing' }}
                className="relative flex-1 rounded-3xl overflow-hidden bg-[#111018] border border-white/[0.1] shadow-2xl cursor-grab select-none touch-none"
              >
                <ItemImage
                  src={currentPhotoUrl}
                  alt={currentItem.title}
                  className={`w-full h-full object-cover pointer-events-none select-none ${
                    currentItem.is_swapped ? 'opacity-80' : ''
                  }`}
                />
                {currentItem.is_swapped && <SwappedStamp size="lg" />}

                {/* Double-Tap Heart Burst Animation */}
                {doubleTapHeart && (
                  <motion.div
                    initial={{ scale: 0.4, opacity: 0 }}
                    animate={{ scale: [0.5, 1.25, 1], opacity: [0, 1, 0] }}
                    transition={{ duration: 0.42 }}
                    className="absolute inset-0 z-[35] flex items-center justify-center pointer-events-none"
                  >
                    <div className="w-24 h-24 rounded-full bg-violet-600/35 backdrop-blur-sm flex items-center justify-center shadow-2xl">
                      <Heart className="w-14 h-14 text-white fill-violet-400 drop-shadow-lg" />
                    </div>
                  </motion.div>
                )}

                {/* Tap-and-Hold Blurred Overlay: Top User Account Circle + Plus Follow Sign */}
                {holdRevealOpen && (
                  <div
                    role="dialog"
                    aria-label="Trader quick profile and follow"
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      backdropPressedRef.current = true;
                    }}
                    onClick={() => {
                      if (!backdropPressedRef.current) return;
                      backdropPressedRef.current = false;
                      setHoldRevealOpen(false);
                    }}
                    className="absolute inset-0 z-40 backdrop-blur-md bg-black/55 flex flex-col items-center justify-between pt-6 pb-5 px-5"
                  >
                    <div
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => e.stopPropagation()}
                      className="flex items-start justify-center gap-4 pt-2"
                    >
                      {/* Circle Avatar -> Tapping opens user's account */}
                      <button
                        type="button"
                        onClick={() => {
                          if (!currentItem.owner_swap_number) return;
                          setHoldRevealOpen(false);
                          void onOpenTraderProfile(currentItem.owner_swap_number);
                        }}
                        aria-label={`Open @${currentItem.owner_username || 'Swapper'} account`}
                        className="group flex flex-col items-center gap-2 cursor-pointer"
                      >
                        <div
                          className={`relative w-18 h-18 rounded-full flex items-center justify-center shadow-2xl border-[3px] transition-transform group-hover:scale-105 ${
                            currentItem.owner_is_vip
                              ? 'bg-gradient-to-br from-amber-300 via-amber-400 to-amber-500 border-amber-100 text-[#1F1600]'
                              : 'bg-gradient-to-br from-[#2E1065] to-violet-600 border-violet-300 text-white'
                          }`}
                        >
                          {currentItem.owner_avatar_url ? (
                            <ItemImage
                              src={currentItem.owner_avatar_url}
                              alt={`@${currentItem.owner_username || 'Swapper'}`}
                              className="w-full h-full rounded-full object-cover"
                            />
                          ) : (
                            <User className="w-9 h-9" />
                          )}
                          {currentItem.owner_is_vip && (
                            <span className="absolute -top-1.5 -right-1.5 w-6 h-6 rounded-full bg-amber-400 border-2 border-[#111018] flex items-center justify-center">
                              <Crown className="w-3.5 h-3.5 text-[#1F1600] fill-[#1F1600]/20" />
                            </span>
                          )}
                        </div>
                        <span className="px-3 py-1 rounded-full bg-black/70 border border-white/20 text-xs font-bold text-white shadow">
                          @{currentItem.owner_username || 'Swapper'}
                        </span>
                      </button>

                      {/* + Sign Next to Circle -> Follow / Following Button */}
                      {currentItem.owner_swap_number && (
                        <button
                          type="button"
                          disabled={togglingFollow}
                          onClick={() => void handleToggleHoldFollow()}
                          aria-label={
                            currentItem.owner_is_following
                              ? `Unfollow @${currentItem.owner_username || 'Swapper'}`
                              : `Follow @${currentItem.owner_username || 'Swapper'}`
                          }
                          className="flex flex-col items-center gap-2 pt-2 cursor-pointer disabled:opacity-60"
                        >
                          <div
                            className={`w-13 h-13 rounded-full flex items-center justify-center shadow-xl border-2 transition-transform hover:scale-105 ${
                              currentItem.owner_is_following
                                ? 'bg-emerald-500 border-emerald-200 text-white'
                                : currentItem.owner_is_vip
                                  ? 'bg-amber-400 border-amber-100 text-[#1F1600]'
                                  : 'bg-violet-600 hover:bg-violet-500 border-violet-200 text-white'
                            }`}
                          >
                            {currentItem.owner_is_following ? (
                              <Check className="w-6 h-6 stroke-[3]" />
                            ) : (
                              <Plus className="w-7 h-7 stroke-[3]" />
                            )}
                          </div>
                          <span className="px-2.5 py-0.5 rounded-full bg-black/70 border border-white/15 text-[11px] font-bold text-white">
                            {togglingFollow
                              ? '...'
                              : currentItem.owner_is_following
                                ? 'Following'
                                : 'Follow'}
                          </span>
                        </button>
                      )}
                    </div>

                    <div className="px-4 py-1.5 rounded-full bg-black/60 border border-white/15 text-xs text-zinc-200 font-medium">
                      Tap circle for profile · Tap + to follow · Tap outside to close
                    </div>
                  </div>
                )}

                {/* VIP Crown at Top Left of VIP User's Item */}
                {currentItem.owner_is_vip && (
                  <div
                    title="VIP Member Item"
                    className="absolute top-4 left-4 z-30 w-10 h-10 rounded-xl bg-black/75 border border-amber-400/60 text-amber-300 flex items-center justify-center shadow-lg pointer-events-none"
                  >
                    <Crown className="w-5 h-5 fill-amber-400/30" />
                  </div>
                )}

                {/* Top Right Photo Counter & Up/Down Photo Hint */}
                {activePhotos.length > 1 && (
                  <button
                    type="button"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      setPhotoIndex((i) => (i + 1) % activePhotos.length);
                    }}
                    aria-label="Swipe up or down for more photos"
                    className="absolute top-4 right-4 z-30 px-3 py-1.5 rounded-full bg-black/70 border border-white/20 text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer"
                  >
                    <ChevronUp className="w-3.5 h-3.5 text-violet-300" />
                    <span>
                      Pic {safePhotoIdx + 1} / {activePhotos.length}
                    </span>
                  </button>
                )}

                {/* Swipe Up Next Photo Visual Cue */}
                {activePhotos.length > 1 && ( hintSwipes < 3 && 
                  <motion.div
                    style={{ opacity: nextPhotoHintOpacity }}
                    className="absolute bottom-36 left-1/2 -translate-x-1/2 z-20 px-4 py-1.5 rounded-full bg-black/75 border border-violet-400/50 text-xs font-bold text-violet-200 flex items-center gap-1.5 pointer-events-none"
                  >
                    <ChevronUp className="w-4 h-4" />
                    <span>NEXT PHOTO</span>
                  </motion.div>
                )}

                {/* HATE / LIKE Swipe Stamp Overlays */}
                <motion.div
                  style={{ opacity: hateOpacity }}
                  className="absolute top-12 right-6 z-20 border-4 border-rose-500 text-rose-400 font-display font-extrabold text-2xl tracking-wider px-4 py-1.5 rounded-xl rotate-12 pointer-events-none bg-black/50"
                >
                  PASS
                </motion.div>
                <motion.div
                  style={{ opacity: likeOpacity }}
                  className="absolute top-12 left-6 z-20 border-4 border-violet-400 text-violet-300 font-display font-extrabold text-2xl tracking-wider px-4 py-1.5 rounded-xl -rotate-12 pointer-events-none bg-black/50"
                >
                  LIKE
                </motion.div>

                {/* Measured Dark Contrast Scrim + Unboxed Metadata + Bottom Image Dots (• • •) */}
                <div className="absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black via-black/85 to-transparent pt-24 pb-5 px-5">
                  {hintSwipes < 3 && (
                    <div className="mb-2.5 inline-flex items-center px-3 py-1 rounded-full bg-black/70 border border-white/15 text-[11px] font-medium text-zinc-100 pointer-events-none">
                      ← → Like/Pass • ↑ ↓ Next Photo
                    </div>
                  )}
                  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 text-xs font-mono-tabular text-violet-300 mb-2">
                    {currentItem.owner_swap_number ? (
                      <button
                        type="button"
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          void onOpenTraderProfile(currentItem.owner_swap_number!);
                        }}
                        className="flex items-center gap-1.5 min-w-0 hover:text-white underline decoration-violet-400/50 underline-offset-2 cursor-pointer"
                      >
                        <span className="truncate font-semibold text-white">
                          {currentItem.owner_full_name || `@${currentItem.owner_username || 'Swapper'}`}
                        </span>
                        {currentItem.owner_is_vip && (
                          <span
                            aria-label="VIP Member"
                            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-gradient-to-r from-[#FDE68A] via-[#FBBF24] to-[#F59E0B] text-[#231602] text-[10px] font-extrabold no-underline shrink-0"
                          >
                            <Crown className="w-2.5 h-2.5 fill-[#231602]/20 shrink-0" />
                            VIP
                          </span>
                        )}
                        {currentItem.owner_is_following && (
                          <span className="text-emerald-300 font-semibold no-underline shrink-0">
                            · Following
                          </span>
                        )}
                      </button>
                    ) : (
                      <span className="flex items-center gap-1.5 min-w-0 text-white font-semibold">
                        <span className="truncate">
                          {currentItem.owner_full_name || `@${currentItem.owner_username || 'Swapper'}`}
                        </span>
                        {currentItem.owner_is_vip && (
                          <span
                            aria-label="VIP Member"
                            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-gradient-to-r from-[#FDE68A] via-[#FBBF24] to-[#F59E0B] text-[#231602] text-[10px] font-extrabold shrink-0"
                          >
                            <Crown className="w-2.5 h-2.5 fill-[#231602]/20 shrink-0" />
                            VIP
                          </span>
                        )}
                      </span>
                    )}
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={swiping || Boolean(currentItem.is_swapped)}
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          void triggerSwipe('like');
                        }}
                        title={
                          currentItem.is_swapped
                            ? 'Already swapped'
                            : `Like post (${currentItem.likes_count ?? 0} likes)`
                        }
                        aria-label={
                          currentItem.is_swapped
                            ? `${currentItem.title} already swapped`
                            : `Like ${currentItem.title} (${currentItem.likes_count ?? 0} likes)`
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-rose-500/20 hover:bg-rose-500/35 border border-rose-400/40 text-white text-[11px] font-semibold no-underline whitespace-nowrap cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        <Heart className="w-3.5 h-3.5 text-rose-400 fill-rose-400 shrink-0" />
                        <span>
                          {currentItem.is_swapped
                            ? 'Swapped'
                            : `Like · ${(currentItem.likes_count ?? 0).toLocaleString()}`}
                        </span>
                      </button>
                      <span className="whitespace-nowrap">{currentItem.category}</span>
                    </div>
                  </div>
                  <h2 className="font-display text-2xl sm:text-[28px] font-bold text-white leading-tight text-balance">
                    {currentItem.title}
                  </h2>
                  <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-sm leading-snug text-zinc-200 font-medium">
                    <span className="whitespace-nowrap">Size {currentItem.size}</span>
                    <span className="text-zinc-500" aria-hidden="true">•</span>
                    <span className="whitespace-nowrap">{currentItem.condition}</span>
                    <span className="text-zinc-500" aria-hidden="true">•</span>
                    <span className="inline-flex items-center gap-1 text-violet-200 min-w-0 break-words leading-snug">
                      <MapPin className="w-3.5 h-3.5 shrink-0" />
                      <span>{currentItem.owner_area || currentItem.country}</span>
                    </span>
                  </div>
                  <p className="mt-2 text-xs sm:text-sm leading-snug text-zinc-300 line-clamp-1">
                    {currentItem.description}
                  </p>

                  {/* Photo Pagination Dots at Bottom of Image (• • •) */}
                  <div
                    className="mt-3.5 flex items-center justify-center gap-2"
                    aria-label="Item photos indicator"
                  >
                    {activePhotos.map((url, idx) => (
                      <button
                        key={`${url}-dot-${idx}`}
                        type="button"
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          setPhotoIndex(idx);
                        }}
                        aria-label={`Photo ${idx + 1} of ${activePhotos.length}`}
                        className={`rounded-full transition-all cursor-pointer ${
                          idx === safePhotoIdx
                            ? 'w-2.5 h-2.5 bg-white shadow-sm'
                            : 'w-2 h-2 bg-white/40 hover:bg-white/70'
                        }`}
                      />
                    ))}
                  </div>
                </div>
              </motion.div>

              {/* Inline Prompt if User Has No Item to Offer Yet */}
              {offerWarning && (
                <div className="mt-2.5 rounded-xl bg-violet-950/80 border border-violet-500/40 px-4 py-2.5 flex items-center justify-between gap-3 text-xs text-violet-100">
                  <span>Post at least 1 item first so you have something to swap for this.</span>
                  <button
                    type="button"
                    onClick={onOpenPost}
                    className="px-3 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-white font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    + Post Item
                  </button>
                </div>
              )}

              {/* Tactile HATE (X) and LIKE (Heart) Action Buttons */}
              <div className="pt-2.5 flex items-center justify-center gap-6 shrink-0">
                <button
                  type="button"
                  disabled={swiping}
                  onClick={() => void triggerSwipe('hate')}
                  aria-label="Hate item — disappear forever"
                  className="w-16 h-16 rounded-full bg-[#15131E] border border-rose-500/35 hover:border-rose-400 hover:bg-rose-500/15 text-rose-400 flex items-center justify-center transition-transform active:scale-95 cursor-pointer"
                >
                  <X className="w-7 h-7 stroke-[2.5]" />
                </button>

                <button
                  type="button"
                  disabled={swiping || Boolean(currentItem.is_swapped)}
                  onClick={() => void triggerSwipe('like')}
                  aria-label={
                    currentItem.is_swapped
                      ? 'Already swapped'
                      : 'Like item — I want to swap my item for this'
                  }
                  className={`w-16 h-16 rounded-full text-white shadow-lg flex items-center justify-center transition-transform ${
                    currentItem.is_swapped
                      ? 'bg-zinc-800 border border-red-500/40 text-red-400 opacity-60 cursor-not-allowed'
                      : 'bg-violet-600 hover:bg-violet-500 shadow-violet-900/50 active:scale-95 cursor-pointer'
                  }`}
                >
                  <Heart className="w-7 h-7 fill-current" />
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Desktop Right Context Column (Home Chat List + Active Swap Offer) */}
      <aside className="hidden lg:flex lg:w-[350px] xl:w-[390px] shrink-0 border-l border-white/[0.07] bg-[#0B0A10] p-5 flex-col justify-between overflow-y-auto gap-6">
        <div className="space-y-6">
          {/* Chat List on Home Screen: All Matches, Newest Message First, Unread Badge */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <MessageSquare className="w-4 h-4 text-violet-400" />
                <h3 className="font-display text-base font-bold text-white">
                  Chats ({sortedMatches.length})
                </h3>
              </div>
              {totalUnread > 0 && (
                <span className="min-w-[22px] h-5 px-2 rounded-full bg-violet-600 text-white text-[11px] font-bold font-mono-tabular flex items-center justify-center">
                  {totalUnread} unread
                </span>
              )}
            </div>

            {sortedMatches.length === 0 ? (
              <div className="rounded-2xl bg-[#12111A] border border-white/[0.06] p-4 text-xs text-zinc-400 leading-relaxed">
                No matches yet. When both users like each other&apos;s items, your chat appears here.
              </div>
            ) : (
              <div className="space-y-2 max-h-[260px] overflow-y-auto pr-0.5">
                {sortedMatches.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => onOpenChat(m.id)}
                    className="w-full text-left p-2.5 rounded-2xl bg-[#12111A] hover:bg-[#191725] border border-white/[0.07] flex items-center gap-2.5 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center shrink-0">
                      <ItemImage
                        src={m.my_item.photo_urls[0] || ''}
                        alt={m.my_item.title}
                        className="w-10 h-11 rounded-lg object-cover border border-blue-500/40"
                      />
                      <ItemImage
                        src={m.partner_item.photo_urls[0] || ''}
                        alt={m.partner_item.title}
                        className="w-10 h-11 rounded-lg object-cover border border-purple-500/40 -ml-2"
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="flex items-center gap-1 min-w-0 text-xs font-semibold text-violet-300 truncate">
                          {m.partner_is_vip && (
                            <Crown className="w-3.5 h-3.5 text-amber-400 fill-amber-400/30 shrink-0" />
                          )}
                          <span className="truncate">@{m.partner_username}</span>
                        </span>
                        {m.unread_count > 0 && (
                          <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-violet-600 text-white text-[10px] font-bold font-mono-tabular flex items-center justify-center shrink-0">
                            {m.unread_count}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] font-mono-tabular text-zinc-400 truncate">
                        {m.partner_swap_number}
                      </div>
                      <div
                        className={`text-xs truncate mt-0.5 ${
                          m.unread_count > 0 ? 'text-white font-medium' : 'text-zinc-400'
                        }`}
                      >
                        {m.last_message || `${m.my_item.title} ↔ ${m.partner_item.title}`}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="pt-4 border-t border-white/[0.07]">
            <h3 className="font-display text-base font-bold text-white">
              Your swap offer
            </h3>
            <p className="mt-1 text-xs text-zinc-400 leading-relaxed">
              When you tap Heart, you offer your selected item in exchange for theirs.
            </p>
          </div>

          {myItems.length === 0 ? (
            <div className="rounded-2xl bg-[#12111A] border border-white/[0.08] p-5 space-y-3">
              <p className="text-sm font-medium text-zinc-200">
                No items posted yet
              </p>
              <p className="text-xs text-zinc-400 leading-relaxed">
                Upload 1 to 3 photos of an item you want to trade. It enters the global swipe deck instantly.
              </p>
              <button
                type="button"
                onClick={onOpenPost}
                className="w-full min-h-[44px] rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Post Your First Item
              </button>
            </div>
          ) : (
            <div className="space-y-2.5">
              {myItems.map((item) => {
                const selected = item.id === (selectedOfferId || myItems[0]?.id);
                const daysLeft = item.expires_at
                  ? Math.max(
                      0,
                      Math.ceil(
                        (new Date(item.expires_at).getTime() - Date.now()) /
                          (24 * 60 * 60 * 1000),
                      ),
                    )
                  : 20;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onSelectOfferId(item.id)}
                    className={`w-full text-left p-2.5 rounded-2xl border transition-colors flex items-center gap-3 cursor-pointer ${
                      selected
                        ? 'bg-violet-600/15 border-violet-500/60'
                        : 'bg-[#12111A] border-white/[0.06] hover:border-white/[0.14]'
                    }`}
                  >
                    <ItemImage
                      src={item.photo_urls[0] || ''}
                      alt={item.title}
                      className="w-14 h-16 rounded-xl object-cover shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-semibold text-white truncate">
                        {item.title}
                      </div>
                      <div className="text-xs text-zinc-400 truncate mt-0.5">
                        {item.category} · {item.size} · {item.condition}
                      </div>
                      <div className="text-[11px] text-violet-300 mt-1 font-medium">
                        {selected ? 'Active swap offer' : 'Tap to offer'} · {daysLeft}d left
                      </div>
                    </div>
                  </button>
                );
              })}

              <button
                type="button"
                onClick={onOpenPost}
                className="w-full min-h-[42px] rounded-xl border border-dashed border-white/[0.14] hover:border-violet-400/60 text-xs font-medium text-zinc-300 hover:text-white flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                {user.posts_count >= 3
                  ? '3 / 3 Active Posts (Swap or Delete to Post)'
                  : `Post Another Item (${user.posts_count} / 3)`}
              </button>
            </div>
          )}
        </div>

        <div className="pt-6 border-t border-white/[0.07] space-y-2 text-xs text-zinc-400">
          <div className="font-semibold text-zinc-200">How SWAP Works</div>
          <p className="leading-relaxed">
            Pay $5 each via Paystack ($10/swap, non-refundable) → Area Map unlocks → Meet in public &amp; swap.
          </p>
        </div>
      </aside>
    </div>
  );
}
