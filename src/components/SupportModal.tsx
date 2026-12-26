import { useState } from 'react';
import {
  Check,
  Copy,
  LifeBuoy,
  Mail,
  ShieldAlert,
  X,
} from 'lucide-react';
import type { GhostUser } from '../types';

export const SUPPORT_EMAIL = 'swapapp.support@gmail.com';

interface SupportModalProps {
  user: GhostUser;
  contextMatchInfo?: string;
  onClose: () => void;
}

export function SupportModal({ user, contextMatchInfo, onClose }: SupportModalProps) {
  const [copied, setCopied] = useState(false);

  const reportBody = [
    `Name: ${user.full_name || user.username}`,
    `SWAP Number: ${user.swap_number}`,
    `Email: ${user.google_email || user.email || '(your Google email)'}`,
    contextMatchInfo ? `Swap / Partner: ${contextMatchInfo}` : '',
    '',
    'What happened:',
    '[Describe the issue clearly, include any chat notes or meetup details]',
  ]
    .filter((line, idx, arr) => line !== '' || (idx > 0 && arr[idx - 1] !== ''))
    .join('\n');

  const mailtoHref = `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(
    `SWAP Scam Report - ${user.swap_number}`,
  )}&body=${encodeURIComponent(reportBody)}`;

  async function handleCopyReport() {
    try {
      await navigator.clipboard.writeText(`To: ${SUPPORT_EMAIL}\n\n${reportBody}`);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Scam Support and Help"
      className="fixed inset-0 z-[60] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-3xl bg-[#111018] border border-violet-500/35 p-6 space-y-5 shadow-2xl text-white">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-rose-500/20 border border-rose-400/40 text-rose-300 flex items-center justify-center shrink-0">
              <LifeBuoy className="w-6 h-6" />
            </div>
            <div>
              <h2 className="font-display text-lg font-bold text-white">
                Scam Report &amp; Support
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                Direct email support · No admin portal inside the app
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close support dialog"
            className="w-9 h-9 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-zinc-300 flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="rounded-2xl bg-[#190B2E] border border-violet-400/40 p-4 space-y-2">
          <div className="text-[11px] font-bold uppercase tracking-wider text-violet-200">
            Support Email
          </div>
          <div className="font-mono-tabular text-base sm:text-lg font-extrabold text-white break-all">
            {SUPPORT_EMAIL}
          </div>
          <p className="text-xs text-violet-100/90 leading-relaxed">
            If you get scammed, send an email to{' '}
            <strong className="text-white">{SUPPORT_EMAIL}</strong> with your{' '}
            <strong className="text-white">Name, SWAP Number, Email, and what happened</strong>.
          </p>
        </div>

        <div className="rounded-2xl bg-[#09080E] border border-white/[0.08] p-4 space-y-2.5 text-xs text-zinc-300 leading-relaxed">
          <div className="flex items-center gap-2 font-bold text-amber-300">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            <span>How Scam Bans Work</span>
          </div>
          <p>
            If a user scams you, email support with their{' '}
            <strong className="text-white">Name, SWAP Number, and what happened</strong>. Support can review the report and ban the scammer&apos;s device from SWAP.
          </p>
        </div>

        <div className="rounded-2xl bg-[#09080E] border border-white/[0.08] p-3.5 space-y-1.5">
          <div className="text-[11px] font-semibold text-zinc-400">
            Your Pre-Filled Report Template:
          </div>
          <pre className="text-xs text-zinc-200 whitespace-pre-wrap font-sans leading-relaxed">
            {reportBody}
          </pre>
        </div>

        <div className="flex flex-col sm:flex-row gap-2.5">
          <a
            href={mailtoHref}
            className="flex-1 min-h-[46px] px-4 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold flex items-center justify-center gap-2 shadow-lg shadow-violet-950/40"
          >
            <Mail className="w-4 h-4 shrink-0" />
            <span>Email {SUPPORT_EMAIL}</span>
          </a>

          <button
            type="button"
            onClick={() => void handleCopyReport()}
            className="min-h-[46px] px-4 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
          >
            {copied ? (
              <>
                <Check className="w-4 h-4 text-emerald-300" />
                <span>Copied Template</span>
              </>
            ) : (
              <>
                <Copy className="w-4 h-4" />
                <span>Copy Report</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
