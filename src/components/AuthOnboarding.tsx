import { useEffect, useRef, useState } from 'react';
import { AlertCircle, Loader2 } from 'lucide-react';
import { completeGoogleSignIn } from '../lib/api';
import { getDeviceFingerprintId } from '../lib/fingerprint';
import { getBrowserSupabaseClient, signOutSupabaseGoogle } from '../lib/supabaseClient';
import { BannedDeviceScreen } from './BannedDeviceScreen';
import type { GhostUser } from '../types';

function isBannedMessage(message: string | null): boolean {
  if (!message) return false;
  const lower = message.toLowerCase();
  return lower.includes('has been banned') || lower.includes('device is banned');
}

const SWAP_LOGO_SRC = '/logo-swap.png';

export function SplashScreen({ exiting = false }: { exiting?: boolean }) {
  const [imgError, setImgError] = useState(false);

  return (
    <div
      className={`fixed inset-0 z-50 min-h-[100svh] w-screen bg-[#0A0618] text-[#F4F3F8] flex flex-col items-center justify-between px-6 py-10 overflow-hidden transition-opacity duration-500 ${
        exiting ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
      aria-label="Loading SWAP"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_46%,rgba(124,58,237,0.26),transparent_60%)]"
      />

      <div className="h-4" aria-hidden="true" />

      <div className="relative z-10 w-full max-w-md flex flex-col items-center justify-center text-center">
        {!imgError ? (
          <img
            src={SWAP_LOGO_SRC}
            alt="SWAP"
            referrerPolicy="no-referrer"
            onError={() => setImgError(true)}
            className="w-full max-w-[300px] sm:max-w-[360px] aspect-video object-contain rounded-2xl select-none animate-swap-logo"
          />
        ) : (
          <div className="font-display text-5xl font-extrabold tracking-tight text-violet-300 animate-swap-logo">
            SWAP
          </div>
        )}
      </div>

      <div className="relative z-10 flex flex-col items-center gap-5 w-full">
        <div
          className="w-[180px] h-[3px] rounded-full bg-white/10 overflow-hidden"
          role="progressbar"
          aria-label="Loading SWAP"
        >
          <div className="h-full rounded-full bg-gradient-to-r from-violet-500 via-fuchsia-400 to-violet-300 animate-swap-bar" />
        </div>

        <div className="text-[11px] font-semibold uppercase tracking-[0.38em] text-zinc-500/75 select-none">
          FYNITE
        </div>
      </div>
    </div>
  );
}

function GoogleIcon() {
  return (
    <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
      />
      <path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
      />
    </svg>
  );
}

interface AuthOnboardingProps {
  onAuthenticated: (user: GhostUser, notice?: string) => void;
  initialError?: string | null;
}

export function AuthOnboarding({ onAuthenticated, initialError = null }: AuthOnboardingProps) {
  const [logoError, setLogoError] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [checkingCallback, setCheckingCallback] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(initialError);
  const handledRef = useRef(false);

  useEffect(() => {
    setErrorMsg(initialError);
  }, [initialError]);

  useEffect(() => {
    let active = true;

    async function completeSessionWithServer(accessToken: string) {
      if (handledRef.current) return;
      handledRef.current = true;
      setErrorMsg(null);
      setSubmitting(true);
      try {
        const fingerprintId = await getDeviceFingerprintId();
        const res = await completeGoogleSignIn({
          access_token: accessToken,
          device_fingerprint_id: fingerprintId,
        });
        if (!active) return;
        // Clean OAuth query/hash params from URL after successful login
        if (window.location.search || window.location.hash) {
          window.history.replaceState({}, document.title, window.location.pathname);
        }
        onAuthenticated(res.user, res.notice);
      } catch (err) {
        await signOutSupabaseGoogle();
        if (window.location.search || window.location.hash) {
          window.history.replaceState({}, document.title, window.location.pathname);
        }
        if (active) {
          handledRef.current = false;
          setErrorMsg(
            err instanceof Error ? err.message : 'Google sign-in failed. Please try again.',
          );
        }
      } finally {
        if (active) {
          setSubmitting(false);
          setCheckingCallback(false);
        }
      }
    }

    async function inspectOAuthCallback() {
      const hasOAuthParams =
        window.location.search.includes('code=') ||
        window.location.search.includes('error=') ||
        window.location.hash.includes('access_token=') ||
        window.location.hash.includes('error=');

      const urlParams = new URLSearchParams(window.location.search);
      const oauthError = urlParams.get('error_description') || urlParams.get('error');
      if (oauthError) {
        if (active) {
          setErrorMsg(oauthError);
          setCheckingCallback(false);
        }
        window.history.replaceState({}, document.title, window.location.pathname);
        return;
      }

      try {
        const supabase = await getBrowserSupabaseClient();
        const { data } = await supabase.auth.getSession();
        if (data.session?.access_token && hasOAuthParams) {
          await completeSessionWithServer(data.session.access_token);
          return;
        }
        if (data.session?.access_token) {
          await completeSessionWithServer(data.session.access_token);
          return;
        }

        const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
          if ((event === 'SIGNED_IN' || event === 'INITIAL_SESSION') && session?.access_token) {
            void completeSessionWithServer(session.access_token);
          }
        });

        if (active) {
          setCheckingCallback(false);
        }
        return () => {
          sub.subscription.unsubscribe();
        };
      } catch (err) {
        if (active && hasOAuthParams) {
          setErrorMsg(
            err instanceof Error ? err.message : 'Could not complete Google Sign-In.',
          );
        }
        if (active) {
          setCheckingCallback(false);
        }
      }
      return undefined;
    }

    let cleanupSub: (() => void) | undefined;
    void inspectOAuthCallback().then((fn) => {
      cleanupSub = fn;
    });

    return () => {
      active = false;
      if (cleanupSub) cleanupSub();
    };
  }, [onAuthenticated]);

  async function handleGoogleSignIn() {
    if (submitting) return;
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const supabase = await getBrowserSupabaseClient();
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: window.location.origin,
          queryParams: {
            prompt: 'select_account',
          },
        },
      });
      if (error) {
        throw error;
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Could not start Google Sign-In.',
      );
      setSubmitting(false);
    }
  }

  if (isBannedMessage(errorMsg)) {
    return (
      <BannedDeviceScreen
        onBack={() => {
          void signOutSupabaseGoogle();
          setErrorMsg(null);
        }}
      />
    );
  }

  return (
    <div className="min-h-[100svh] w-screen bg-[#06030C] text-[#F4F3F8] flex items-center justify-center p-4 sm:p-6 overflow-y-auto relative">
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 bg-[radial-gradient(circle_at_50%_20%,rgba(124,58,237,0.18),transparent_60%)]"
      />

      <div className="relative z-10 w-full max-w-md rounded-3xl bg-[#0D0A17] border border-violet-500/25 p-7 sm:p-9 shadow-2xl space-y-6">
        <div className="flex flex-col items-center text-center space-y-3">
          {!logoError ? (
            <img
              src={SWAP_LOGO_SRC}
              alt="SWAP"
              referrerPolicy="no-referrer"
              onError={() => setLogoError(true)}
              className="h-16 w-auto object-contain select-none"
            />
          ) : (
            <div className="font-display text-3xl font-extrabold tracking-tight text-violet-300">
              SWAP
            </div>
          )}

          <div className="space-y-1.5">
            <h1 className="font-display text-2xl font-bold text-white">
              Sign in to SWAP
            </h1>
            <p className="text-sm text-zinc-400">
              Trade what you have for what you want.
            </p>
          </div>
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
          disabled={submitting || checkingCallback}
          onClick={() => void handleGoogleSignIn()}
          className="w-full min-h-[52px] px-6 py-3 rounded-xl bg-white hover:bg-zinc-100 disabled:opacity-60 text-zinc-900 text-sm font-bold inline-flex items-center justify-center gap-3 shadow-lg transition-colors cursor-pointer"
        >
          {submitting || checkingCallback ? (
            <>
              <Loader2 className="w-5 h-5 animate-spin text-violet-600" />
              <span>{submitting ? 'Signing in with Google...' : 'Checking session...'}</span>
            </>
          ) : (
            <>
              <GoogleIcon />
              <span>Continue with Google</span>
            </>
          )}
        </button>

        <p className="text-[11px] text-center text-zinc-500 leading-relaxed">
          One account per device. Your Google account keeps your SWAP profile safe.
        </p>
      </div>
    </div>
  );
}
