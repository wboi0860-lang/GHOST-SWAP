import { useEffect } from 'react';
import { motion } from 'motion/react';
import { ArrowLeftRight, MessageSquare } from 'lucide-react';
import type { MatchView } from '../types';
import { ItemImage } from './ItemImage';

interface MatchCelebrationModalProps {
  match: MatchView;
  onOpenChat: (matchId: string) => void;
}

export function MatchCelebrationModal({
  match,
  onOpenChat,
}: MatchCelebrationModalProps) {
  // Automatically transition into the Swap Chat after 2.6 seconds if user doesn't tap earlier
  useEffect(() => {
    const timer = setTimeout(() => {
      onOpenChat(match.id);
    }, 2600);
    return () => clearTimeout(timer);
  }, [match.id, onOpenChat]);

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 bg-[#07070A]/95 backdrop-blur-md flex items-center justify-center p-6"
    >
      <motion.div
        initial={{ scale: 0.92, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ duration: 0.25 }}
        className="w-full max-w-lg text-center space-y-6"
      >
        <div className="space-y-2">
          <p className="text-xs font-mono-tabular tracking-widest text-violet-300">
            MUTUAL LIKE · @{match.partner_username} · {match.partner_swap_number}
          </p>
          <h1 className="font-display text-4xl sm:text-5xl font-extrabold text-white tracking-tight">
            IT&apos;S A SWAP!
          </h1>
          <p className="text-sm text-zinc-300">
            Opening your private Swap Chat automatically...
          </p>
        </div>

        {/* Your Item <-> Their Item Side by Side */}
        <div className="flex items-center justify-center gap-4">
          <div className="w-36 sm:w-44 space-y-2">
            <div className="aspect-[3/4] rounded-2xl overflow-hidden border border-blue-500/40 bg-[#12111A]">
              <ItemImage
                src={match.my_item.photo_urls[0] || ''}
                alt={match.my_item.title}
                className="w-full h-full object-cover"
              />
            </div>
            <div className="text-xs font-medium text-blue-300 truncate">
              Your item: {match.my_item.title}
            </div>
          </div>

          <div className="w-11 h-11 rounded-full bg-violet-600/20 border border-violet-500/50 flex items-center justify-center text-violet-300 shrink-0">
            <ArrowLeftRight className="w-5 h-5" />
          </div>

          <div className="w-36 sm:w-44 space-y-2">
            <div className="aspect-[3/4] rounded-2xl overflow-hidden border border-violet-500/40 bg-[#12111A]">
              <ItemImage
                src={match.partner_item.photo_urls[0] || ''}
                alt={match.partner_item.title}
                className="w-full h-full object-cover"
              />
            </div>
            <div className="text-xs font-medium text-violet-300 truncate">
              Their item: {match.partner_item.title}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => onOpenChat(match.id)}
          className="w-full max-w-xs mx-auto min-h-[48px] rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
        >
          <MessageSquare className="w-4 h-4" />
          Open Swap Chat Now
        </button>
      </motion.div>
    </motion.div>
  );
}
