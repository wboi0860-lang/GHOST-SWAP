import { useState } from 'react';
import {
  ArrowLeft,
  Award,
  Check,
  Copy,
  Crown,
  Heart,
  MapPin,
  MessageSquare,
  Package,
  Plus,
  User,
  UserCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import { TESTING_UNLOCK_ALL } from '../shared/testingMode';
import type { FollowUserSummary, PublicUserProfile, SwapItem } from '../types';
import { AboutFounderCard } from './AboutFounderCard';
import { ItemImage } from './ItemImage';
import { SwappedStamp } from './SwappedStamp';

interface PublicProfileViewProps {
  profile: PublicUserProfile;
  myItems: SwapItem[];
  selectedOfferId: string | null;
  onBackToSwipe: () => void;
  onOfferSwap: (targetItem: SwapItem) => Promise<void>;
  onStartDirectChat?: (swapNumber: string) => Promise<void>;
  onOpenPost: () => void;
  onToggleFollow: (swapNumber: string, currentlyFollowing: boolean) => Promise<void>;
  onSelectUser: (swapNumber: string) => Promise<void>;
}

export function PublicProfileView({
  profile,
  myItems,
  selectedOfferId,
  onBackToSwipe,
  onOfferSwap,
  onStartDirectChat,
  onOpenPost,
  onToggleFollow,
  onSelectUser,
}: PublicProfileViewProps) {
  const [copied, setCopied] = useState(false);
  const [offeringItemId, setOfferingItemId] = useState<string | null>(null);
  const [directBusy, setDirectBusy] = useState<'chat' | 'call' | null>(null);
  const [followLoading, setFollowLoading] = useState(false);
  const [followTab, setFollowTab] = useState<'followers' | 'following'>('followers');
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [actionErr, setActionErr] = useState<string | null>(null);

  const selectedOffer =
    myItems.find((i) => i.id === selectedOfferId) ?? myItems[0] ?? null;

  async function handleCopySwapNumber() {
    try {
      await navigator.clipboard.writeText(profile.swap_number);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  async function handleFollowClick() {
    if (followLoading) return;
    setActionErr(null);
    setFollowLoading(true);
    try {
      await onToggleFollow(profile.swap_number, profile.is_following);
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'Could not update follow status.');
    } finally {
      setFollowLoading(false);
    }
  }

  async function handleSwapClick(item: SwapItem) {
    if (item.is_swapped) {
      setActionErr('This item has already been swapped.');
      return;
    }
    if (myItems.length === 0) {
      setActionErr('Post at least 1 item first so you have an item to offer in a swap.');
      return;
    }
    setActionErr(null);
    setActionMsg(null);
    setOfferingItemId(item.id);
    try {
      await onOfferSwap(item);
      setActionMsg(
        `Swap offer sent for "${item.title}". If they like yours back, Chat opens automatically.`,
      );
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'Could not send swap offer.');
    } finally {
      setOfferingItemId(null);
    }
  }

  const activeFollowList: FollowUserSummary[] =
    followTab === 'followers' ? profile.followers : profile.following;

  return (
    <div
      className={`h-full overflow-y-auto px-4 sm:px-8 py-6 pb-24 lg:pb-10 transition-colors ${
        profile.has_gold_profile
          ? 'bg-gradient-to-br from-[#F4C44E] via-[#D4A017] to-[#8E6408]'
          : 'bg-[#07070A]'
      }`}
    >
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onBackToSwipe}
            className="min-h-[42px] px-4 rounded-xl bg-[#111018]/90 hover:bg-[#1A1826] border border-white/[0.12] text-xs font-semibold text-white flex items-center gap-2 whitespace-nowrap cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to Swipe
          </button>
          <div className="text-xs font-mono-tabular text-white/90 flex items-center gap-1.5">
            {profile.is_vip && <Crown className="w-3.5 h-3.5 text-amber-200 fill-amber-200/30" />}
            <span>
              {profile.is_vip
                ? 'VIP Trader Profile'
                : profile.is_100k_creator
                  ? 'Gold Profile'
                  : 'Trader Profile'}
            </span>
          </div>
        </div>

        {/* Top SWAP Number Identity Card + Follow Button + Counts */}
        <section
          className={`rounded-3xl p-6 sm:p-8 border space-y-5 ${
            profile.has_gold_profile
              ? 'bg-[#161105]/92 border-amber-300/50'
              : 'bg-[#111018] border-white/[0.08]'
          }`}
        >
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-5">
            <div className="flex items-start sm:items-center gap-4 min-w-0">
              <div
                className={`w-14 h-14 rounded-2xl flex items-center justify-center shrink-0 overflow-hidden ${
                  profile.has_gold_profile
                    ? 'bg-gradient-to-br from-amber-300 to-amber-600 text-[#1A1203]'
                    : 'bg-violet-600/20 border border-violet-500/40 text-violet-300'
                }`}
              >
                {profile.avatar_url ? (
                  <ItemImage
                    src={profile.avatar_url}
                    alt={`@${profile.username} avatar`}
                    className="w-full h-full object-cover"
                  />
                ) : profile.is_vip ? (
                  <Crown className="w-7 h-7" />
                ) : profile.is_100k_creator ? (
                  <Award className="w-7 h-7" />
                ) : (
                  <User className="w-7 h-7" />
                )}
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                  <span>
                    {profile.is_vip
                      ? 'Gold VIP SWAP Number'
                      : profile.is_100k_creator
                        ? 'Gold Profile · SWAP Number'
                        : 'SWAP Number'}
                  </span>
                  {profile.is_vip && (
                    <span className="inline-flex items-center gap-1 text-amber-300 font-semibold">
                      <Crown className="w-3.5 h-3.5 fill-amber-400/30" />
                      VIP Crown
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 mt-0.5">
                  <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-white flex items-center gap-2">
                    <span>{profile.full_name || `@${profile.username}`}</span>
                    {profile.is_vip && (
                      <span
                        aria-label="VIP Member"
                        className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-gradient-to-r from-[#FDE68A] via-[#FBBF24] to-[#F59E0B] text-[#231602] text-xs font-extrabold shrink-0"
                      >
                        <Crown className="w-3.5 h-3.5 fill-[#231602]/20 shrink-0" />
                        <span>VIP</span>
                      </span>
                    )}
                  </h1>
                  <span className="font-mono-tabular text-xs px-2.5 py-1 rounded-lg bg-white/10 text-violet-200">
                    {profile.swap_number}
                  </span>
                  {profile.is_live && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-500/20 border border-emerald-400/50 text-[11px] font-extrabold text-emerald-200">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                      LIVE
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleCopySwapNumber()}
                    className="min-h-[34px] px-3 rounded-xl bg-white/[0.1] hover:bg-white/[0.18] border border-white/[0.12] text-xs font-semibold text-white flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    {copied ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-300" />
                        <span>Copied!</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                </div>

                {profile.area && (
                  <div className="mt-1.5 inline-flex items-center gap-1.5 text-xs font-semibold text-violet-200">
                    <MapPin className="w-3.5 h-3.5 shrink-0" />
                    <span>{profile.area} (Area only)</span>
                  </div>
                )}

                <div className="text-xs text-zinc-300 mt-1.5 font-mono-tabular flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="inline-flex items-center gap-1 text-white font-semibold">
                    {profile.is_vip && (
                      <Crown className="w-3.5 h-3.5 text-amber-300 fill-amber-400/30" />
                    )}
                    @{profile.username}
                  </span>
                  <span className="text-zinc-500">·</span>
                  <span>
                    <strong className="text-white">
                      {profile.followers_count.toLocaleString()}
                    </strong>{' '}
                    followers
                  </span>
                  <span className="text-zinc-500">·</span>
                  <span>
                    <strong className="text-white">
                      {profile.following_count.toLocaleString()}
                    </strong>{' '}
                    following
                  </span>
                  <span className="text-zinc-500">·</span>
                  <span>
                    {profile.posts_count} {profile.posts_count === 1 ? 'item' : 'items'}
                  </span>
                </div>

                {profile.is_100k_creator && (
                  <div className="mt-2.5 inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-amber-400/15 border border-amber-300/50 text-xs font-semibold text-amber-200">
                    <Award className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                    <span>100K Creator - Gold Profile Unlocked</span>
                  </div>
                )}
              </div>
            </div>

            {/* Direct Live Chat & Follow Controls */}
            <div className="flex flex-col items-stretch sm:items-end gap-2 shrink-0">
              {onStartDirectChat && (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={directBusy !== null}
                    onClick={() => {
                      setActionErr(null);
                      setDirectBusy('chat');
                      void onStartDirectChat(profile.swap_number)
                        .catch((err) =>
                          setActionErr(
                            err instanceof Error ? err.message : 'Could not open chat.',
                          ),
                        )
                        .finally(() => setDirectBusy(null));
                    }}
                    className="min-h-[42px] px-4 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                    <span>{directBusy === 'chat' ? 'Opening...' : 'Live Chat'}</span>
                  </button>
                </div>
              )}

              <button
                type="button"
                disabled={followLoading}
                onClick={() => void handleFollowClick()}
                className={`min-h-[46px] px-5 rounded-xl text-sm font-bold flex items-center justify-center gap-2 whitespace-nowrap transition-all cursor-pointer disabled:opacity-60 ${
                  profile.is_vip
                    ? profile.is_following
                      ? 'bg-amber-500/20 border-2 border-amber-300 text-amber-200 hover:bg-amber-500/30'
                      : 'bg-gradient-to-r from-amber-300 via-amber-400 to-yellow-500 hover:brightness-105 text-[#1A1203] shadow-lg shadow-amber-900/40'
                    : profile.is_following
                      ? 'bg-white/[0.1] border border-white/[0.2] text-white hover:bg-white/[0.16]'
                      : 'bg-violet-600 hover:bg-violet-500 text-white'
                }`}
              >
                {profile.is_vip && (
                  <Crown
                    className={`w-4 h-4 shrink-0 ${
                      profile.is_following ? 'text-amber-300' : 'text-[#1A1203]'
                    }`}
                  />
                )}
                {profile.is_following ? (
                  <UserCheck className="w-4 h-4 shrink-0" />
                ) : (
                  <UserPlus className="w-4 h-4 shrink-0" />
                )}
                <span>
                  {followLoading
                    ? 'Saving...'
                    : profile.is_following
                      ? 'Following'
                      : 'Follow'}
                </span>
              </button>
              <span className="text-[11px] text-zinc-400">
                {profile.is_following
                  ? 'Their new items appear first in your Swipe'
                  : 'Follow to see their new items first in Swipe'}
              </span>
            </div>
          </div>

          {/* Followers / Following Lists */}
          <div className="pt-4 border-t border-white/[0.08] space-y-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setFollowTab('followers')}
                className={`min-h-[36px] px-3.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                  followTab === 'followers'
                    ? 'bg-violet-600 text-white'
                    : 'bg-white/[0.06] text-zinc-300 hover:text-white'
                }`}
              >
                <Users className="w-3.5 h-3.5" />
                <span>Followers ({profile.followers_count.toLocaleString()})</span>
              </button>
              <button
                type="button"
                onClick={() => setFollowTab('following')}
                className={`min-h-[36px] px-3.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                  followTab === 'following'
                    ? 'bg-violet-600 text-white'
                    : 'bg-white/[0.06] text-zinc-300 hover:text-white'
                }`}
              >
                <span>Following ({profile.following_count.toLocaleString()})</span>
              </button>
            </div>

            {activeFollowList.length === 0 ? (
              <div className="text-xs text-zinc-400 py-1">
                {followTab === 'followers'
                  ? profile.followers_count > 0
                    ? `${profile.followers_count.toLocaleString()} followers — be the first recent follower shown here.`
                    : 'No followers yet.'
                  : 'Not following any traders yet.'}
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                {activeFollowList.map((person) => (
                  <button
                    key={person.ghost_id}
                    type="button"
                    onClick={() => void onSelectUser(person.swap_number)}
                    className={`px-3 py-2 rounded-xl border text-left flex items-center gap-2 transition-colors cursor-pointer ${
                      person.is_vip
                        ? 'bg-amber-500/12 border-amber-300/45 hover:bg-amber-500/20'
                        : 'bg-white/[0.04] border-white/[0.08] hover:bg-white/[0.09]'
                    }`}
                  >
                    {person.is_vip && (
                      <Crown className="w-3.5 h-3.5 text-amber-300 fill-amber-400/30 shrink-0" />
                    )}
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-white flex items-center gap-1">
                        <span>@{person.username}</span>
                      </div>
                      <div className="text-[10px] font-mono-tabular text-zinc-400">
                        {person.swap_number}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </section>

        {actionErr && (
          <div className="rounded-xl bg-rose-950/90 border border-rose-500/50 px-4 py-3 text-xs text-rose-100 flex items-center justify-between gap-3">
            <span>{actionErr}</span>
            {myItems.length === 0 && (
              <button
                type="button"
                onClick={onOpenPost}
                className="px-3 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-white font-semibold whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" />
                Post Item
              </button>
            )}
          </div>
        )}

        {actionMsg && (
          <div className="rounded-xl bg-[#111018]/95 border border-violet-500/50 px-4 py-3 text-xs text-violet-100">
            {actionMsg}
          </div>
        )}

        {/* Posted Items Grid */}
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-xl font-bold text-white">
              Items Available to Swap
            </h2>
            {selectedOffer && (
              <div className="text-xs text-white/80 truncate max-w-[260px]">
                Offering: <strong className="text-white">{selectedOffer.title}</strong>
              </div>
            )}
          </div>

          {profile.items.length === 0 ? (
            <div
              className={`rounded-3xl p-10 text-center space-y-2 border ${
                profile.has_gold_profile
                  ? 'bg-[#141005]/90 border-amber-300/45'
                  : 'bg-[#111018] border-white/[0.08]'
              }`}
            >
              <Package className="w-8 h-8 text-zinc-400 mx-auto" />
              <div className="text-base font-semibold text-white">
                No active items posted yet
              </div>
              <p className="text-xs text-zinc-400">
                This trader does not have any active swap items right now.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
              {profile.items.map((item) => (
                <div
                  key={item.id}
                  className={`rounded-2xl overflow-hidden border flex flex-col ${
                    profile.has_gold_profile
                      ? 'bg-[#141005]/95 border-amber-300/45'
                      : 'bg-[#111018] border-white/[0.08]'
                  }`}
                >
                  <div className="aspect-[3/4] relative bg-[#07070A]">
                    <ItemImage
                      src={item.photo_urls[0] || ''}
                      alt={item.title}
                      className={`w-full h-full object-cover ${item.is_swapped ? 'opacity-80' : ''}`}
                    />
                    {item.is_swapped && <SwappedStamp size="md" />}
                    {/* Strictly VIP-only Crown on items (100K-only creators do NOT get Crown on items) */}
                    {profile.is_vip && (
                      <div
                        title="VIP Member Item"
                        className="absolute top-3 left-3 w-9 h-9 rounded-xl bg-black/75 border border-amber-400/60 text-amber-300 flex items-center justify-center shadow-lg"
                      >
                        <Crown className="w-4 h-4 fill-amber-400/30" />
                      </div>
                    )}
                    <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black via-black/75 to-transparent pt-14 pb-3 px-4">
                      <div className="text-[11px] font-mono-tabular text-violet-300">
                        {item.category}
                      </div>
                      <h3 className="font-display text-lg font-bold text-white leading-snug">
                        {item.title}
                      </h3>
                      <div className="text-xs text-zinc-300 mt-0.5">
                        Size {item.size} · {item.condition} · {item.country}
                      </div>
                    </div>
                  </div>
                  <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                    <p className="text-xs text-zinc-300 line-clamp-2">
                      {item.description}
                    </p>
                    <button
                      type="button"
                      disabled={Boolean(item.is_swapped) || offeringItemId === item.id}
                      onClick={() => void handleSwapClick(item)}
                      aria-label={item.is_swapped ? `${item.title} already swapped` : `Like ${item.title}`}
                      className={`w-full min-h-[44px] rounded-xl text-xs font-semibold flex items-center justify-center gap-2 ${
                        item.is_swapped
                          ? 'bg-zinc-800 border border-red-500/40 text-red-300 cursor-not-allowed opacity-80'
                          : 'bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white cursor-pointer'
                      }`}
                    >
                      {item.is_swapped ? (
                        <span>Already Swapped</span>
                      ) : (
                        <>
                          <Heart className="w-4 h-4 fill-current" />
                          {offeringItemId === item.id
                            ? 'Sending Like...'
                            : `Like${typeof item.likes_count === 'number' ? ` (${item.likes_count})` : ''} · Offer Swap`}
                        </>
                      )}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <AboutFounderCard />
      </div>
    </div>
  );
}
