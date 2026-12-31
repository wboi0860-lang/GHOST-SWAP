import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Award,
  Camera,
  Check,
  CheckCircle2,
  ChevronRight,
  Copy,
  Crown,
  ExternalLink,
  Hash,
  Heart,
  Image as ImageIcon,
  LifeBuoy,
  Loader2,
  Lock,
  LogOut,
  Mail,
  MapPin,
  MessageSquare,
  PauseCircle,
  Pencil,  PlayCircle,
  Plus,
  Settings,
  Sparkles,
  Trash2,
  Undo2,
  User,
  Users,
  X,
} from 'lucide-react';
import {
  confirmVipUpgrade,
  deletePostedItem,
  markPostedItemSwapped,
  setItemHoldStatus,
  startVipCheckout,
  submitSwipe,
  updateProfileAvatar,
  updateUsername,
    updateProfileArea,
  uploadPhotoToR2,  updateProfileName,
} from '../lib/api';
import { enhancePhotoFile } from '../lib/photoEnhancer';
import { TESTING_UNLOCK_ALL } from '../shared/testingMode';
import type {
  FollowUserSummary,
  GhostUser,
  IncomingLike,
  MatchView,
  SwapItem,
} from '../types';
import { AboutFounderCard } from './AboutFounderCard';
import { LegalLinksMarquee } from './LegalLinksMarquee';
import { ItemImage } from './ItemImage';
import { PhotoEnhanceModal } from './PhotoEnhanceModal';
import { SUPPORT_EMAIL } from './SupportModal';
import { SwappedStamp } from './SwappedStamp';

interface LikesAndVipViewProps {
  mode: 'likes' | 'profile';
  user: GhostUser;
  myItems: SwapItem[];
  followers: FollowUserSummary[];
  following: FollowUserSummary[];
  likesData: { is_vip: boolean; count: number; likes: IncomingLike[] };
  openVipSignal?: number;
  onUserUpdated: (user: GhostUser) => void;
  onMatchedFromLike: (match: MatchView) => void;
  onRefreshLikes: () => void;
  onOpenVip: () => void;
  onOpenPost: () => void;
  onOpenSupport: () => void;
  onSelectUser: (swapNumber: string) => Promise<void>;
  onItemUpdated?: (item: SwapItem, user: GhostUser) => void;
  onItemDeleted?: (itemId: string, user: GhostUser) => void;
  onSignOut?: () => void;
}

export function LikesAndVipView({
  mode,
  user,
  myItems,
  followers,
  following,
  likesData,
  openVipSignal = 0,
  onUserUpdated,
  onMatchedFromLike,
  onRefreshLikes,
  onOpenVip,
  onOpenPost,
  onOpenSupport,
  onSelectUser,
  onItemUpdated,
  onItemDeleted,
  onSignOut,
}: LikesAndVipViewProps) {
  const [vipPopupOpen, setVipPopupOpen] = useState(false);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [showAllItemsModal, setShowAllItemsModal] = useState(false);

  const [editingUsername, setEditingUsername] = useState(false);

  const [pendingCheckout, setPendingCheckout] = useState<{
    plan: 'weekly' | 'monthly';
    checkoutToken: string;
  } | null>(null);
  const [paystackRef, setPaystackRef] = useState('');
  const [activating, setActivating] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [vipSuccess, setVipSuccess] = useState<string | null>(null);

  const [usernameInput, setUsernameInput] = useState(user.username);
  const [usernameSaved, setUsernameSaved] = useState(false);
    const [areaInput, setAreaInput] = useState(user.area || '');
      const [areaSaved, setAreaSaved] = useState(false);

  const [matchingId, setMatchingId] = useState<string | null>(null);
  const [copiedSwap, setCopiedSwap] = useState(false);
  const [followListTab, setFollowListTab] = useState<'followers' | 'following'>('followers');
  const [itemActionBusyId, setItemActionBusyId] = useState<string | null>(null);
  const [confirmDeleteItem, setConfirmDeleteItem] = useState<SwapItem | null>(null);
  const [confirmSwapItem, setConfirmSwapItem] = useState<SwapItem | null>(null);
  const [itemActionMessage, setItemActionMessage] = useState<string | null>(null);

  const [avatarAutoEnhance, setAvatarAutoEnhance] = useState(true);
  const [avatarDraft, setAvatarDraft] = useState<{
    originalFile: File;
    originalUrl: string;
    enhancedFile: File;
    enhancedUrl: string;
    choice: 'original' | 'enhanced';
  } | null>(null);
  const [avatarModalOpen, setAvatarModalOpen] = useState(false);
  const [avatarSaving, setAvatarSaving] = useState(false);
  const avatarDraftRef = useRef<typeof avatarDraft>(null);
  avatarDraftRef.current = avatarDraft;

  useEffect(() => {
    return () => {
      if (avatarDraftRef.current) {
        URL.revokeObjectURL(avatarDraftRef.current.originalUrl);
        URL.revokeObjectURL(avatarDraftRef.current.enhancedUrl);
      }
    };
  }, []);

  useEffect(() => {
    setUsernameInput(user.username);
  }, [user.username]);

  useEffect(() => {
    if (openVipSignal > 0 && mode === 'profile') {
      setVipPopupOpen(true);
    }
  }, [openVipSignal, mode]);

  async function persistAvatarChoice(
    draft: NonNullable<typeof avatarDraft>,
    choice: 'original' | 'enhanced',
  ) {
    setActionError(null);
    setAvatarSaving(true);
    try {
      const fileToUpload = choice === 'enhanced' ? draft.enhancedFile : draft.originalFile;
      const uploaded = await uploadPhotoToR2(fileToUpload, 'avatar');
      const updatedUser = await updateProfileAvatar(uploaded.publicUrl);
      onUserUpdated(updatedUser);
      setAvatarDraft((prev) => (prev ? { ...prev, choice } : null));
      setAvatarModalOpen(false);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to save profile photo.');
    } finally {
      setAvatarSaving(false);
    }
  }
  const [editingName, setEditingName] = useState(false);
    const [nameInput, setNameInput] = useState(user.full_name ?? '');
      const [nameSaved, setNameSaved] = useState(false);
  async function handleAvatarSelect(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setActionError(null);
    setAvatarSaving(true);
    try {
      const pair = await enhancePhotoFile(file);
      if (avatarDraftRef.current) {
        URL.revokeObjectURL(avatarDraftRef.current.originalUrl);
        URL.revokeObjectURL(avatarDraftRef.current.enhancedUrl);
      }
      const nextDraft = {
        originalFile: pair.originalFile,
        originalUrl: pair.originalUrl,
        enhancedFile: pair.enhancedFile,
        enhancedUrl: pair.enhancedUrl,
        choice: avatarAutoEnhance ? ('enhanced' as const) : ('original' as const),
      };
      setAvatarDraft(nextDraft);

      if (avatarAutoEnhance) {
        const uploaded = await uploadPhotoToR2(nextDraft.enhancedFile, 'avatar');
        const updatedUser = await updateProfileAvatar(uploaded.publicUrl);
        onUserUpdated(updatedUser);
      } else {
        setAvatarModalOpen(true);
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not enhance avatar.');
    } finally {
      setAvatarSaving(false);
    }
  }
}


  async function handleSaveUsername(e: FormEvent) {
    e.preventDefault();
    setActionError(null);
    setUsernameSaved(false);
    try {
      const updated = await updateUsername(usernameInput);
      onUserUpdated(updated);
      setUsernameInput(updated.username);
      setUsernameSaved(true);
      setEditingUsername(false);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to save username.');
    }
      }

    }
  }
  async function handleSaveArea(e: FormEvent) {
      e.preventDefault();
          if (!areaInput) return;
              setActionError(null);
                  setAreaSaved(false);
                      try {
                            const updated = await updateProfileArea(areaInput);
                                  onUserUpdated(updated);
                                        setAreaInput(updated.area || areaInput);
                                              setAreaSaved(true);
                                                  } catch (err) {
                                                        setActionError(err instanceof Error ? err.message : 'Failed to save country.');
                                                  }
                                                    }

                                                      }
                                                              }

  async function handleSaveName(e: FormEvent) {
        e.preventDefault();
            if (!nameInput.trim()) return;
                setActionError(null);
                    setNameSaved(false);
                        try {
                              const updated = await updateProfileName(nameInput.trim());
                                    onUserUpdated(updated);
                                          setNameInput(updated.full_name || nameInput.trim());
                                                setNameSaved(true);
                                                      setEditingName(false);
                                                          } catch (err) {
                                                                setActionError(err instanceof Error ? err.message : 'Failed to save name.');
                                                          }
                                                            }
                                                              }
                                                                      }
                                                                    
    async function handleCopySwapNumber() {}
    try {
      await navigator.clipboard.writeText(user.);
      setCopiedSwap(true);
      setTimeout(() => setCopiedSwap(false), 1800);
    } catch {
      setCopiedSwap(false);
    }
  }

  async function handleToggleHoldItem(item: SwapItem) {
    if (itemActionBusyId || item.is_swapped) return;
    setActionError(null);
    setItemActionMessage(null);
    setItemActionBusyId(item.id);
    try {
      const nextHeld = !Boolean(item.is_held);
      const res = await setItemHoldStatus(item.id, nextHeld);
      onUserUpdated(res.user);
      onItemUpdated?.(res.item, res.user);
      setItemActionMessage(
        nextHeld
          ? `"${item.title}" is now On Hold and hidden from Swipe & Search.`
          : `"${item.title}" is active again in Swipe & Search.`,
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not update hold status.');
    } finally {
      setItemActionBusyId(null);
    }
  }

  async function handleConfirmMarkSwapped() {
    const target = confirmSwapItem;
    if (!target || itemActionBusyId) return;
    setActionError(null);
    setItemActionMessage(null);
    setItemActionBusyId(target.id);
    try {
      const res = await markPostedItemSwapped(target.id);
      onUserUpdated(res.user);
      onItemUpdated?.(res.item, res.user);
      setConfirmSwapItem(null);
      setItemActionMessage(`"${target.title}" moved to Swapped history.`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not mark item as swapped.');
    } finally {
      setItemActionBusyId(null);
    }
  }

  async function handleConfirmDeleteItem() {
    const target = confirmDeleteItem;
    if (!target || itemActionBusyId) return;
    setActionError(null);
    setItemActionMessage(null);
    setItemActionBusyId(target.id);
    try {
      const res = await deletePostedItem(target.id);
      onUserUpdated(res.user);
      onItemDeleted?.(res.id, res.user);
      setConfirmDeleteItem(null);
      setItemActionMessage(`"${target.title}" deleted.`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not delete item.');
    }
      }
    }
    }
    } finally {
      setItemActionBusyId(null);
    }
  }

  async function handleOpenPaystack(plan: 'weekly' | 'monthly') {
    setActionError(null);
    setVipSuccess(null);
    if (plan === 'weekly') {
      window.open('https://paystack.shop/pay/hbj9msik2y', '_blank');
    } else {
      window.open('https://paystack.shop/pay/dh9by14akn', '_blank');
    }
    try {
      const session = await startVipCheckout(plan);
      setPendingCheckout({ plan: session.plan, checkoutToken: session.checkoutToken });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not prepare checkout.');
    }
  }

  async function handleConfirmPayment(e: FormEvent) {
    e.preventDefault();
    if (!pendingCheckout || activating) return;
    setActionError(null);
    setActivating(true);
    try {
      const res = await confirmVipUpgrade({
        plan: pendingCheckout.plan,
        checkoutToken: pendingCheckout.checkoutToken,
        reference: paystackRef.trim() || undefined,
      });
      onUserUpdated(res.user);
      setPendingCheckout(null);
      setPaystackRef('');
      setVipPopupOpen(false);
      setVipSuccess(
        pendingCheckout.plan === 'weekly'
          ? 'VIP Weekly unlocked for 7 days. Your profile is now Gold.'
          : 'VIP Monthly unlocked for 30 days. Your profile is now Gold.',
      );
      onRefreshLikes();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not activate VIP.');
    } finally {
      setActivating(false);
    }
  }
}


  async function handleSwapBack(like: IncomingLike) {
    if (!like.offered_item || matchingId) return;
    setActionError(null);
    setMatchingId(like.swipe_id);
    try {
      const res = await submitSwipe(like.offered_item.id, 'like', like.target_item.id);
      onUserUpdated(res.user);
      if (res.matched && res.match) {
        onMatchedFromLike(res.match);
      }
      onRefreshLikes();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not complete swap match.');
    } finally {
      setMatchingId(null);
    }
  }  
 }
}


  if (mode === 'likes') {
    const likesUnlocked = TESTING_UNLOCK_ALL || user.is_vip || likesData.is_vip;
    return (
      <div className="h-full overflow-y-auto px-4 sm:px-8 py-6 pb-24 lg:pb-10 bg-[#07070A]">
        <div className="max-w-5xl mx-auto space-y-5">
          {actionError && (
            <div className="rounded-xl bg-rose-950/90 border border-rose-500/50 px-4 py-3 text-xs text-rose-100">
              {actionError}
            </div>
          )}

          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <h1 className="font-display text-2xl sm:text-3xl font-bold text-white">
                Likes You
              </h1>
              <p className="text-sm text-zinc-400 mt-1">
                {likesUnlocked
                  ? `${likesData.count} ${likesData.count === 1 ? 'trader wants' : 'traders want'} to swap for your posted items.`
                  : 'Upgrade to VIP to unlock your like count and see who liked your items.'}
              </p>
            </div>
            {!likesUnlocked && (
              <button
                type="button"
                onClick={onOpenVip}
                className="min-h-[44px] px-5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold flex items-center gap-2 cursor-pointer"
              >
                <Sparkles className="w-4 h-4" />
                Unlock with VIP
              </button>
            )}
          </div>

          {!likesUnlocked ? (
            <div className="rounded-3xl bg-[#111018] border border-white/[0.08] p-6 sm:p-8 space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {[0, 1, 2].map((slot) => (
                  <div
                    key={slot}
                    className="relative aspect-[3/4] rounded-2xl overflow-hidden bg-[#181524] border border-white/[0.06] flex flex-col items-center justify-center p-5 text-center"
                  >
                    <div className="w-12 h-12 rounded-full bg-violet-600/20 border border-violet-500/35 flex items-center justify-center text-violet-300 mb-3">
                      <Lock className="w-5 h-5" />
                    </div>
                    <div className="text-sm font-semibold text-white">VIP Locked Offer</div>
                    <div className="text-xs text-zinc-400 mt-1">
                      VIP unlocks Like Count, SWAP ID &amp; item photo
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex flex-col sm:flex-row items-center justify-between gap-4 pt-2 border-t border-white/[0.07]">
                <div className="text-sm text-zinc-300">
                  Know who likes you, get 50 swipes/day, a Gold Profile, and a Crown on your items starting at{' '}
                  <strong className="text-white">$5/week or $15/month</strong>.
                </div>
                <button
                  type="button"
                  onClick={onOpenVip}
                  className="w-full sm:w-auto min-h-[46px] px-6 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-sm font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Open VIP
                </button>
              </div>
            </div>
          ) : likesData.likes.length === 0 ? (
            <div className="rounded-3xl bg-[#111018] border border-white/[0.08] p-10 text-center space-y-2">
              <Heart className="w-8 h-8 text-violet-400 mx-auto" />
              <h2 className="font-display text-lg font-bold text-white">
                No pending incoming likes yet
              </h2>
              <p className="text-sm text-zinc-400 max-w-md mx-auto">
                Post items to the global deck and other traders can swipe right to offer swaps.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
              {likesData.likes.map((like) => (
                <div
                  key={like.swipe_id}
                  className="rounded-2xl overflow-hidden bg-[#111018] border border-white/[0.08] flex flex-col"
                >
                  <div className="aspect-[4/3] relative bg-[#07070A]">
                    <ItemImage
                      src={
                        like.offered_item?.photo_urls[0] ||
                        like.offered_item?.image_url ||
                        like.target_item.photo_urls[0] ||
                        like.target_item.image_url ||
                        ''
                      }
                      alt={like.offered_item?.title || like.target_item.title}
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div className="p-4 flex-1 flex flex-col justify-between gap-4">
                    <div>
                      <div className="text-xs font-mono-tabular text-violet-300">
                        {like.liker_username ? `@${like.liker_username}` : ''}{' '}
                        {like.liker_ || ''}
                      </div>
                      <h3 className="font-display text-base font-bold text-white mt-0.5 truncate">
                        {like.offered_item?.title || 'Offered Swap Item'}
                      </h3>
                      <p className="text-xs text-zinc-400 mt-1 truncate">
                        Wants your: {like.target_item.title}
                      </p>
                    </div>

                    {like.offered_item && (
                      <button
                        type="button"
                        disabled={matchingId === like.swipe_id}
                        onClick={() => void handleSwapBack(like)}
                        className="w-full min-h-[44px] rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <Heart className="w-4 h-4 fill-current" />
                        {matchingId === like.swipe_id ? 'Matching...' : 'Swap Back — Open Chat'}
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  // PROFILE VIEW: Light Background + Darker Purple Curved Header + ONE Overlapping White Card + Create Post + Posted Items
  const locationLabel =
    (user.area && !/^x+$/i.test(user.area.trim()) ? user.area : null) ||
    (myItems[0]?.country ? myItems[0].country.replace(' · ', ', ') : 'Verify to set Area');
  const memberSince = new Date(user.created_at).toLocaleDateString('en-US', {
    month: 'short',
    year: 'numeric',
  });
  const activeFollowUsers = followListTab === 'followers' ? followers : following;

  return (
    <div
      className={`h-full overflow-y-auto pb-24 lg:pb-12 ${
        user.has_gold_profile ? 'bg-[#FFFBEB]' : 'bg-[#F4F3FA]'
      }`}
    >
      {/* HEADER: Full-width Darker Deep Purple Gradient (#190B2E -> #2E1065), Curved Bottom Edge */}
      <header
        className={`w-full rounded-b-[34px] px-4 sm:px-8 pt-5 pb-20 shadow-lg ${
          user.has_gold_profile
            ? 'bg-gradient-to-br from-[#B45309] via-[#D97706] to-[#F59E0B]'
            : 'bg-gradient-to-br from-[#190B2E] via-[#2E1065] to-[#140826]'
        }`}
      >
        <div className="max-w-2xl mx-auto">
          {/* Top Row: Settings Gear Icon (Left) & VIP Badge (only if paid) OR Upgrade trigger (Right) */}
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => setSettingsModalOpen(true)}
              aria-label="Account settings and followers"
              className="w-11 h-11 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center transition-colors cursor-pointer"
            >
              <Settings className="w-5 h-5" />
            </button>

            {user.is_vip ? (
              <button
                type="button"
                onClick={() => setVipPopupOpen(true)}
                aria-label="VIP Active"
                className="min-h-[40px] px-4 rounded-full bg-gradient-to-r from-[#FDE68A] via-[#FBBF24] to-[#F59E0B] hover:brightness-105 text-[#231602] font-extrabold text-xs tracking-wide flex items-center gap-1.5 shadow-md cursor-pointer"
              >
                <Crown className="w-4 h-4 fill-[#231602]/20 shrink-0" />
                <span>VIP</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setVipPopupOpen(true)}
                aria-label="Get VIP"
                className="min-h-[40px] px-4 rounded-full bg-white/15 hover:bg-white/25 border border-white/25 text-white font-bold text-xs tracking-wide flex items-center gap-1.5 shadow-sm cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5 shrink-0" />
                <span>Get VIP</span>
              </button>
            )}
          </div>

          {/* Center Identity Stack */}
          <div className="mt-3 flex flex-col items-center text-center">
            <div className="relative">
              <div className="w-22 h-22 rounded-full bg-white shadow-lg flex items-center justify-center border-4 border-white/30 overflow-hidden">
                {avatarDraft ? (
                  <img
                    src={
                      avatarDraft.choice === 'enhanced'
                        ? avatarDraft.enhancedUrl
                        : avatarDraft.originalUrl
                    }
                    alt={`@${user.username} profile photo`}
                    className="w-full h-full object-cover"
                  />
                ) : user.avatar_url ? (
                  <ItemImage
                    src={user.avatar_url}
                    alt={`@${user.username} profile photo`}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <User className="w-11 h-11 text-[#3B0764]" />
                )}
              </div>

              <label
                aria-label="Upload profile photo"
                className="absolute -bottom-1 -right-1 w-8 h-8 rounded-full bg-violet-600 hover:bg-violet-500 border-2 border-white text-white flex items-center justify-center shadow-md cursor-pointer"
              >
                {avatarSaving ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Camera className="w-3.5 h-3.5" />
                )}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  disabled={avatarSaving}
                  onChange={(e) => void handleAvatarSelect(e)}
                  className="hidden"
                />
              </label>

              {avatarDraft?.choice === 'enhanced' && (
                <span className="absolute -top-1.5 -left-2 px-1.5 py-0.5 rounded-full bg-violet-600 border border-white text-[9px] font-extrabold text-white shadow flex items-center gap-0.5">
                  <Sparkles className="w-2.5 h-2.5" />
                  Enhanced
                </span>
              )}
            </div>

            {/* Avatar Auto-Enhance ON/OFF & Before/After Trigger */}
            <div className="mt-2.5 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                role="switch"
                aria-checked={avatarAutoEnhance}
                onClick={() => setAvatarAutoEnhance((v) => !v)}
                className={`min-h-[28px] px-2.5 rounded-full text-[10px] font-bold flex items-center gap-1 border transition-colors cursor-pointer ${
                  avatarAutoEnhance
                    ? 'bg-violet-600/90 border-violet-300 text-white'
                    : 'bg-white/10 border-white/25 text-white/85'
                }`}
              >
                <Sparkles className="w-3 h-3 shrink-0" />
                <span>Auto-Enhance: {avatarAutoEnhance ? 'ON' : 'OFF'}</span>
              </button>

              {avatarDraft && (
                <button
                  type="button"
                  disabled={avatarSaving}
                  onClick={() => setAvatarModalOpen(true)}
                  className="min-h-[28px] px-2.5 rounded-full bg-white text-[#2E1065] hover:bg-violet-50 text-[10px] font-extrabold flex items-center gap-1 shadow cursor-pointer"
                >
                  <span>✨ Enhance Photo</span>
                </button>
              )}
            </div>

            <div className="mt-3 flex items-center justify-center gap-1.5 flex-wrap">
              <h1 className="font-display text-xl sm:text-2xl font-bold text-white">
                {user.full_name || `@${user.username}`}
              </h1>
              {user.is_vip && (
                <span
                  aria-label="VIP Member"
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-gradient-to-r from-[#FDE68A] via-[#FBBF24] to-[#F59E0B] text-[#231602] text-[10px] font-extrabold tracking-wide shadow-sm shrink-0"
                >
                  <Crown className="w-3 h-3 fill-[#231602]/20 shrink-0" />
                  <span>VIP</span>
                </span>
              )}
            </div>

            <div className="mt-1 text-xs font-medium text-violet-200 flex items-center justify-center gap-1.5">
              <span>SWAP Number</span>
              {user.is_live && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/50 text-[10px] font-extrabold text-emerald-200">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  LIVE
                </span>
              )}
            </div>

            <div className="mt-0.5 font-mono-tabular text-lg sm:text-xl font-extrabold tracking-wide text-white">
              #{user.}
            </div>

            <div className="mt-2.5 inline-flex flex-wrap items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white/15 text-white text-xs font-medium">
              <MapPin className="w-3.5 h-3.5 text-violet-200 shrink-0" />
              <span>{locationLabel}</span>
              <span aria-hidden="true">•</span>
              <span>Member since {memberSince}</span>
            </div>

            {/* Followers / Following + VIP-only Like Count */}
            <button
              type="button"
              onClick={() => setSettingsModalOpen(true)}
              className="mt-2 text-xs font-medium text-violet-100 hover:text-white underline-offset-2 hover:underline cursor-pointer font-mono-tabular"
            >
              {user.followers_count.toLocaleString()} followers ·{' '}
              {user.following_count.toLocaleString()} following
              {user.is_vip && user.likes_count !== null
                ? ` · ${user.likes_count.toLocaleString()} likes`
                : ''}
            </button>

            {user.is_100k_creator && (
              <div className="mt-2 inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-300/25 border border-amber-200/70 text-xs font-bold text-white">
                <Award className="w-3.5 h-3.5 text-amber-200 shrink-0" />
                <span>100K Creator - Gold Profile Unlocked</span>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Main Column */}
      <div className="max-w-2xl mx-auto px-4 sm:px-6 space-y-6">
        {/* Feedback Banners */}
        {actionError && (
          <div className="mt-3 rounded-2xl bg-rose-50 border border-rose-200 px-4 py-3 text-xs font-medium text-rose-700">
            {actionError}
          </div>
        )}
        {vipSuccess && (
          <div className="mt-3 rounded-2xl bg-amber-50 border border-amber-300 px-4 py-3 text-xs font-semibold text-amber-900 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-amber-600 shrink-0" />
            <span>{vipSuccess}</span>
          </div>
        )}
        {usernameSaved && (
          <div className="mt-3 rounded-2xl bg-emerald-50 border border-emerald-200 px-4 py-2.5 text-xs font-medium text-emerald-700">
            Chat Username updated to @{user.username}.
          </div>
        )}

        {/* ONE SINGLE WHITE ROUNDED CARD OVERLAPPING THE DARK PURPLE HEADER */}
        <section className="-mt-11 bg-white rounded-3xl shadow-xl shadow-[#190B2E]/15 border border-violet-100 overflow-hidden divide-y divide-zinc-200/80">
          {/* 1. SWAP Number + Copy */}
          <div className="px-5 py-4 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-[#EDE9FE] text-[#2E1065] flex items-center justify-center shrink-0">
                <Hash className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="text-xs text-zinc-500 font-medium">SWAP Number</div>
                <div className="font-mono-tabular text-base font-bold text-zinc-900 truncate">
                  {user.}
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => void handleCopySwapNumber()}
              className="min-h-[40px] px-4 rounded-xl bg-[#EDE9FE] hover:bg-[#DDD6FE] text-[#2E1065] text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {copiedSwap ? (
                <>
                  <Check className="w-3.5 h-3.5" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy</span>
                </>
              )}
            </button>
          </div>

          {/* 2. Two Columns: Swipes left | Posts */}
          <div className="grid grid-cols-2 divide-x divide-zinc-200/80">
            <div className="px-5 py-4 flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#EDE9FE] text-[#2E1065] flex items-center justify-center shrink-0">
                <Undo2 className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="text-xs text-zinc-500 font-medium">Swipes left</div>
                <div className="font-mono-tabular text-base font-bold text-zinc-900">
                  {user.swipes_remaining}{' '}
                  <span className="text-xs font-normal text-zinc-500">
                    / {user.swipes_limit}
                  </span>
                </div>
              </div>
            </div>

            <div className="px-5 py-4 flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#EDE9FE] text-[#2E1065] flex items-center justify-center shrink-0">
                <ImageIcon className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="text-xs text-zinc-500 font-medium">Active Posts</div>
                <div className="font-mono-tabular text-base font-bold text-zinc-900">
                  {user.posts_count}{' '}
                  <span className="text-xs font-normal text-zinc-500">/ 3</span>
                </div>
              </div>
            </div>
          </div>

          {/* 2B. VIP Membership Section (VIP is the only badge in SWAP) */}
          <div className="px-5 py-4 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3.5 min-w-0">
                <div
                  className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                    user.is_vip
                      ? 'bg-gradient-to-br from-[#FDE68A] via-[#FBBF24] to-[#F59E0B] text-[#231602]'
                      : 'bg-[#EDE9FE] text-[#2E1065]'
                  }`}
                >
                  <Crown className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-xs text-zinc-500 font-medium">VIP</span>
                    {user.is_vip && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-extrabold text-[#231602] bg-amber-300 px-1.5 py-0.5 rounded-full">
                        <Crown className="w-3 h-3 shrink-0" />
                        VIP Active
                      </span>
                    )}
                  </div>
                  <div className="text-xs sm:text-sm font-bold text-zinc-900 mt-0.5">
                    {user.is_vip
                      ? user.vip_until
                        ? `Active until ${new Date(user.vip_until).toLocaleDateString()}`
                        : 'VIP Badge unlocked on your profile & listings'
                      : 'Upgrade for VIP Badge, Gold Profile & 50 Swipes/Day'}
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setVipPopupOpen(true)}
                className={`min-h-[40px] px-4 rounded-xl text-xs font-extrabold whitespace-nowrap shrink-0 cursor-pointer ${
                  user.is_vip
                    ? 'bg-amber-100 hover:bg-amber-200 text-amber-900'
                    : 'bg-gradient-to-r from-[#FDE68A] via-[#FBBF24] to-[#F59E0B] hover:brightness-105 text-[#231602] shadow-sm'
                }`}
              >
                {user.is_vip ? 'Manage VIP' : 'Upgrade to VIP'}
              </button>
            </div>
            <div className="text-[11px] text-zinc-500">
              Gold Profile · 50 Swipes/Day · See Who Likes You · VIP Badge &amp; Crown
            </div>
          </div>

          {/* 3. Google Account (Read-only) */}
          {(user.google_email || user.email) && (
            <div className="px-5 py-4 flex items-center gap-3.5 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-[#EDE9FE] text-[#2E1065] flex items-center justify-center shrink-0">
                <Mail className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="text-xs text-zinc-500 font-medium">Google Account</div>
                <div className="text-xs sm:text-sm font-bold text-zinc-900 truncate mt-0.5">
                  {user.google_email || user.email}
                </div>
              </div>
            </div>
          )}

          <div className="px-5 py-4 space-y-3">
                      <div className="flex items-center justify-between gap-3">
                                    <div className="flex items-center gap-3.5 min-w-0">
                                                    <div className="w-10 h-10 rounded-xl bg-[#EDE9FE] text-[#2E1065] flex items-center justify-center shrink-0">
                                                                      <Pencil className="w-5 h-5" />
                                                                                      </div>
                                                                                                      <div className="min-w-0">
                                                                                                                        <div className="text-xs text-zinc-500 font-medium">Display Name</div>
                                                                                                                                          <div className="text-sm font-bold text-zinc-900 truncate">
                                                                                                                                                              {user.full_name || 'Not set'}
                                                                                                                                                                                </div>
                                                                                                                                                                                                </div>
                                                                                                                                                                                                              </div>
                                                                                                                                                                                                                            <button
                                                                                                                                                                                                                                            type="button"
                                                                                                                                                                                                                                                            onClick={() => setEditingName((v) => !v)}
                                                                                                                                                                                                                                                                            className="min-h-[38px] px-4 rounded-xl bg-[#EDE9FE] hover:bg-[#DDD6FE] text-[#2E1065] text-xs font-bold shrink-0"
                                                                                                                                                                                                                                                                                          >
                                                                                                                                                                                                                                                                                                          {editingName ? 'Cancel' : 'Edit'}
                                                                                                                                                                                                                                                                                                                        </button>
                                                                                                                                                                                                                                                                                                                                    </div>
                                                                                                                                                                                                                                                                                                                                                {editingName && (
                                                                                                                                                                                                                                                                                                                                                              <form onSubmit={(e) => void handleSaveName(e)} className="flex gap-2 pt-1">
                                                                                                                                                                                                                                                                                                                                                                              <input
                                                                                                                                                                                                                                                                                                                                                                                                type="text"
                                                                                                                                                                                                                                                                                                                                                                                                                  maxLength={60}
                                                                                                                                                                                                                                                                                                                                                                                                                                    value={nameInput}
                                                                                                                                                                                                                                                                                                                                                                                                                                                      onChange={(e) => setNameInput(e.target.value)}
                                                                                                                                                                                                                                                                                                                                                                                                                                                                        placeholder="Enter your name"
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          className="flex-1 h-11 px-3.5 rounded-xl bg-zinc-50 border border-zinc-300 text-sm font-medium outline-none"
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          />
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          <button
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            type="submit"
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              className="min-h-[44px] px-5 rounded-xl bg-[#2E1065] hover:bg-[#3B0764] text-white text-xs font-bold"
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              >
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                Save
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                </button>
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              </form>
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          )}
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      {nameSaved && <div className="text-xs font-bold text-emerald-600">Name saved.</div>}
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                </div>
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          {/* 4. Chat Username + Edit */}
          <div className="px-5 py-4 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-[#EDE9FE] text-[#2E1065] flex items-center justify-center shrink-0">
                  <MessageSquare className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs text-zinc-500 font-medium">Chat Username</div>
                  <div className="text-sm font-bold text-zinc-900 truncate">
                    @{user.username}
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setEditingUsername((v) => !v)}
                className="min-h-[38px] px-4 rounded-xl bg-[#EDE9FE] hover:bg-[#DDD6FE] text-[#2E1065] text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
              >
                {editingUsername ? 'Cancel' : 'Edit'}
              </button>
            </div>

            {editingUsername && (
              <form onSubmit={(e) => void handleSaveUsername(e)} className="flex gap-2 pt-1">
                <input
                  type="text"
                  maxLength={20}
                  value={usernameInput}
                  onChange={(e) => setUsernameInput(e.target.value)}
                  placeholder="Enter new username"
                  className="flex-1 h-11 px-3.5 rounded-xl bg-zinc-50 border border-zinc-300 text-sm text-zinc-900 focus:outline-none focus:border-[#2E1065]"
                />
                <button
                  type="submit"
                  className="min-h-[44px] px-5 rounded-xl bg-[#2E1065] hover:bg-[#3B0764] text-white text-xs font-semibold cursor-pointer"
                >
                  Save
                </button>
              </form>
            )}
          </div>
              <div className="pt-3">
                                <div className="text-xs text-zinc-500 font-medium">Country</div>
                                                <form onSubmit={(e) => void handleSaveArea(e)} className="flex gap-2 pt-1">
                                                                  <select
                                                                                      value={areaInput}
                                                                                                          onChange={(e) => { setAreaInput(e.target.value); setAreaSaved(false); }}
                                                                                                                              className="min-w-0 flex-1 px-3.5 py-3 rounded-xl bg-zinc-50 border border-zinc-300 text-sm text-zinc-900 focus:outline-none"
                                                                                                                                                >
                                                                                                                                                                    <option value="">Select country</option>
                                                                                                                                                                                        {['NG','GH','KE','ZA','EG','MA','DZ','TN','ET','TZ','UG','CM','CI','SN','AO','ZM','ZW','MZ','RW','GB','US','CA','AE','SA','QA','IN','PK','BD','PH','ID','DE','FR','ES','IT','NL','AU','BR','MX','JP','KR','CN','TR'].map((code: string) => {
                                                                                                                                                                                                              const name = new Intl.DisplayNames(['en'], { type: 'region' }).of(code) || code;
                                                                                                                                                                                                                                    return <option key={code} value={name}>{name}</option>;
                                                                                                                                                                                                                                                        })}
                                                                                                                                                                                                                                                                          </select>
                                                                                                                                                                                                                                                                                            <button
                                                                                                                                                                                                                                                                                                                type="submit"
                                                                                                                                                                                                                                                                                                                                    disabled={!areaInput || areaInput === user.area}
                                                                                                                                                                                                                                                                                                                                                        className="px-5 rounded-xl bg-[#2E1065] hover:bg-[#3B0764] text-white text-xs font-semibold disabled:opacity-40"
                                                                                                                                                                                                                                                                                                                                                                          >
                                                                                                                                                                                                                                                                                                                                                                                              Save
                                                                                                                                                                                                                                                                                                                                                                                                                </button>
                                                                                                                                                                                                                                                                                                                                                                                                                                </form>
                                                                                                                                                                                                                                                                                                                                                                                                                                                {areaSaved && <p className="pt-2 text-xs text-emerald-600">Country saved.</p>}
                                                                                                                                                                                                                                                                                                                                                                                                                                                              </div>
          {/* 5. Scam Support & Help (Direct Email — No Admin Portal) */}
          <div className="px-5 py-4 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-rose-100 text-rose-700 flex items-center justify-center shrink-0">
                <LifeBuoy className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="text-xs text-zinc-500 font-medium">
                  Scam Support &amp; Help
                </div>
                <div className="text-xs sm:text-sm font-bold text-zinc-900 truncate">
                  {SUPPORT_EMAIL}
                </div>
                <div className="text-[11px] text-zinc-500 truncate">
                  Scammed? Email your Name, SWAP Number, Email &amp; details
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={onOpenSupport}
              className="min-h-[38px] px-4 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer"
            >
              Report / Help
            </button>
          </div>
        </section>

        {/* YOUR POSTED ITEMS + HOLD / UNHOLD + DELETE + 3-POST LIMIT FOREVER */}
        <section className="space-y-3.5 pb-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h2 className="font-display text-lg font-bold text-zinc-900">
                Your Posted Items
              </h2>
              <span className="px-2 py-0.5 rounded-full bg-[#EDE9FE] text-[#2E1065] font-mono-tabular text-[11px] font-bold">
                {user.posts_count} / 3 Active
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowAllItemsModal(true)}
              className="text-xs font-semibold text-[#2E1065] hover:text-[#4C1D95] flex items-center gap-0.5 cursor-pointer"
            >
              <span>See all</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          {itemActionMessage && (
            <div className="rounded-xl bg-[#EDE9FE] border border-violet-300 px-3.5 py-2.5 text-xs font-semibold text-[#2E1065]">
              {itemActionMessage}
            </div>
          )}

          {user.posts_count >= 3 ? (
            <div className="rounded-2xl bg-[#190B2E] border border-violet-500/40 px-4 py-3.5 text-center space-y-1.5 shadow-md">
              <div className="text-xs sm:text-sm font-bold text-white">
                You have 3 active posts. Swap or delete one to post again.
              </div>
              <div className="text-[11px] text-violet-200">
                Active items: {user.posts_count} / 3. Mark all 3 as Swapped to post 3 new items.
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={onOpenPost}
              className="w-full min-h-[52px] px-5 rounded-2xl bg-gradient-to-r from-[#2E1065] via-[#6D28D9] to-[#7C3AED] hover:brightness-110 text-white font-bold text-sm flex items-center justify-center gap-2 shadow-lg shadow-[#2E1065]/25 cursor-pointer"
            >
              <Plus className="w-5 h-5 shrink-0" />
              <span>Create Post ({user.posts_count} / 3)</span>
            </button>
          )}

          {myItems.length === 0 ? (
            <div className="rounded-2xl bg-white border border-violet-100 p-6 text-center shadow-sm">
              <p className="text-sm font-semibold text-zinc-800">
                No posted items yet
              </p>
              <p className="text-xs text-zinc-500 mt-1">
                Tap + Create Post above to add up to 3 photos and start swapping.
              </p>
            </div>
          ) : (
            <div className="flex gap-3.5 overflow-x-auto pb-2 no-scrollbar">
              {myItems.map((item) => {
                const isBusy = itemActionBusyId === item.id;
                const isHeld = Boolean(item.is_held);
                const isSwapped = Boolean(item.is_swapped);
                return (
                  <div
                    key={item.id}
                    onClick={() => setShowAllItemsModal(true)}
                    className={`w-60 sm:w-64 shrink-0 rounded-2xl bg-white border shadow-sm overflow-hidden cursor-pointer hover:shadow-md transition-shadow flex flex-col ${
                      isSwapped
                        ? 'border-emerald-200 opacity-90'
                        : isHeld
                          ? 'border-amber-300'
                          : 'border-zinc-200/80'
                    }`}
                  >
                    <div className="relative aspect-[4/4] bg-zinc-100">
                      <ItemImage
                        src={item.photo_urls[0] || item.image_url || ''}
                        alt={item.title}
                        className={`w-full h-full object-cover ${isHeld || isSwapped ? 'opacity-80' : ''}`}
                      />
                      {isSwapped ? (
                        <SwappedStamp size="md" />
                      ) : isHeld ? (
                        <span className="absolute top-2.5 left-2.5 px-2.5 py-1 rounded-full bg-amber-400 text-[#1A1203] text-[10px] font-extrabold shadow">
                          On Hold
                        </span>
                      ) : null}
                      <span
                        aria-hidden="true"
                        className="absolute top-2.5 right-2.5 w-7 h-7 rounded-full bg-white/90 text-[#2E1065] flex items-center justify-center shadow-sm"
                      >
                        <Heart className="w-4 h-4 fill-[#2E1065]" />
                      </span>
                      <span className="absolute bottom-2 left-2 px-2 py-0.5 rounded-md bg-[#2E1065] text-white text-[10px] font-bold tracking-wider">
                        SWAP
                      </span>
                    </div>
                    <div className="p-3 space-y-2.5 flex-1 flex flex-col justify-between">
                      <div>
                        <div className="text-sm font-bold text-zinc-900 truncate">
                          {item.title}
                        </div>
                        <div className="text-xs text-zinc-500 truncate mt-0.5">
                          {item.condition} · Size {item.size}
                        </div>
                      </div>

                      <div
                        onClick={(e) => e.stopPropagation()}
                        className="flex flex-wrap items-center gap-1.5 pt-1"
                      >
                        {!isSwapped && (
                          <>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleToggleHoldItem(item)}
                              className={`flex-1 min-h-[34px] px-2.5 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50 ${
                                isHeld
                                  ? 'bg-[#2E1065] hover:bg-[#3B0764] text-white'
                                  : 'bg-[#EDE9FE] hover:bg-[#DDD6FE] text-[#2E1065]'
                              }`}
                            >
                              {isHeld ? (
                                <>
                                  <PlayCircle className="w-3.5 h-3.5 shrink-0" />
                                  <span>Unhold</span>
                                </>
                              ) : (
                                <>
                                  <PauseCircle className="w-3.5 h-3.5 shrink-0" />
                                  <span>Hold</span>
                                </>
                              )}
                            </button>

                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => setConfirmSwapItem(item)}
                              className="min-h-[34px] px-2.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                              <span>Swapped</span>
                            </button>
                          </>
                        )}

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => setConfirmDeleteItem(item)}
                          aria-label={`Delete ${item.title}`}
                          className={`min-h-[34px] px-2.5 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50 ${
                            isSwapped ? 'w-full' : ''
                          }`}
                        >
                          <Trash2 className="w-3.5 h-3.5 shrink-0" />
                          <span>Delete</span>
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <LegalLinksMarquee />
        <AboutFounderCard />
      </div>

      {/* ONE SCROLLABLE VIP POPUP CARD */}
      {vipPopupOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Swap VIP Plans and Benefits"
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-3xl bg-white border border-amber-300 p-6 sm:p-7 space-y-6 shadow-2xl">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-[#FDE68A] to-[#F59E0B] text-[#231602] flex items-center justify-center shrink-0">
                  <Crown className="w-6 h-6" />
                </div>
                <div>
                  <h2 className="font-display text-xl font-bold text-zinc-900">
                    {user.is_vip ? 'VIP Active' : 'Swap VIP'}
                  </h2>
                  <p className="text-xs text-zinc-500 mt-0.5">
                    {user.is_vip && user.vip_until
                      ? `Active until ${new Date(user.vip_until).toLocaleDateString()}`
                      : 'Upgrade your SWAP profile and unlock all perks.'}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setVipPopupOpen(false)}
                aria-label="Close VIP popup"
                className="min-h-[40px] px-3 rounded-xl bg-zinc-100 hover:bg-zinc-200 text-xs font-semibold text-zinc-700 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <X className="w-4 h-4" />
                <span>Close</span>
              </button>
            </div>

            {actionError && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-xs text-rose-700">
                {actionError}
              </div>
            )}

            <div className="space-y-3">
              {/* A. VIP WEEKLY - $5/ week */}
              <div className="rounded-2xl bg-[#0A0812] border border-violet-500/40 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold uppercase tracking-wider text-violet-300">
                      VIP Weekly
                    </div>
                    <div className="font-display text-2xl font-extrabold text-white mt-0.5">
                      $3<span className="text-xs font-medium text-zinc-400">/ week</span>
                    </div>
                  </div>
                  <span className="text-[11px] text-zinc-400">$5every week</span>
                </div>
                <button
                  type="button"
                  onClick={() => void handleOpenPaystack('weekly')}
                  className="w-full min-h-[48px] px-5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-bold text-sm flex items-center justify-between transition-colors cursor-pointer"
                >
                  <span>Go VIP Weekly - $5</span>
                  <ExternalLink className="w-4 h-4 shrink-0" />
                </button>
              </div>

              {/* B. VIP MONTHLY - $15 / month */}
              <div className="rounded-2xl bg-[#0A0812] border-2 border-violet-400 p-4 space-y-3 shadow-lg shadow-violet-950/40">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold uppercase tracking-wider text-violet-300">
                        VIP Monthly
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-amber-400 text-[#1A1203] text-[10px] font-extrabold tracking-wide">
                        BEST VALUE
                      </span>
                    </div>
                    <div className="font-display text-2xl font-extrabold text-white mt-0.5">
                      $15 <span className="text-xs font-medium text-zinc-400">/ month</span>
                    </div>
                  </div>
                  <span className="text-[11px] text-emerald-300 font-semibold">$15 every month</span>
                </div>
                <button
                  type="button"
                  onClick={() => void handleOpenPaystack('monthly')}
                  className="w-full min-h-[48px] px-5 rounded-xl bg-gradient-to-r from-[#2E1065] via-[#6D28D9] to-[#7C3AED] hover:brightness-110 text-white font-bold text-sm flex items-center justify-between transition-all shadow-md cursor-pointer"
                >
                  <span>Go VIP Monthly - $15 - Save $5</span>
                  <ExternalLink className="w-4 h-4 shrink-0" />
                </button>
              </div>

              <p className="text-xs text-zinc-500 text-center">
                Use your Google account email ({user.google_email || user.email || 'your email'}) at Paystack checkout. Currency converts to Naira at checkout.
              </p>
            </div>

            {pendingCheckout && (
              <form
                onSubmit={(e) => void handleConfirmPayment(e)}
                className="rounded-2xl bg-[#F6F5FA] border border-violet-200 p-4 space-y-3"
              >
                <div className="text-xs font-medium text-zinc-800">
                  {pendingCheckout.plan === 'weekly'
                    ? 'VIP Weekly ($5) checkout opened in a new tab.'
                    : 'VIP Monthly ($15) checkout opened in a new tab.'}{' '}
                  VIP only unlocks after Paystack confirms your payment. Paste your Paystack receipt reference below (or tap verify if already confirmed).
                </div>
                <input
                  type="text"
                  value={paystackRef}
                  onChange={(e) => setPaystackRef(e.target.value)}
                  placeholder="Enter Paystack receipt reference (e.g. T123456789)"
                  className="w-full h-10 px-3 rounded-xl bg-white border border-zinc-300 text-xs font-mono-tabular text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:border-[#6D28D9]"
                />
                <div className="flex items-center gap-2.5">
                  <button
                    type="submit"
                    disabled={activating}
                    className="flex-1 min-h-[44px] rounded-xl bg-[#2E1065] hover:bg-[#3B0764] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                  >
                    {activating ? 'Verifying Payment...' : 'Verify Payment & Activate VIP'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingCheckout(null)}
                    className="min-h-[44px] px-4 rounded-xl bg-zinc-200 hover:bg-zinc-300 text-xs font-medium text-zinc-700 cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}

            <div className="pt-4 border-t border-zinc-200 space-y-3">
              <h3 className="font-display text-base font-bold text-zinc-900">
                VIP Gives You:
              </h3>
              <ul className="space-y-2.5 text-sm text-zinc-700">
                <li className="flex items-start gap-2">
                  <Crown className="w-4 h-4 text-amber-500 mt-0.5 shrink-0" />
                  <span>
                    <strong className="text-zinc-900">Gold Profile</strong> — Your profile turns gold
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <Check className="w-4 h-4 text-[#6D28D9] mt-0.5 shrink-0" />
                  <span>
                    <strong className="text-zinc-900">50 Swipes Per Day</strong>
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <Heart className="w-4 h-4 text-[#6D28D9] mt-0.5 shrink-0" />
                  <span>
                    <strong className="text-zinc-900">Know Who Likes You</strong> — See who liked your item &amp; like count
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <Crown className="w-4 h-4 text-amber-500 mt-0.5 shrink-0" />
                  <span>
                    <strong className="text-zinc-900">Crown On Your Item</strong> — In Swipe (Home Page), show a crown at the top left of VIP user&apos;s item
                  </span>
                </li>
              </ul>
            </div>
          </div>
        </div>
      )}

      {/* Settings & Followers / Following Modal */}
      {settingsModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Account Settings and Followers"
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md max-h-[85vh] overflow-y-auto rounded-3xl bg-white border border-violet-100 p-6 space-y-5 shadow-2xl">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Users className="w-5 h-5 text-[#2E1065]" />
                <h3 className="font-display text-lg font-bold text-zinc-900">
                  Followers &amp; Following
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSettingsModalOpen(false)}
                className="min-h-[36px] px-3 rounded-xl bg-zinc-100 hover:bg-zinc-200 text-xs font-semibold text-zinc-700 cursor-pointer"
              >
                Close
              </button>
            </div>

            <div className="rounded-2xl bg-[#F6F5FA] p-4 space-y-1 text-xs font-mono-tabular text-zinc-600">
              <div>
                SWAP Number: <strong className="text-zinc-900">{user.}</strong>
              </div>
              {user.is_vip && user.likes_count !== null && (
                <div>
                  VIP Profile Likes:{' '}
                  <strong className="text-[#2E1065]">{user.likes_count.toLocaleString()}</strong>
                </div>
              )}
              {!user.is_100k_creator && (
                <div>Reach 100,000 followers to unlock Gold Profile</div>
              )}
            </div>

            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setFollowListTab('followers')}
                  className={`min-h-[36px] px-3.5 rounded-xl text-xs font-semibold cursor-pointer ${
                    followListTab === 'followers'
                      ? 'bg-[#2E1065] text-white'
                      : 'bg-zinc-100 text-zinc-700'
                  }`}
                >
                  Followers ({user.followers_count.toLocaleString()})
                </button>
                <button
                  type="button"
                  onClick={() => setFollowListTab('following')}
                  className={`min-h-[36px] px-3.5 rounded-xl text-xs font-semibold cursor-pointer ${
                    followListTab === 'following'
                      ? 'bg-[#2E1065] text-white'
                      : 'bg-zinc-100 text-zinc-700'
                  }`}
                >
                  Following ({user.following_count.toLocaleString()})
                </button>
              </div>

              {activeFollowUsers.length === 0 ? (
                <p className="text-xs text-zinc-500">
                  {followListTab === 'followers'
                    ? 'No followers yet.'
                    : 'Not following any traders yet.'}
                </p>
              ) : (
                <div className="space-y-2">
                  {activeFollowUsers.map((person) => (
                    <button
                      key={person.ghost_id}
                      type="button"
                      onClick={() => {
                        setSettingsModalOpen(false);
                        void onSelectUser(person.);
                      }}
                      className="w-full p-3 rounded-xl bg-zinc-50 hover:bg-violet-50 border border-zinc-200 flex items-center justify-between text-left cursor-pointer"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        {person.is_vip && (
                          <Crown className="w-4 h-4 text-amber-500 shrink-0" />
                        )}
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-zinc-900 truncate">
                            @{person.username}
                          </div>
                          <div className="text-[11px] font-mono-tabular text-zinc-500">
                            {person.}
                          </div>
                        </div>
                      </div>
                      <ChevronRight className="w-4 h-4 text-zinc-400 shrink-0" />
                    </button>
                  ))}
                </div>
              )}
            </div>

            {onSignOut && (
              <div className="pt-4 border-t border-zinc-200">
                <button
                  type="button"
                  onClick={() => {
                    setSettingsModalOpen(false);
                    onSignOut();
                  }}
                  className="w-full min-h-[44px] px-4 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
                >
                  <LogOut className="w-4 h-4" />
                  <span>Sign Out</span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* See All Posted Items Modal */}
      {showAllItemsModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="All Your Posted Items"
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="w-full max-w-2xl max-h-[85vh] overflow-y-auto rounded-3xl bg-white border border-violet-100 p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between gap-3">
              <h3 className="font-display text-lg font-bold text-zinc-900">
                Your Posted Items ({myItems.length})
              </h3>
              <button
                type="button"
                onClick={() => setShowAllItemsModal(false)}
                className="min-h-[36px] px-3 rounded-xl bg-zinc-100 hover:bg-zinc-200 text-xs font-semibold text-zinc-700 cursor-pointer"
              >
                Close
              </button>
            </div>

            {myItems.length === 0 ? (
              <p className="text-sm text-zinc-500 py-6 text-center">
                No items posted yet.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {myItems.map((item) => {
                  const isBusy = itemActionBusyId === item.id;
                  const isHeld = Boolean(item.is_held);
                  const isSwapped = Boolean(item.is_swapped);
                  const createdMs = item.created_at
                    ? new Date(item.created_at).getTime()
                    : NaN;
                  const expiresAtMs = Number.isFinite(createdMs)
                    ? createdMs + 15 * 24 * 60 * 60 * 1000
                    : item.expires_at
                      ? new Date(item.expires_at).getTime()
                      : NaN;
                  const daysLeft = Number.isFinite(expiresAtMs)
                    ? Math.max(0, Math.ceil((expiresAtMs - Date.now()) / (24 * 60 * 60 * 1000)))
                    : 15;
                  return (
                    <div
                      key={item.id}
                      className="rounded-2xl border border-zinc-200 overflow-hidden bg-zinc-50 flex flex-col"
                    >
                      <div className="relative aspect-[4/4]">
                        <ItemImage
                          src={item.photo_urls[0] || item.image_url || ''}
                          alt={item.title}
                          className={`w-full h-full object-cover ${isHeld || isSwapped ? 'opacity-80' : ''}`}
                        />
                        {isSwapped ? (
                          <SwappedStamp size="md" />
                        ) : isHeld ? (
                          <span className="absolute top-2.5 left-2.5 px-2.5 py-1 rounded-full bg-amber-400 text-[#1A1203] text-[10px] font-extrabold shadow">
                            On Hold
                          </span>
                        ) : null}
                        <span className="absolute bottom-2 left-2 px-2 py-0.5 rounded-md bg-[#2E1065] text-white text-[10px] font-bold">
                          SWAP
                        </span>
                      </div>
                      <div className="p-3.5 space-y-2.5 flex-1 flex flex-col justify-between">
                        <div>
                          <div className="text-sm font-bold text-zinc-900 truncate">
                            {item.title}
                          </div>
                          <div className="text-xs text-zinc-500 mt-0.5">
                            {item.condition} · Size {item.size} · {item.country}
                          </div>
                          <div className="text-[11px] font-mono-tabular text-[#2E1065] mt-1 font-medium">
                            {isSwapped
                              ? 'Swapped History (does not count toward 3-post limit)'
                              : isHeld
                                ? 'On Hold · Hidden from Swipe & Search'
                                : `Auto-deletes in ${daysLeft}d`}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 pt-1">
                          {!isSwapped && (
                            <>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleToggleHoldItem(item)}
                                className={`flex-1 min-h-[36px] px-2.5 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50 ${
                                  isHeld
                                    ? 'bg-[#2E1065] hover:bg-[#3B0764] text-white'
                                    : 'bg-[#EDE9FE] hover:bg-[#DDD6FE] text-[#2E1065]'
                                }`}
                              >
                                {isHeld ? (
                                  <>
                                    <PlayCircle className="w-3.5 h-3.5 shrink-0" />
                                    <span>Unhold</span>
                                  </>
                                ) : (
                                  <>
                                    <PauseCircle className="w-3.5 h-3.5 shrink-0" />
                                    <span>Hold</span>
                                  </>
                                )}
                              </button>

                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => setConfirmSwapItem(item)}
                                className="min-h-[36px] px-2.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                <span>Mark Swapped</span>
                              </button>
                            </>
                          )}

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => setConfirmDeleteItem(item)}
                            className={`min-h-[36px] px-3 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50 ${
                              isSwapped ? 'w-full' : ''
                            }`}
                          >
                            <Trash2 className="w-3.5 h-3.5 shrink-0" />
                            <span>Delete</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Delete Item Confirmation Dialog */}
      {confirmDeleteItem && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirm item deletion"
          className="fixed inset-0 z-[60] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="w-full max-w-sm rounded-3xl bg-[#111018] border border-violet-500/40 p-6 space-y-4 shadow-2xl text-white">
            <div className="w-11 h-11 rounded-2xl bg-rose-500/15 border border-rose-500/40 text-rose-300 flex items-center justify-center">
              <Trash2 className="w-5 h-5" />
            </div>
            <div className="space-y-1.5">
              <h3 className="font-display text-lg font-bold text-white">
                Delete this item?
              </h3>
              <p className="text-xs text-zinc-400 leading-relaxed">
                &ldquo;{confirmDeleteItem.title}&rdquo; and its photos will be permanently deleted from SWAP.
              </p>
            </div>
            <div className="flex items-center gap-2.5 pt-1">
              <button
                type="button"
                disabled={itemActionBusyId === confirmDeleteItem.id}
                onClick={() => setConfirmDeleteItem(null)}
                className="flex-1 min-h-[44px] rounded-xl bg-white/[0.08] hover:bg-white/[0.14] text-zinc-200 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={itemActionBusyId === confirmDeleteItem.id}
                onClick={() => void handleConfirmDeleteItem()}
                className="flex-1 min-h-[44px] rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
              >
                {itemActionBusyId === confirmDeleteItem.id ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mark Swapped Confirmation Dialog */}
      {confirmSwapItem && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirm mark item as swapped"
          className="fixed inset-0 z-[60] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="w-full max-w-sm rounded-3xl bg-[#111018] border border-violet-500/40 p-6 space-y-4 shadow-2xl text-white">
            <div className="w-11 h-11 rounded-2xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 flex items-center justify-center">
              <CheckCircle2 className="w-5 h-5" />
            </div>
            <div className="space-y-1.5">
              <h3 className="font-display text-lg font-bold text-white">
                Mark as Swapped?
              </h3>
              <p className="text-xs text-zinc-400 leading-relaxed">
                &ldquo;{confirmSwapItem.title}&rdquo; will stay in your Profile as Swapped history, leave Swipe &amp; Search, and free up an active post slot.
              </p>
            </div>
            <div className="flex items-center gap-2.5 pt-1">
              <button
                type="button"
                disabled={itemActionBusyId === confirmSwapItem.id}
                onClick={() => setConfirmSwapItem(null)}
                className="flex-1 min-h-[44px] rounded-xl bg-white/[0.08] hover:bg-white/[0.14] text-zinc-200 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={itemActionBusyId === confirmSwapItem.id}
                onClick={() => void handleConfirmMarkSwapped()}
                className="flex-1 min-h-[44px] rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
              >
                {itemActionBusyId === confirmSwapItem.id ? 'Updating...' : 'Mark Swapped'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Profile Avatar Before / After Photo Check Modal */}
      {avatarModalOpen && avatarDraft && (
        <PhotoEnhanceModal
          title="Profile Avatar Check"
          originalUrl={avatarDraft.originalUrl}
          enhancedUrl={avatarDraft.enhancedUrl}
          initialChoice={avatarDraft.choice}
          busy={avatarSaving}
          onKeepOriginal={() => persistAvatarChoice(avatarDraft, 'original')}
          onUseEnhanced={() => persistAvatarChoice(avatarDraft, 'enhanced')}
          onClose={() => setAvatarModalOpen(false)}
        />
      )}
    </div>
  );
}
