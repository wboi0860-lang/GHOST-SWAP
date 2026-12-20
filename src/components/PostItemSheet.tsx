import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { ImagePlus, Loader2, Sparkles, Trash2, X } from 'lucide-react';
import { postSwapItem, uploadPhotoToR2 } from '../lib/api';
import { enhancePhotoFile } from '../lib/photoEnhancer';
import {
  ITEM_CATEGORIES,
  ITEM_CONDITIONS,
  type GhostUser,
  type ItemCategory,
  type ItemCondition,
  type SwapItem,
} from '../types';
import { ItemImage } from './ItemImage';
import { PhotoEnhanceModal } from './PhotoEnhanceModal';

interface PostItemSheetProps {
  user: GhostUser;
  onClose: () => void;
  onPosted: (item: SwapItem, user: GhostUser) => void;
  onOpenVip: () => void;
}

interface PhotoDraft {
  id: string;
  originalFile: File;
  originalUrl: string;
  enhancedFile: File;
  enhancedUrl: string;
  choice: 'original' | 'enhanced';
}

export function PostItemSheet({
  user,
  onClose,
  onPosted,
  onOpenVip,
}: PostItemSheetProps) {
  const [photoDrafts, setPhotoDrafts] = useState<PhotoDraft[]>([]);
  const [autoEnhance, setAutoEnhance] = useState(true);
  const [inspectingId, setInspectingId] = useState<string | null>(null);
  const [processingPhotos, setProcessingPhotos] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<ItemCategory>('Clothes');
  const [size, setSize] = useState('');
  const [condition, setCondition] = useState<ItemCondition>('Barely Used');
  const [description, setDescription] = useState('');
  const [country, setCountry] = useState('');

  const draftsRef = useRef<PhotoDraft[]>([]);
  draftsRef.current = photoDrafts;

  useEffect(() => {
    return () => {
      for (const draft of draftsRef.current) {
        URL.revokeObjectURL(draft.originalUrl);
        URL.revokeObjectURL(draft.enhancedUrl);
      }
    };
  }, []);

  const atPostLimit = user.posts_count >= 3;
  const inspectingDraft = photoDrafts.find((d) => d.id === inspectingId) ?? null;

  function handleToggleAutoEnhance() {
    setAutoEnhance((prev) => {
      const next = !prev;
      setPhotoDrafts((current) =>
        current.map((d) => ({ ...d, choice: next ? 'enhanced' : 'original' })),
      );
      return next;
    });
  }

  async function handleFileSelect(e: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;

    const remainingSlots = 3 - photoDrafts.length;
    if (remainingSlots <= 0 || files.length > remainingSlots) {
      setError('Max 3 pics per post');
      if (remainingSlots <= 0) {
        e.target.value = '';
        return;
      }
    } else {
      setError(null);
    }

    const toProcess = files.slice(0, remainingSlots);
    setProcessingPhotos(true);

    try {
      const nextDrafts: PhotoDraft[] = [];
      for (const file of toProcess) {
        const pair = await enhancePhotoFile(file);
        nextDrafts.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          originalFile: pair.originalFile,
          originalUrl: pair.originalUrl,
          enhancedFile: pair.enhancedFile,
          enhancedUrl: pair.enhancedUrl,
          choice: autoEnhance ? 'enhanced' : 'original',
        });
      }
      setPhotoDrafts((prev) => [...prev, ...nextDrafts].slice(0, 3));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Photo processing failed.');
    } finally {
      setProcessingPhotos(false);
      e.target.value = '';
    }
  }

  function handleRemoveDraft(id: string) {
    setError(null);
    setPhotoDrafts((prev) => {
      const target = prev.find((d) => d.id === id);
      if (target) {
        URL.revokeObjectURL(target.originalUrl);
        URL.revokeObjectURL(target.enhancedUrl);
      }
      return prev.filter((d) => d.id !== id);
    });
    if (inspectingId === id) {
      setInspectingId(null);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (atPostLimit) return;
    if (photoDrafts.length === 0) {
      setError('Upload 1 to 3 photos first.');
      return;
    }

    setError(null);
    setSubmitting(true);
    try {
      const uploadedUrls: string[] = [];
      for (const draft of photoDrafts) {
        const fileToUpload =
          draft.choice === 'enhanced' ? draft.enhancedFile : draft.originalFile;
        const res = await uploadPhotoToR2(fileToUpload, 'item');
        uploadedUrls.push(res.publicUrl);
      }

      const result = await postSwapItem({
        title,
        category,
        size,
        condition,
        description,
        photo_urls: uploadedUrls,
        country,
      });
      onPosted(result.item, result.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not post item.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full sm:max-w-xl max-h-[92vh] bg-[#111018] border border-white/[0.1] rounded-t-3xl sm:rounded-3xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.08] shrink-0">
          <div>
            <h2 className="font-display text-xl font-bold text-white">
              Post Item for Swap
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Swap only — max 3 pics per post (first pic is your cover photo)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close post item form"
            className="w-10 h-10 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] text-zinc-300 flex items-center justify-center cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        {atPostLimit ? (
          <div className="p-6 text-center space-y-4">
            <h3 className="font-display text-xl font-bold text-white">
              3 Active Post Limit Reached (3 / 3)
            </h3>
            <p className="text-sm font-medium text-violet-200">
              You have 3 active posts. Swap or delete one to post again.
            </p>
            <p className="text-xs text-zinc-400">
              Once all 3 are marked as Swapped, you can post 3 new items while keeping your Swapped history in Profile.
            </p>
            <button
              type="button"
              onClick={onClose}
              className="w-full min-h-[46px] rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold text-sm cursor-pointer"
            >
              Manage Items in Profile
            </button>
          </div>
        ) : (
          <form onSubmit={(e) => void handleSubmit(e)} className="p-5 space-y-4 overflow-y-auto">
            {error && (
              <div className="rounded-xl bg-rose-950/75 border border-rose-500/50 px-4 py-2.5 text-xs font-semibold text-rose-200">
                {error}
              </div>
            )}

            {/* Auto-Enhance ON/OFF Toggle + 1-3 Photos Grid */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-medium text-zinc-200">
                  Photos (Max 3 pics · {photoDrafts.length} / 3)
                </span>

                <button
                  type="button"
                  role="switch"
                  aria-checked={autoEnhance}
                  onClick={handleToggleAutoEnhance}
                  className={`min-h-[32px] px-3 rounded-full text-[11px] font-bold flex items-center gap-1.5 border transition-colors cursor-pointer ${
                    autoEnhance
                      ? 'bg-violet-600 border-violet-400 text-white shadow-sm'
                      : 'bg-[#07070A] border-white/[0.15] text-zinc-300'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5 shrink-0" />
                  <span>Auto-Enhance: {autoEnhance ? 'ON' : 'OFF'}</span>
                </button>
              </div>

              <div className="grid grid-cols-3 gap-3">
                {photoDrafts.map((draft, idx) => {
                  const previewUrl =
                    draft.choice === 'enhanced' ? draft.enhancedUrl : draft.originalUrl;
                  return (
                    <div key={draft.id} className="space-y-1.5">
                      <div className="relative aspect-[3/4] rounded-xl overflow-hidden border border-white/[0.1] bg-[#07070A]">
                        <ItemImage
                          src={previewUrl}
                          alt={`Item photo ${idx + 1}`}
                          className="w-full h-full object-cover"
                        />

                        {idx === 0 && (
                          <span className="absolute bottom-1.5 left-1.5 px-2 py-0.5 rounded-md bg-violet-600 text-white text-[10px] font-bold shadow">
                            Cover
                          </span>
                        )}

                        {draft.choice === 'enhanced' && (
                          <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-md bg-violet-600/95 border border-violet-300/60 text-white text-[10px] font-bold shadow flex items-center gap-0.5">
                            <Sparkles className="w-2.5 h-2.5" />
                            Enhanced
                          </span>
                        )}

                        <button
                          type="button"
                          onClick={() => handleRemoveDraft(draft.id)}
                          aria-label={`Remove photo ${idx + 1}`}
                          className="absolute top-1.5 right-1.5 w-7 h-7 rounded-lg bg-black/75 text-white flex items-center justify-center hover:bg-rose-600 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => setInspectingId(draft.id)}
                        className="w-full min-h-[32px] px-2 rounded-lg bg-violet-600/20 hover:bg-violet-600/35 border border-violet-400/40 text-violet-200 text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <span>✨ Enhance Photo</span>
                      </button>
                    </div>
                  );
                })}

                {photoDrafts.length < 3 ? (
                  <label className="aspect-[3/4] rounded-xl border border-dashed border-violet-500/40 hover:border-violet-400 bg-[#0B0A10] flex flex-col items-center justify-center gap-2 text-xs text-zinc-300 cursor-pointer transition-colors">
                    {processingPhotos ? (
                      <>
                        <Loader2 className="w-5 h-5 animate-spin text-violet-400" />
                        <span className="text-[11px]">Enhancing...</span>
                      </>
                    ) : (
                      <>
                        <ImagePlus className="w-5 h-5 text-violet-400" />
                        <span>Add Photo</span>
                      </>
                    )}
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      multiple
                      disabled={processingPhotos || submitting}
                      onChange={(e) => void handleFileSelect(e)}
                      className="hidden"
                    />
                  </label>
                ) : (
                  <button
                    type="button"
                    onClick={() => setError('Max 3 pics per post')}
                    className="col-span-3 min-h-[36px] rounded-xl border border-dashed border-white/[0.14] text-xs font-medium text-zinc-400 hover:text-zinc-200 flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <ImagePlus className="w-4 h-4" />
                    <span>+ Add another photo (Max 3 pics per post)</span>
                  </button>
                )}
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                Title
              </label>
              <input
                type="text"
                required
                maxLength={80}
                placeholder="e.g. Vintage Leather Moto Jacket"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full h-11 px-3.5 rounded-xl bg-[#07070A] border border-white/[0.1] text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-violet-500"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                  Category
                </label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as ItemCategory)}
                  className="w-full h-11 px-3 rounded-xl bg-[#07070A] border border-white/[0.1] text-sm text-white focus:outline-none focus:border-violet-500"
                >
                  {ITEM_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                  Size
                </label>
                <input
                  type="text"
                  required
                  maxLength={30}
                  placeholder="e.g. M, US 9, 40mm"
                  value={size}
                  onChange={(e) => setSize(e.target.value)}
                  className="w-full h-11 px-3.5 rounded-xl bg-[#07070A] border border-white/[0.1] text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-violet-500"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                Condition
              </label>
              <div className="grid grid-cols-3 gap-2">
                {ITEM_CONDITIONS.map((cond) => (
                  <button
                    key={cond}
                    type="button"
                    onClick={() => setCondition(cond)}
                    className={`min-h-[42px] rounded-xl text-xs font-medium border transition-colors cursor-pointer ${
                      condition === cond
                        ? 'bg-violet-600 border-violet-500 text-white'
                        : 'bg-[#07070A] border-white/[0.1] text-zinc-300 hover:border-white/25'
                    }`}
                  >
                    {cond}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                One-Line Description
              </label>
              <input
                type="text"
                required
                maxLength={140}
                placeholder="Clean condition, original box included, looking for tech or outerwear."
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="w-full h-11 px-3.5 rounded-xl bg-[#07070A] border border-white/[0.1] text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-violet-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                Country / City
              </label>
              <input
                type="text"
                required
                maxLength={60}
                placeholder="e.g. United States · New York"
                value={country}
                onChange={(e) => setCountry(e.target.value)}
                className="w-full h-11 px-3.5 rounded-xl bg-[#07070A] border border-white/[0.1] text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-violet-500"
              />
            </div>

            <button
              type="submit"
              disabled={submitting || processingPhotos || photoDrafts.length === 0}
              className="w-full min-h-[48px] rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white font-semibold text-sm transition-colors cursor-pointer"
            >
              {submitting ? 'Posting to Global Deck...' : 'POST TO GLOBAL DECK'}
            </button>
          </form>
        )}
      </div>

      {inspectingDraft && (
        <PhotoEnhanceModal
          title="Before / After Photo Check"
          originalUrl={inspectingDraft.originalUrl}
          enhancedUrl={inspectingDraft.enhancedUrl}
          initialChoice={inspectingDraft.choice}
          onKeepOriginal={() => {
            setPhotoDrafts((prev) =>
              prev.map((d) =>
                d.id === inspectingDraft.id ? { ...d, choice: 'original' } : d,
              ),
            );
            setInspectingId(null);
          }}
          onUseEnhanced={() => {
            setPhotoDrafts((prev) =>
              prev.map((d) =>
                d.id === inspectingDraft.id ? { ...d, choice: 'enhanced' } : d,
              ),
            );
            setInspectingId(null);
          }}
          onClose={() => setInspectingId(null)}
        />
      )}
    </div>
  );
}
