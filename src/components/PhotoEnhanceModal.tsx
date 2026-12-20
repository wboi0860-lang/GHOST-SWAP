import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { MoveHorizontal, Sparkles, X } from 'lucide-react';

interface PhotoEnhanceModalProps {
  title?: string;
  subtitle?: string;
  originalUrl: string;
  enhancedUrl: string;
  initialChoice?: 'original' | 'enhanced';
  busy?: boolean;
  onKeepOriginal: () => void | Promise<void>;
  onUseEnhanced: () => void | Promise<void>;
  onClose: () => void;
}

export function PhotoEnhanceModal({
  title = 'Enhance Photo',
  subtitle = 'Drag the split line left or right to compare Before & Enhanced',
  originalUrl,
  enhancedUrl,
  busy = false,
  onKeepOriginal,
  onUseEnhanced,
  onClose,
}: PhotoEnhanceModalProps) {
  // splitPercent = percentage of image width showing BEFORE (Left = BEFORE, Right = ENHANCED)
  const [splitPercent, setSplitPercent] = useState(50);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);

  function updateSplitFromClientX(clientX: number) {
    const el = stageRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = Math.min(100, Math.max(0, ((clientX - rect.left) / rect.width) * 100));
    setSplitPercent(Math.round(pct * 10) / 10);
  }

  function handlePointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    draggingRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    updateSplitFromClientX(e.clientX);
  }

  function handlePointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    if (!draggingRef.current) return;
    updateSplitFromClientX(e.clientX);
  }

  function handlePointerUp(e: ReactPointerEvent<HTMLDivElement>) {
    draggingRef.current = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  }

  const viewingBeforeOnly = splitPercent >= 98;
  const viewingAfterOnly = splitPercent <= 2;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Before and After Photo Enhancer"
      className="fixed inset-0 z-[60] bg-black/85 backdrop-blur-md flex items-center justify-center p-3 sm:p-5"
    >
      <div className="w-full max-w-lg rounded-3xl bg-[#111018] border border-violet-500/35 overflow-hidden flex flex-col max-h-[94vh] shadow-2xl">
        {/* Top Bar */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-white/[0.08] flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-violet-400 shrink-0" />
              <h3 className="font-display text-base sm:text-lg font-bold text-white truncate">
                {title}
              </h3>
            </div>
            <p className="text-[11px] sm:text-xs text-zinc-400 truncate mt-0.5">
              {subtitle}
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Close photo enhancer"
            className="w-9 h-9 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-zinc-300 flex items-center justify-center shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-5 space-y-3.5 overflow-y-auto">
          {/* 2 Instant Switch Buttons at Top: [Before] [After] */}
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => setSplitPercent(100)}
              className={`min-h-[42px] rounded-xl text-xs sm:text-sm font-bold border transition-colors cursor-pointer ${
                viewingBeforeOnly
                  ? 'bg-violet-600 border-violet-400 text-white shadow-md shadow-violet-950/50'
                  : 'bg-[#07070A] border-white/[0.12] text-zinc-200 hover:border-violet-400/50'
              }`}
            >
              Before
            </button>
            <button
              type="button"
              onClick={() => setSplitPercent(0)}
              className={`min-h-[42px] rounded-xl text-xs sm:text-sm font-bold border transition-colors cursor-pointer ${
                viewingAfterOnly
                  ? 'bg-violet-600 border-violet-400 text-white shadow-md shadow-violet-950/50'
                  : 'bg-[#07070A] border-white/[0.12] text-zinc-200 hover:border-violet-400/50'
              }`}
            >
              After
            </button>
          </div>

          {/* Interactive Split-Screen Image Area (Left = BEFORE, Right = ENHANCED) */}
          <div
            ref={stageRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            className="relative w-full aspect-[4/5] max-h-[52vh] rounded-2xl overflow-hidden bg-[#07070A] border border-white/[0.12] select-none touch-none cursor-ew-resize"
          >
            {/* Right Layer: ENHANCED */}
            <img
              src={enhancedUrl}
              alt="Enhanced version"
              draggable={false}
              className="absolute inset-0 w-full h-full object-cover pointer-events-none select-none"
            />

            {/* Left Clipped Layer: BEFORE (Original) */}
            <div
              style={{ clipPath: `inset(0 ${100 - splitPercent}% 0 0)` }}
              className="absolute inset-0 pointer-events-none"
            >
              <img
                src={originalUrl}
                alt="Original version"
                draggable={false}
                className="w-full h-full object-cover pointer-events-none select-none"
              />
            </div>

            {/* Labels on Photo: "BEFORE" on original, "ENHANCED" on enhanced version */}
            {splitPercent > 8 && (
              <span className="absolute top-3 left-3 z-20 px-2.5 py-1 rounded-lg bg-black/75 border border-white/20 text-[11px] font-extrabold tracking-wider text-white pointer-events-none">
                BEFORE
              </span>
            )}
            {splitPercent < 92 && (
              <span className="absolute top-3 right-3 z-20 px-2.5 py-1 rounded-lg bg-violet-600/90 border border-violet-300/60 text-[11px] font-extrabold tracking-wider text-white pointer-events-none flex items-center gap-1">
                <Sparkles className="w-3 h-3" />
                ENHANCED
              </span>
            )}

            {/* Draggable Vertical Line & Handle in Middle */}
            <div
              style={{ left: `${splitPercent}%` }}
              className="absolute inset-y-0 -translate-x-1/2 z-30 pointer-events-none flex items-center justify-center"
            >
              <div className="w-0.5 h-full bg-white shadow-[0_0_10px_rgba(0,0,0,0.85)]" />
              <div className="absolute w-10 h-10 rounded-full bg-violet-600 border-2 border-white text-white shadow-xl flex items-center justify-center">
                <MoveHorizontal className="w-5 h-5" />
              </div>
            </div>
          </div>

          {/* Explicit Slider Below Photo: Drag left = Before (Original), Drag right = After (Enhanced) */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-semibold text-zinc-400">
              <span>← Drag left: Before (Original)</span>
              <button
                type="button"
                onClick={() => setSplitPercent(50)}
                className="text-violet-300 hover:text-white cursor-pointer"
              >
                50 / 50 Split
              </button>
              <span>Drag right: After (Enhanced) →</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={Math.round(100 - splitPercent)}
              onChange={(e) => setSplitPercent(100 - Number(e.target.value))}
              aria-label="Compare Before Original and After Enhanced"
              className="w-full accent-violet-500 cursor-pointer"
            />
          </div>

          {/* Below Photo: [Keep Original] [Use Enhanced] */}
          <div className="grid grid-cols-2 gap-3 pt-1">
            <button
              type="button"
              disabled={busy}
              onClick={() => void onKeepOriginal()}
              className="min-h-[48px] rounded-xl bg-[#1A1826] hover:bg-[#242136] border border-white/[0.12] disabled:opacity-50 text-white text-xs sm:text-sm font-bold cursor-pointer"
            >
              {busy ? 'Saving...' : 'Keep Original'}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void onUseEnhanced()}
              className="min-h-[48px] rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 shadow-lg shadow-violet-950/50 cursor-pointer"
            >
              <Sparkles className="w-4 h-4 shrink-0" />
              <span>{busy ? 'Saving...' : 'Use Enhanced'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
