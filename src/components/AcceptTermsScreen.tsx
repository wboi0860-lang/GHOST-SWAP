import { useState } from 'react';
import { AlertCircle, ExternalLink, FileText, Loader2, ShieldCheck } from 'lucide-react';
import { acceptTerms } from '../lib/api';
import type { GhostUser } from '../types';

const TERMS_URL = 'https://sites.google.com/view/swap-termsandconditions-/home';
const PRIVACY_URL = 'https://sites.google.com/view/swapprivacypolicy/home';

interface AcceptTermsScreenProps {
  onAccepted: (updatedUser: GhostUser) => void;
}

export function AcceptTermsScreen({ onAccepted }: AcceptTermsScreenProps) {
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function handleAccept() {
    if (submitting) return;
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const updatedUser = await acceptTerms();
      onAccepted(updatedUser);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Could not save your acceptance. Please try again.',
      );
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-[100svh] w-screen bg-[#06030C] text-[#F4F3F8] flex items-center justify-center p-4 sm:p-6 overflow-y-auto relative">
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 bg-[radial-gradient(circle_at_50%_20%,rgba(124,58,237,0.18),transparent_60%)]"
      />

      <div className="relative z-10 w-full max-w-md rounded-3xl bg-[#0D0A17] border border-violet-500/25 p-7 sm:p-9 shadow-2xl space-y-6">
        <div className="flex flex-col items-center text-center space-y-3">
          <div className="w-14 h-14 rounded-2xl bg-violet-600/20 border border-violet-400/35 text-violet-300 flex items-center justify-center">
            <FileText className="w-7 h-7" />
          </div>

          <h1 className="font-display text-2xl font-bold text-white">
            Accept Terms and Conditions
          </h1>

          <p className="text-sm text-zinc-400 leading-relaxed">
            Before using SWAP, please review and accept our Terms and Conditions and Privacy Policy.
          </p>
        </div>

        <div className="space-y-2.5">
          <a
            href={TERMS_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full min-h-[48px] px-4 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.1] text-white text-sm font-semibold flex items-center justify-between gap-3 transition-colors"
          >
            <span className="flex items-center gap-2.5">
              <FileText className="w-4 h-4 text-violet-300 shrink-0" />
              <span>Terms and Conditions</span>
            </span>
            <ExternalLink className="w-4 h-4 text-zinc-400 shrink-0" />
          </a>

          <a
            href={PRIVACY_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full min-h-[48px] px-4 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.1] text-white text-sm font-semibold flex items-center justify-between gap-3 transition-colors"
          >
            <span className="flex items-center gap-2.5">
              <ShieldCheck className="w-4 h-4 text-violet-300 shrink-0" />
              <span>Privacy Policy</span>
            </span>
            <ExternalLink className="w-4 h-4 text-zinc-400 shrink-0" />
          </a>
        </div>

        {errorMsg && (
          <div
            role="alert"
            className="rounded-xl bg-rose-950/75 border border-rose-500/45 px-4 py-3 text-sm text-rose-100 flex items-start gap-2.5"
          >
            <AlertCircle className="w-4 h-4 text-rose-300 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        <button
          type="button"
          disabled={submitting}
          onClick={() => void handleAccept()}
          className="w-full min-h-[52px] px-6 py-3 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-60 text-white text-sm font-bold inline-flex items-center justify-center gap-2 shadow-lg transition-colors cursor-pointer"
        >
          {submitting ? (
            <>
              <Loader2 className="w-5 h-5 animate-spin" />
              <span>Saving...</span>
            </>
          ) : (
            <span>Accept &amp; Continue</span>
          )}
        </button>
      </div>
    </div>
  );
}
