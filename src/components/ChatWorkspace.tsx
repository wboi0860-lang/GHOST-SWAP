import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  ArrowLeftRight,
  CheckCircle2,
  Crown,
  ExternalLink,
  Flag,
  Handshake,
  LifeBuoy,
  Link2,
  Loader2,
  Lock,
  MapPin,
  MessageSquare,
  PackageCheck,
  Radio,
  Send,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  claimSevenDayRefund,
  fetchMatchMessages,
  initPaystackSwapFee,
  markItemReceived,
  markMatchRead,
  proposeSwap,
  reportSwapDispute,
  sendChatMessage,
  updateLiveLocation,
  verifyPaystackSwapFee,
} from '../lib/api';
import { TESTING_UNLOCK_ALL } from '../shared/testingMode';
import type { ChatMessage, GhostUser, LiveUserSummary, MatchView, SwapItem } from '../types';
import { ChatLiveMapModal } from './ChatLiveMapModal';
import { ItemImage } from './ItemImage';
import { SUPPORT_EMAIL } from './SupportModal';

interface ChatWorkspaceProps {
  currentUser: GhostUser;
  myItems: SwapItem[];
  matches: MatchView[];
  liveUsers: LiveUserSummary[];
  selectedMatchId: string | null;
  latestWsMessage: ChatMessage | null;
  onSelectMatchId: (id: string | null) => void;
  onStartDirectChat: (swapNumber: string) => Promise<void>;
  onMatchUpdated: (updated: MatchView) => void;
  onUserLocationUpdated: (user: GhostUser) => void;
  onGoToSwipe: () => void;
  onOpenItemInSwipe: (itemId: string) => void;
  onOpenSupport: (contextMatchInfo?: string) => void;
}

function hasDisallowedLinkOrPhone(text: string): string | null {
  const urlPattern =
    /(https?:\/\/|www\.|[a-z0-9-]+\.(com|net|org|io|co|me|xyz|app|dev|gg|ly|tk)\b|t\.me\/|wa\.me\/|discord\.gg)/i;
  if (urlPattern.test(text)) {
    return 'Links and URLs are not allowed in Swap chat.';
  }
  const digits = text.replace(/[^0-9]/g, '');
  const phonePattern = /(\+?\d[\d\s\-().]{6,}\d)/;
  if (phonePattern.test(text) || digits.length >= 7) {
    return 'Phone numbers are blocked in Swap chat.';
  }
  return null;
}

function sortVipFirst(list: ChatMessage[]): ChatMessage[] {
  return [...list].sort((a, b) => {
    if (a.sender_is_vip !== b.sender_is_vip) {
      return a.sender_is_vip ? -1 : 1;
    }
    return a.created_at.localeCompare(b.created_at);
  });
}

export function ChatWorkspace({
  currentUser,
  myItems,
  matches,
  liveUsers,
  selectedMatchId,
  latestWsMessage,
  onSelectMatchId,
  onStartDirectChat,
  onMatchUpdated,
  onUserLocationUpdated,
  onGoToSwipe,
  onOpenItemInSwipe,
  onOpenSupport,
}: ChatWorkspaceProps) {
  const sortedMatches = useMemo(
    () =>
      [...matches].sort((a, b) => {
        const aTime = a.last_message_at || a.created_at;
        const bTime = b.last_message_at || b.created_at;
        return bTime.localeCompare(aTime);
      }),
    [matches],
  );

  const activeMatch = sortedMatches.find((m) => m.id === selectedMatchId) ?? null;

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [chatError, setChatError] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const [mapModalOpen, setMapModalOpen] = useState(false);
  const [mapLocationDenied, setMapLocationDenied] = useState(false);
  const [mapPreflightLat, setMapPreflightLat] = useState<number | null>(null);
  const [mapPreflightLng, setMapPreflightLng] = useState<number | null>(null);
  const [openingMap, setOpeningMap] = useState(false);
  const [quickSwapInput, setQuickSwapInput] = useState('');
  const [dialingSwap, setDialingSwap] = useState<string | null>(null);
  const [dialError, setDialError] = useState<string | null>(null);
  const [swapConfirmOpen, setSwapConfirmOpen] = useState(false);
  const [paystackSession, setPaystackSession] = useState<{
    reference: string;
    checkoutUrl: string;
    alreadyVerifiedInPayments?: boolean;
    paystackConfigured: boolean;
  } | null>(null);
  const [paystackRefInput, setPaystackRefInput] = useState('');
  const [tollPassNotice, setTollPassNotice] = useState<string | null>(null);
  const [disputeModalOpen, setDisputeModalOpen] = useState(false);
  const [disputeReason, setDisputeReason] = useState('');

  const [postPickerOpen, setPostPickerOpen] = useState(false);
  const [sendingItemId, setSendingItemId] = useState<string | null>(null);

  const bottomRef = useRef<HTMLDivElement | null>(null);

  // Load initial messages & mark match read when opening a match
  useEffect(() => {
    setPostPickerOpen(false);
    setPaystackSession(null);
    setPaystackRefInput('');
    setTollPassNotice(null);
    if (!activeMatch) {
      setMessages([]);
      return;
    }
    let cancelled = false;
    const matchId = activeMatch.id;

    async function load() {
      try {
        const msgs = await fetchMatchMessages(matchId);
        if (!cancelled) {
          setMessages(sortVipFirst(msgs));
        }
        const readMatch = await markMatchRead(matchId);
        if (!cancelled) {
          onMatchUpdated(readMatch);
        }
      } catch (err) {
        if (!cancelled) {
          setChatError(err instanceof Error ? err.message : 'Failed to load messages.');
        }
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [activeMatch?.id]);

  // Request location permission ONLY when user taps to enter the unlocked Map screen
  function handleOpenMap() {
    if (!activeMatch || openingMap) return;
    const isUnlocked = TESTING_UNLOCK_ALL || activeMatch.map_unlocked;
    if (!isUnlocked) {
      setMapLocationDenied(false);
      setMapModalOpen(true);
      return;
    }
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setMapLocationDenied(true);
      setMapPreflightLat(null);
      setMapPreflightLng(null);
      setMapModalOpen(true);
      return;
    }

    setOpeningMap(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const snappedLat = Number((Math.round(pos.coords.latitude / 0.015) * 0.015).toFixed(3));
        const snappedLng = Number((Math.round(pos.coords.longitude / 0.015) * 0.015).toFixed(3));
        setMapLocationDenied(false);
        setMapPreflightLat(snappedLat);
        setMapPreflightLng(snappedLng);
        void handleUpdateMyLocation(snappedLat, snappedLng).catch(() => {});
        setOpeningMap(false);
        setMapModalOpen(true);
      },
      () => {
        // User denied or location unavailable — still open Map without their location
        setMapLocationDenied(true);
        setMapPreflightLat(null);
        setMapPreflightLng(null);
        setOpeningMap(false);
        setMapModalOpen(true);
      },
      {
        enableHighAccuracy: false,
        timeout: 10000,
        maximumAge: 15000,
      },
    );
  }

  // Append incoming real-time WebSocket message idempotently (VIP messages sorted first)
  useEffect(() => {
    if (!latestWsMessage || !activeMatch) return;
    if (latestWsMessage.match_id !== activeMatch.id) return;

    setMessages((prev) => {
      if (prev.some((m) => m.id === latestWsMessage.id)) return prev;
      return sortVipFirst([...prev, latestWsMessage]);
    });

    if (latestWsMessage.sender_ghost_id !== currentUser.ghost_id) {
      void markMatchRead(activeMatch.id)
        .then((readMatch) => onMatchUpdated(readMatch))
        .catch(() => {});
    }
  }, [latestWsMessage?.id, activeMatch?.id]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  async function handleSendPostLink(item: SwapItem) {
    if (!activeMatch || sending || sendingItemId) return;
    setChatError(null);
    setSendingItemId(item.id);
    try {
      const sent = await sendChatMessage(activeMatch.id, '', item.id);
      setMessages((prev) => {
        if (prev.some((m) => m.id === sent.id)) return prev;
        return sortVipFirst([...prev, sent]);
      });
      setPostPickerOpen(false);
      onMatchUpdated({
        ...activeMatch,
        last_message: `Shared post: ${item.title}`,
        last_message_at: sent.created_at,
        unread_count: 0,
      });
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Could not send post link.');
    } finally {
      setSendingItemId(null);
    }
  }

  async function handleSend(e: FormEvent) {
    e.preventDefault();
    if (!activeMatch || sending) return;
    const trimmed = draft.trim();
    if (!trimmed) return;

    const clientCheck = hasDisallowedLinkOrPhone(trimmed);
    if (clientCheck) {
      setChatError(clientCheck);
      return;
    }

    setChatError(null);
    setSending(true);
    try {
      const sent = await sendChatMessage(activeMatch.id, trimmed);
      setMessages((prev) => {
        if (prev.some((m) => m.id === sent.id)) return prev;
        return sortVipFirst([...prev, sent]);
      });
      setDraft('');
      onMatchUpdated({
        ...activeMatch,
        last_message: sent.body,
        last_message_at: sent.created_at,
        unread_count: 0,
      });
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Could not send message.');
    } finally {
      setSending(false);
    }
  }

  async function handleStartPaystackToll() {
    if (!activeMatch || actionBusy) return;
    setChatError(null);
    setActionBusy('init_paystack');
    try {
      const session = await initPaystackSwapFee(activeMatch.id);
      setPaystackSession(session);
      setPaystackRefInput(session.alreadyVerifiedInPayments ? session.reference : '');
      if (!session.alreadyVerifiedInPayments) {
        window.open('https://paystack.shop/pay/gnohuhck2c', '_blank');
      }
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Could not start Paystack checkout.');
    } finally {
      setActionBusy(null);
    }
  }

  async function handleVerifyPaystackToll(e: FormEvent) {
    e.preventDefault();
    if (!activeMatch || actionBusy) return;
    setChatError(null);
    setActionBusy('pay');
    try {
      const res = await verifyPaystackSwapFee(
        activeMatch.id,
        paystackRefInput.trim() || undefined,
      );
      onMatchUpdated(res.match);
      setTollPassNotice(res.tollMessage);
      setPaystackSession(null);
      setPaystackRefInput('');
      setSwapConfirmOpen(false);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Paystack payment verification failed.');
    } finally {
      setActionBusy(null);
    }
  }

  async function handleReceive() {
    if (!activeMatch || actionBusy) return;
    setChatError(null);
    setActionBusy('receive');
    try {
      const updated = await markItemReceived(activeMatch.id);
      onMatchUpdated(updated);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Failed to confirm item swap.');
    } finally {
      setActionBusy(null);
    }
  }

  async function handleTimeoutClaim() {
    if (!activeMatch || actionBusy) return;
    setChatError(null);
    setActionBusy('timeout');
    try {
      const updated = await claimSevenDayRefund(activeMatch.id);
      onMatchUpdated(updated);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Could not update timeout status.');
    } finally {
      setActionBusy(null);
    }
  }

  async function handleSubmitDispute(e: FormEvent) {
    e.preventDefault();
    if (!activeMatch || actionBusy) return;
    setChatError(null);
    setActionBusy('dispute');
    try {
      const updated = await reportSwapDispute(
        activeMatch.id,
        disputeReason.trim() || 'Partner did not confirm face-to-face swap.',
      );
      onMatchUpdated(updated);
      setDisputeReason('');
      setDisputeModalOpen(false);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Could not record report.');
    } finally {
      setActionBusy(null);
    }
  }

  async function handleDirectConnect(swapNumber: string) {
    const trimmed = swapNumber.trim().toUpperCase();
    if (!trimmed || dialingSwap) return;
    setDialError(null);
    setDialingSwap(trimmed);
    try {
      await onStartDirectChat(trimmed);
      setQuickSwapInput('');
    } catch (err) {
      setDialError(err instanceof Error ? err.message : 'Could not connect to SWAP number.');
    } finally {
      setDialingSwap(null);
    }
  }

  async function handleMakeSwapTesting() {
    if (!activeMatch || actionBusy) return;
    setChatError(null);
    setActionBusy('propose');
    try {
      const updated = await proposeSwap(activeMatch.id);
      onMatchUpdated(updated);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Could not start swap.');
    } finally {
      setActionBusy(null);
    }
  }

  async function handleUpdateMyLocation(lat: number, lng: number) {
    const updatedUser = await updateLiveLocation(lat, lng);
    onUserLocationUpdated(updatedUser);
  }

  const bothPaid = Boolean(
    TESTING_UNLOCK_ALL ||
      activeMatch?.map_unlocked ||
      (activeMatch?.i_paid && activeMatch?.partner_paid),
  );

  function renderTollBanner(match: MatchView): string {
    if (match.escrow_status === 'completed_released') {
      return 'Swap Completed — Both users confirmed face-to-face item exchange';
    }
    if (match.escrow_status === 'disputed') {
      return `Swap Flagged — Email ${SUPPORT_EMAIL} with your Name, SWAP Number & Email`;
    }
    if (TESTING_UNLOCK_ALL) {
      return 'All Chats, Make Swap & Full-Screen Area Map Unlocked';
    }
    if (match.map_unlocked) {
      return 'Toll Paid ($5 each / $10 total) — Area Map UNLOCKED';
    }
    if (match.i_paid && !match.partner_paid) {
      return 'Your $5 fee is paid — Waiting for partner to pay $5 via Paystack to unlock Map';
    }
    return 'Map is LOCKED. Both users must pay the $5 SWAP fee via Paystack ($10 total, non-refundable).';
  }

  return (
    <div className="flex h-full w-full overflow-hidden">
      {/* Match List Column (ONLY mutual matches, newest message first, with unread badge) */}
      <section
        className={`${
          activeMatch ? 'hidden lg:flex' : 'flex'
        } w-full lg:w-[360px] xl:w-[390px] shrink-0 flex-col border-r border-white/[0.07] bg-[#0B0A10] pb-16 lg:pb-0`}
      >
        <div className="px-5 py-4 border-b border-white/[0.07] shrink-0 space-y-3">
          <div>
            <h1 className="font-display text-xl font-bold text-white">Swap Chats</h1>
            <p className="text-xs text-zinc-400 mt-0.5">
              Connect with live SWAP numbers to chat directly.
            </p>
          </div>

          {/* Direct Chat by SWAP Number + Live SWAP Numbers */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleDirectConnect(quickSwapInput);
            }}
            className="flex items-center gap-1.5"
          >
            <input
              type="text"
              value={quickSwapInput}
              onChange={(e) => setQuickSwapInput(e.target.value.toUpperCase())}
              placeholder="Connect SWAP-XXXXXX..."
              className="flex-1 min-w-0 h-9 px-3 rounded-xl bg-[#07070A] border border-white/[0.12] text-xs font-mono-tabular text-white placeholder:text-zinc-500 focus:outline-none focus:border-violet-500"
            />
            <button
              type="submit"
              disabled={!quickSwapInput.trim() || dialingSwap !== null}
              className="h-9 px-3 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-45 text-white text-[11px] font-bold flex items-center gap-1 shrink-0 cursor-pointer"
            >
              <MessageSquare className="w-3.5 h-3.5" />
              <span>Chat</span>
            </button>
          </form>

          {dialError && (
            <div className="text-[11px] text-rose-300 bg-rose-950/60 border border-rose-500/35 rounded-lg px-2.5 py-1.5">
              {dialError}
            </div>
          )}

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-bold text-emerald-300 flex items-center gap-1.5">
                <Radio className="w-3.5 h-3.5 animate-pulse" />
                <span>Live SWAP Numbers ({liveUsers.length})</span>
              </span>
              <span className="text-[10px] text-zinc-500 font-mono-tabular">
                {currentUser.swap_number}
              </span>
            </div>

            {liveUsers.length === 0 ? (
              <p className="text-[11px] text-zinc-500">
                No live users right now. Share your SWAP number with friends.
              </p>
            ) : (
              <div className="flex items-center gap-2 overflow-x-auto pb-1">
                {liveUsers.slice(0, 12).map((u) => (
                  <div
                    key={u.ghost_id}
                    className="shrink-0 rounded-xl bg-[#13111C] border border-emerald-500/30 px-2.5 py-2 space-y-1.5 min-w-[165px]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-white truncate max-w-[100px]">
                        {u.full_name || `@${u.username}`}
                      </span>
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/20 border border-emerald-400/40 text-[9px] font-extrabold text-emerald-300 shrink-0">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                        LIVE
                      </span>
                    </div>
                    <div className="text-[10px] font-mono-tabular text-violet-300 truncate">
                      {u.swap_number} · {u.area}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={dialingSwap === u.swap_number}
                        onClick={() => void handleDirectConnect(u.swap_number)}
                        className="flex-1 h-7 rounded-lg bg-violet-600/80 hover:bg-violet-500 text-white text-[10px] font-bold flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <MessageSquare className="w-3 h-3" />
                        <span>Chat</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-white/[0.06]">
          {sortedMatches.length === 0 ? (
            <div className="p-8 text-center space-y-4">
              <p className="text-sm font-medium text-zinc-300">No matches yet</p>
              <p className="text-xs text-zinc-500 leading-relaxed">
                Swipe right on items you want, or tap any Live SWAP Number above to start chatting.
              </p>
              <button
                type="button"
                onClick={onGoToSwipe}
                className="min-h-[42px] px-5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold cursor-pointer"
              >
                Back to Swipe Deck
              </button>
            </div>
          ) : (
            sortedMatches.map((m) => {
              const isSelected = m.id === activeMatch?.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onSelectMatchId(m.id)}
                  className={`w-full text-left p-4 flex items-center gap-3.5 transition-colors cursor-pointer ${
                    isSelected ? 'bg-violet-600/15' : 'hover:bg-white/[0.03]'
                  }`}
                >
                  <div className="flex items-center shrink-0">
                    <ItemImage
                      src={m.my_item.photo_urls[0] || ''}
                      alt={m.my_item.title}
                      className="w-12 h-14 rounded-lg object-cover border border-blue-500/40"
                    />
                    <ItemImage
                      src={m.partner_item.photo_urls[0] || ''}
                      alt={m.partner_item.title}
                      className="w-12 h-14 rounded-lg object-cover border border-purple-500/40 -ml-2.5"
                    />
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1 min-w-0 text-xs font-semibold text-violet-300 truncate">
                        {m.partner_is_vip && (
                          <Crown className="w-3.5 h-3.5 text-amber-400 fill-amber-400/30 shrink-0" />
                        )}
                        <span className="truncate">
                          {m.partner_full_name || `@${m.partner_username}`}
                        </span>
                        {m.partner_is_live && (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-500/20 border border-emerald-400/40 text-[9px] font-extrabold text-emerald-300 shrink-0">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                            LIVE
                          </span>
                        )}
                        {m.partner_area && (
                          <span className="text-[11px] text-zinc-400 truncate">
                            · {m.partner_area}
                          </span>
                        )}
                      </span>

                      {m.unread_count > 0 ? (
                        <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-violet-600 text-white text-[11px] font-bold font-mono-tabular flex items-center justify-center shrink-0">
                          {m.unread_count}
                        </span>
                      ) : (
                        <span className="text-[11px] text-zinc-500 font-mono-tabular shrink-0">
                          {m.escrow_status === 'completed_released'
                            ? 'Swapped'
                            : TESTING_UNLOCK_ALL || m.map_unlocked
                              ? 'Map Open'
                              : 'Locked'}
                        </span>
                      )}
                    </div>
                    <div className="text-sm font-semibold text-white truncate mt-0.5">
                      {m.my_item.title} ↔ {m.partner_item.title}
                    </div>
                    <p
                      className={`text-xs truncate mt-0.5 ${
                        m.unread_count > 0 ? 'text-white font-medium' : 'text-zinc-400'
                      }`}
                    >
                      {m.last_message || 'Tap to chat & open Map'}
                    </p>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </section>

      {/* Active Match Chat View */}
      <section
        className={`${
          activeMatch ? 'flex' : 'hidden lg:flex'
        } flex-1 flex-col min-w-0 bg-[#07070A] pb-16 lg:pb-0`}
      >
        {!activeMatch ? (
          <div className="flex-1 flex items-center justify-center p-8 text-center">
            <div className="max-w-sm space-y-2">
              <ArrowLeftRight className="w-8 h-8 text-violet-400 mx-auto" />
              <h2 className="font-display text-lg font-bold text-white">
                Select a swap match
              </h2>
              <p className="text-xs text-zinc-400">
                Choose a matched trade on the left to chat, view live map distance, and make your swap.
              </p>
            </div>
          </div>
        ) : (
          <>
            {/* Top Bar: Partner Info + Top Map Icon Button + Swap Items Header */}
            <div className="px-4 sm:px-6 py-3.5 border-b border-white/[0.08] bg-[#0B0A10] space-y-3 shrink-0">
              <div className="flex items-center justify-between gap-2.5">
                <div className="flex items-center gap-2 min-w-0">
                  <button
                    type="button"
                    onClick={() => onSelectMatchId(null)}
                    aria-label="Back to matches"
                    className="lg:hidden w-9 h-9 rounded-xl bg-white/[0.05] text-zinc-200 flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>

                  <div className="flex items-center gap-2 min-w-0">
                    {activeMatch.partner_is_vip && (
                      <Crown className="w-4 h-4 text-amber-400 fill-amber-400/30 shrink-0" />
                    )}
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-sm font-bold text-white truncate">
                          {activeMatch.partner_full_name || `@${activeMatch.partner_username}`}
                        </span>
                        {activeMatch.partner_is_live && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/20 border border-emerald-400/40 text-[10px] font-extrabold text-emerald-300 shrink-0">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                            LIVE
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-violet-300 font-mono-tabular truncate">
                        {activeMatch.partner_area || 'Area Only'} · {activeMatch.partner_swap_number}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Top Area Map Button */}
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={openingMap}
                    onClick={handleOpenMap}
                    aria-label="Open area map"
                    className={`min-h-[38px] px-3.5 rounded-xl text-xs font-bold flex items-center gap-1.5 shrink-0 shadow-md cursor-pointer disabled:opacity-60 ${
                      TESTING_UNLOCK_ALL || activeMatch.map_unlocked
                        ? 'bg-emerald-500 hover:bg-emerald-400 text-[#042414]'
                        : 'bg-violet-600 hover:bg-violet-500 text-white shadow-violet-950/40'
                    }`}
                  >
                    {TESTING_UNLOCK_ALL || activeMatch.map_unlocked ? (
                      <MapPin className="w-4 h-4 shrink-0" />
                    ) : (
                      <Lock className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span>
                      {openingMap
                        ? 'Opening Map...'
                        : TESTING_UNLOCK_ALL || activeMatch.map_unlocked
                          ? 'Area Map'
                          : 'Map Locked'}
                    </span>
                  </button>
                </div>
              </div>

              {/* Swap Pair Header: Your Offered Item <-> Item You Want */}
              <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_1fr] items-center gap-2 rounded-2xl bg-[#111018] border border-white/[0.07] p-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <ItemImage
                    src={activeMatch.my_item.photo_urls[0] || ''}
                    alt={activeMatch.my_item.title}
                    className="w-11 h-12 rounded-lg object-cover border border-blue-500/40 shrink-0"
                  />
                  <div className="min-w-0">
                    <div className="text-[10px] font-medium text-blue-300">
                      You offer
                    </div>
                    <div className="text-xs sm:text-sm font-semibold text-white truncate">
                      {activeMatch.my_item.title}
                    </div>
                  </div>
                </div>

                <div className="hidden sm:flex w-8 h-8 rounded-full bg-violet-600/20 border border-violet-500/40 items-center justify-center text-violet-300 shrink-0">
                  <ArrowLeftRight className="w-4 h-4" />
                </div>

                <div className="flex items-center gap-2.5 min-w-0 sm:justify-end">
                  <ItemImage
                    src={activeMatch.partner_item.photo_urls[0] || ''}
                    alt={activeMatch.partner_item.title}
                    className="w-11 h-12 rounded-lg object-cover border border-purple-500/40 shrink-0 sm:order-2"
                  />
                  <div className="min-w-0 sm:text-right sm:order-1">
                    <div className="text-[10px] font-medium text-purple-300">
                      You want
                    </div>
                    <div className="text-xs sm:text-sm font-semibold text-white truncate">
                      {activeMatch.partner_item.title}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Scrollable Paystack Toll Gate + Area Map + Meet & Swap + VIP-First Messages */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4">

              {/* Paystack Pass Confirmation Notice */}
              {!TESTING_UNLOCK_ALL && (tollPassNotice || activeMatch.my_toll_message) && (
                <div className="rounded-2xl bg-emerald-950/60 border border-emerald-500/40 px-4 py-3 text-xs text-emerald-100 flex items-start gap-2.5">
                  <ShieldCheck className="w-4 h-4 text-emerald-300 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-bold text-emerald-200">Paystack Toll Pass</div>
                    <div className="mt-0.5">
                      {tollPassNotice || activeMatch.my_toll_message}
                    </div>
                  </div>
                </div>
              )}

              {/* Toll Gate / Map Unlock / Meet & Swap Panel */}
              <div className="rounded-2xl bg-[#111018] border border-white/[0.08] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div
                    className={`text-xs sm:text-sm font-semibold ${
                      activeMatch.escrow_status === 'completed_released' ||
                      TESTING_UNLOCK_ALL ||
                      activeMatch.map_unlocked
                        ? 'text-emerald-300'
                        : activeMatch.escrow_status === 'disputed'
                          ? 'text-rose-300'
                          : 'text-violet-200'
                    }`}
                  >
                    {renderTollBanner(activeMatch)}
                  </div>

                  {activeMatch.escrow_status === 'completed_released' && (
                    <span className="text-xs font-semibold text-emerald-300 flex items-center gap-1">
                      <CheckCircle2 className="w-4 h-4" />
                      Swap Completed
                    </span>
                  )}
                </div>

                {activeMatch.dispute_reason && (
                  <div className="text-xs text-rose-200 bg-rose-950/50 border border-rose-500/40 rounded-xl px-3 py-2">
                    Report note: {activeMatch.dispute_reason}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2.5">
                  {TESTING_UNLOCK_ALL ? (
                    activeMatch.escrow_status !== 'completed_released' &&
                    (!activeMatch.swap_confirmed ? (
                      <button
                        type="button"
                        disabled={actionBusy !== null}
                        onClick={() => void handleMakeSwapTesting()}
                        className="min-h-[44px] px-5 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-2 whitespace-nowrap shrink-0 shadow-md shadow-violet-950/40 cursor-pointer"
                      >
                        <Handshake className="w-4 h-4" />
                        <span>{actionBusy === 'propose' ? 'Starting Swap...' : 'Make Swap'}</span>
                      </button>
                    ) : (
                      <span className="min-h-[44px] px-4 rounded-xl bg-emerald-600/20 border border-emerald-500/40 text-emerald-300 text-xs font-semibold flex items-center gap-2">
                        <CheckCircle2 className="w-4 h-4" />
                        Swap Active ✓
                      </span>
                    ))
                  ) : (
                    <>
                      {!activeMatch.i_paid && activeMatch.escrow_status !== 'completed_released' && (
                        <button
                          type="button"
                          disabled={actionBusy !== null}
                          onClick={() => setSwapConfirmOpen(true)}
                          className="min-h-[44px] px-5 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-2 whitespace-nowrap shrink-0 shadow-md shadow-violet-950/40 cursor-pointer"
                        >
                          <Handshake className="w-4 h-4" />
                          <span>SWAP · Pay $5 Fee</span>
                        </button>
                      )}

                      {activeMatch.i_paid && !activeMatch.map_unlocked && (
                        <span className="min-h-[44px] px-4 rounded-xl bg-violet-600/20 border border-violet-500/40 text-violet-200 text-xs font-semibold flex items-center gap-2">
                          <ShieldCheck className="w-4 h-4" />
                          $5 Toll Paid (Waiting Partner)
                        </span>
                      )}
                    </>
                  )}

                  {bothPaid && activeMatch.escrow_status !== 'completed_released' && (
                    <button
                      type="button"
                      disabled={openingMap}
                      onClick={handleOpenMap}
                      className="min-h-[44px] px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-[#042414] text-xs font-extrabold flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <MapPin className="w-4 h-4" />
                      <span>{openingMap ? 'Opening Map...' : 'Open Area Map'}</span>
                    </button>
                  )}

                  {bothPaid && activeMatch.escrow_status !== 'disputed' && (
                    <button
                      type="button"
                      disabled={Boolean(activeMatch.i_received_at) || actionBusy !== null}
                      onClick={() => void handleReceive()}
                      className={`min-h-[44px] px-4 rounded-xl text-xs font-semibold flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                        activeMatch.i_received_at
                          ? 'bg-emerald-600/20 text-emerald-300 border border-emerald-500/40 cursor-default'
                          : 'bg-violet-600 hover:bg-violet-500 disabled:opacity-45 text-white'
                      }`}
                    >
                      <PackageCheck className="w-4 h-4" />
                      {activeMatch.i_received_at ? 'Met & Swapped ✓' : 'I Met & Swapped'}
                    </button>
                  )}

                  {activeMatch.can_report_dispute && (
                    <button
                      type="button"
                      disabled={actionBusy !== null}
                      onClick={() => setDisputeModalOpen(true)}
                      className="min-h-[44px] px-4 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Flag className="w-4 h-4" />
                      <span>Report Scam</span>
                    </button>
                  )}

                  {activeMatch.can_claim_timeout && (
                    <button
                      type="button"
                      disabled={actionBusy !== null}
                      onClick={() => void handleTimeoutClaim()}
                      className="min-h-[44px] px-4 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Close Unconfirmed Swap
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() =>
                      onOpenSupport(
                        `${activeMatch.partner_full_name || '@' + activeMatch.partner_username} (${activeMatch.partner_swap_number})`,
                      )
                    }
                    className="min-h-[44px] px-3.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-zinc-200 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <LifeBuoy className="w-4 h-4 text-rose-300" />
                    <span>Scammed? Email {SUPPORT_EMAIL}</span>
                  </button>
                </div>

                {bothPaid && activeMatch.escrow_status === 'held' && (
                  <div className="text-[11px] text-zinc-400">
                    Meet in a public place inside <strong className="text-zinc-200">{activeMatch.partner_area || 'your area'}</strong> to swap items face-to-face. Both users tap &ldquo;I Met &amp; Swapped&rdquo; once finished.
                  </div>
                )}
              </div>

              {/* Messages Feed (VIP users' messages first with gold crown next to their name) */}
              <div className="space-y-3 pt-2">
                {messages.map((msg) => {
                  const mine = msg.sender_ghost_id === currentUser.ghost_id;
                  return (
                    <div
                      key={msg.id}
                      className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}
                    >
                      <div className="flex items-center gap-1.5 text-[11px] mb-1 px-1">
                        {msg.sender_is_vip && (
                          <Crown
                            aria-label="VIP member"
                            className="w-3.5 h-3.5 text-amber-400 fill-amber-400/35 shrink-0"
                          />
                        )}
                        <span
                          className={`font-semibold ${
                            msg.sender_is_vip ? 'text-amber-300' : 'text-zinc-300'
                          }`}
                        >
                          @{msg.sender_username}
                        </span>
                        <span className="font-mono-tabular text-zinc-500">
                          {msg.sender_swap_number}
                        </span>
                        {mine && <span className="text-violet-400">(You)</span>}
                      </div>
                      <div
                        className={`max-w-[82%] sm:max-w-[70%] rounded-2xl overflow-hidden text-sm leading-relaxed ${
                          mine
                            ? 'bg-violet-600 text-white rounded-br-sm'
                            : msg.sender_is_vip
                              ? 'bg-[#17130A] text-amber-50 border border-amber-400/40 rounded-bl-sm'
                              : 'bg-[#14131D] text-zinc-100 border border-white/[0.08] rounded-bl-sm'
                        }`}
                      >
                        {msg.shared_item ? (
                          <button
                            type="button"
                            onClick={() => onOpenItemInSwipe(msg.shared_item!.id)}
                            className="w-60 sm:w-64 text-left block bg-[#12101B] hover:bg-[#191627] transition-colors cursor-pointer"
                          >
                            <div className="relative w-full h-36 bg-black/50 overflow-hidden">
                              <ItemImage
                                src={msg.shared_item.photo_url}
                                alt={msg.shared_item.title}
                                className="w-full h-full object-cover"
                              />
                            </div>
                            <div className="p-3 space-y-2">
                              <div>
                                <div className="text-sm font-bold text-white line-clamp-1">
                                  {msg.shared_item.title}
                                </div>
                                <div className="mt-0.5 text-[11px] text-zinc-400">
                                  {msg.shared_item.category} · {msg.shared_item.condition}
                                </div>
                              </div>
                              <div className="w-full min-h-[34px] rounded-xl bg-violet-600 text-white text-xs font-bold flex items-center justify-center gap-1.5">
                                <span>View Item</span>
                                <ExternalLink className="w-3.5 h-3.5" />
                              </div>
                            </div>
                          </button>
                        ) : msg.shared_item_id ? (
                          <div className="px-4 py-3 text-xs text-zinc-400 italic">
                            Shared post is no longer available.
                          </div>
                        ) : null}
                        {msg.body &&
                          !(
                            (msg.shared_item || msg.shared_item_id) &&
                            (msg.body === 'Shared a post' || msg.body.startsWith('Shared post:'))
                          ) && <div className="px-4 py-2.5">{msg.body}</div>}
                      </div>
                    </div>
                  );
                })}
                <div ref={bottomRef} />
              </div>
            </div>

            {/* Chat Composer: Text + Send Post Link Only (no photos, videos, or files) */}
            <div className="p-3 sm:p-4 border-t border-white/[0.08] bg-[#0B0A10] shrink-0 space-y-2">
              {chatError && (
                <div className="text-xs text-rose-300 bg-rose-950/60 border border-rose-500/35 rounded-lg px-3 py-2">
                  {chatError}
                </div>
              )}

              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-zinc-400">
                  Text &amp; post links only (no photos, videos, links, or phone numbers)
                </span>
              </div>

              <form onSubmit={(e) => void handleSend(e)} className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPostPickerOpen(true)}
                  disabled={sending || Boolean(sendingItemId)}
                  aria-label="Send Post Link"
                  className="h-11 px-3 rounded-xl bg-[#14131D] hover:bg-[#1E1B2B] border border-violet-500/35 text-violet-200 text-xs font-semibold flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer disabled:opacity-50"
                >
                  <Link2 className="w-4 h-4 shrink-0" />
                  <span className="hidden sm:inline">Send Post Link</span>
                </button>

                <input
                  type="text"
                  maxLength={500}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  placeholder="Type a message..."
                  className="flex-1 min-w-0 h-11 px-4 rounded-xl bg-[#07070A] border border-white/[0.1] text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-violet-500"
                />
                <button
                  type="submit"
                  disabled={sending || !draft.trim()}
                  aria-label="Send message"
                  className="w-11 h-11 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                >
                  <Send className="w-4 h-4" />
                </button>
              </form>
            </div>
          </>
        )}
      </section>

      {/* FULL SCREEN AREA-ONLY MAP MODAL */}
      {mapModalOpen && activeMatch && (
        <ChatLiveMapModal
          match={activeMatch}
          myArea={currentUser.area}
          initialMyLat={mapPreflightLat ?? currentUser.latitude}
          initialMyLng={mapPreflightLng ?? currentUser.longitude}
          initialLocationDenied={mapLocationDenied}
          onUpdateMyLocation={handleUpdateMyLocation}
          onOpenSupport={() =>
            onOpenSupport(
              `${activeMatch.partner_full_name || '@' + activeMatch.partner_username} (${activeMatch.partner_swap_number})`,
            )
          }
          onClose={() => {
            setMapModalOpen(false);
          }}
        />
      )}

      {/* PAYSTACK $5 TOLL GATE MODAL (NON-REFUNDABLE ADMIN FEE) */}
      {!TESTING_UNLOCK_ALL && swapConfirmOpen && activeMatch && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Paystack $5 SWAP Toll Gate"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md rounded-3xl bg-[#111018] border border-violet-500/35 p-6 space-y-5 shadow-2xl">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-violet-600/20 border border-violet-500/40 text-violet-300 flex items-center justify-center">
                  <Handshake className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-display text-lg font-bold text-white">
                    Paystack Toll Gate · $5 SWAP Fee
                  </h3>
                  <p className="text-xs text-zinc-400">
                    {activeMatch.partner_full_name || `@${activeMatch.partner_username}`} · {activeMatch.partner_area || activeMatch.partner_swap_number}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSwapConfirmOpen(false)}
                aria-label="Close Swap Confirm"
                className="w-9 h-9 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-zinc-300 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-2xl bg-[#07070A] border border-white/[0.08] p-4 space-y-2.5 text-sm">
              <div className="flex items-center justify-between text-zinc-200">
                <span>User One (You) pay:</span>
                <strong className="text-white font-mono-tabular">$5</strong>
              </div>
              <div className="flex items-center justify-between text-zinc-200">
                <span>User Two pays:</span>
                <strong className="text-white font-mono-tabular">$5</strong>
              </div>
              <div className="flex items-center justify-between pt-2 border-t border-white/[0.08] text-violet-200">
                <span>Total per swap:</span>
                <strong className="text-white font-mono-tabular">$10</strong>
              </div>
              <div className="text-xs text-amber-300 font-semibold pt-1">
                Admin fee via Paystack — NOT returned and NOT a deposit.
              </div>
            </div>

            <p className="text-xs text-zinc-400 leading-relaxed">
              Paystack is a toll gate. After you pay $5, Paystack notifies SWAP ({currentUser.full_name || currentUser.username}, {currentUser.swap_number}, {currentUser.email || 'your email'}) to let you through and unlock the <strong className="text-white">Area-Only Map</strong>.
            </p>

            {!paystackSession ? (
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setSwapConfirmOpen(false)}
                  className="min-h-[46px] px-4 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] text-zinc-300 text-xs font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={actionBusy === 'init_paystack'}
                  onClick={() => void handleStartPaystackToll()}
                  className="flex-1 min-h-[46px] rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
                >
                  {actionBusy === 'init_paystack'
                    ? 'Preparing Paystack...'
                    : 'Proceed to Pay $5 via Paystack'}
                </button>
              </div>
            ) : (
              <form onSubmit={(e) => void handleVerifyPaystackToll(e)} className="space-y-3">
                <div className="rounded-2xl bg-[#190B2E]/60 border border-violet-400/40 p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 text-xs text-violet-100">
                    <span>
                      {paystackSession.alreadyVerifiedInPayments
                        ? 'Verified $5 payment found for your account!'
                        : '1. Complete $5 checkout on Paystack:'}
                    </span>
                    {!paystackSession.alreadyVerifiedInPayments && (
                      <button
                        type="button"
                        onClick={() =>
                          window.open('https://paystack.shop/pay/gnohuhck2c', '_blank')
                        }
                        className="px-3 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-white font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <span>Open Paystack</span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  {!paystackSession.alreadyVerifiedInPayments && (
                    <div className="text-[11px] text-zinc-300">
                      Use your Google account email ({currentUser.google_email || currentUser.email || 'your email'}) at checkout. Currency converts to Naira at checkout.
                    </div>
                  )}

                  <div>
                    <label className="block text-[11px] text-zinc-300 mb-1">
                      {paystackSession.alreadyVerifiedInPayments
                        ? 'Verified Paystack Reference:'
                        : '2. Paystack Receipt Reference (or leave blank if already confirmed):'}
                    </label>
                    <input
                      type="text"
                      value={paystackRefInput}
                      onChange={(e) => setPaystackRefInput(e.target.value)}
                      placeholder="Enter Paystack receipt reference (e.g. T123456789)"
                      className="w-full h-10 px-3 rounded-xl bg-[#07070A] border border-white/[0.15] text-xs font-mono-tabular text-white placeholder:text-zinc-500 focus:outline-none focus:border-violet-400"
                    />
                  </div>
                </div>

                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setPaystackSession(null)}
                    className="min-h-[46px] px-4 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] text-zinc-300 text-xs font-semibold cursor-pointer"
                  >
                    Back
                  </button>
                  <button
                    type="submit"
                    disabled={actionBusy === 'pay'}
                    className="flex-1 min-h-[46px] rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-[#042414] text-xs font-extrabold cursor-pointer"
                  >
                    {actionBusy === 'pay'
                      ? 'Verifying Paystack...'
                      : 'Verify Payment & Unlock Map'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* 7-DAY REPORT / DISPUTE MODAL */}
      {disputeModalOpen && activeMatch && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Report / Dispute Swap"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <form
            onSubmit={(e) => void handleSubmitDispute(e)}
            className="w-full max-w-md rounded-3xl bg-[#111018] border border-rose-500/40 p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Flag className="w-5 h-5 text-rose-400" />
                <h3 className="font-display text-lg font-bold text-white">
                  Report / Dispute Swap
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setDisputeModalOpen(false)}
                className="w-9 h-9 rounded-xl bg-white/[0.06] text-zinc-300 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-zinc-400">
              Describe what happened with this swap. For urgent scam help, email {SUPPORT_EMAIL}.
            </p>
            <textarea
              rows={3}
              required
              maxLength={300}
              value={disputeReason}
              onChange={(e) => setDisputeReason(e.target.value)}
              placeholder="Explain what happened (e.g. partner never confirmed receipt after 7 days)..."
              className="w-full p-3 rounded-xl bg-[#07070A] border border-white/[0.12] text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-rose-500"
            />
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setDisputeModalOpen(false)}
                className="min-h-[44px] px-4 rounded-xl bg-white/[0.06] text-zinc-300 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={actionBusy === 'dispute'}
                className="flex-1 min-h-[44px] rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
              >
                {actionBusy === 'dispute' ? 'Submitting...' : 'Submit Report / Dispute'}
              </button>
            </div>
          </form>
        </div>
      )}
      {/* Send Post Link Picker Modal */}
      {postPickerOpen && activeMatch && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Send Post Link"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setPostPickerOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-3xl bg-[#111018] border border-violet-500/35 p-5 space-y-4 shadow-2xl max-h-[82vh] flex flex-col"
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Link2 className="w-5 h-5 text-violet-400" />
                <h3 className="font-display text-lg font-bold text-white">
                  Send Post Link
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setPostPickerOpen(false)}
                aria-label="Close post picker"
                className="w-9 h-9 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-zinc-300 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-zinc-400">
              Tap one of your posted items to share it as a card in this chat.
            </p>

            {myItems.length === 0 ? (
              <div className="rounded-2xl bg-[#0B0A10] border border-white/[0.08] p-6 text-center space-y-2">
                <div className="text-sm font-semibold text-white">No posted items yet</div>
                <p className="text-xs text-zinc-400">
                  Post an item from your Profile or Swipe screen to share it here.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5 overflow-y-auto pr-1">
                {myItems.map((item) => {
                  const thumb = item.photo_urls[0] || item.image_url || '';
                  const isSendingThis = sendingItemId === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      disabled={Boolean(sendingItemId)}
                      onClick={() => void handleSendPostLink(item)}
                      className="w-full p-2.5 rounded-2xl bg-[#0B0A10] hover:bg-[#191627] border border-white/[0.08] hover:border-violet-400/50 flex items-center gap-3 text-left transition-colors cursor-pointer disabled:opacity-60"
                    >
                      <ItemImage
                        src={thumb}
                        alt={item.title}
                        className="w-14 h-14 rounded-xl object-cover bg-black shrink-0 border border-white/[0.08]"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-semibold text-white truncate">
                          {item.title}
                        </div>
                        <div className="mt-0.5 text-xs text-zinc-400 truncate">
                          {item.category} · Size {item.size} · {item.condition}
                        </div>
                        {item.is_swapped && (
                          <span className="mt-1 inline-block text-[10px] font-semibold text-zinc-400">
                            Swapped
                          </span>
                        )}
                        {!item.is_swapped && item.is_held && (
                          <span className="mt-1 inline-block text-[10px] font-semibold text-amber-300">
                            On Hold
                          </span>
                        )}
                      </div>
                      <div className="shrink-0 px-2.5 py-1.5 rounded-lg bg-violet-600/20 text-violet-200 text-xs font-bold flex items-center gap-1">
                        {isSendingThis ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <>
                            <Send className="w-3 h-3" />
                            <span>Send</span>
                          </>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
