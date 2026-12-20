import { ShieldBan } from 'lucide-react';

export const BANNED_DEVICE_MESSAGE =
  "This account/device has been banned due to the violation of this app's Terms and Conditions.";

interface BannedDeviceScreenProps {
  onBack: () => void;
}

export function BannedDeviceScreen({ onBack }: BannedDeviceScreenProps) {
  return (
    <div
      role="alert"
      className="fixed inset-0 z-50 min-h-[100svh] w-screen bg-[#0D0204] text-rose-50 flex items-center justify-center p-6 overflow-y-auto"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 bg-[radial-gradient(circle_at_50%_30%,rgba(225,29,72,0.28),transparent_65%)]"
      />

      <div className="relative z-10 w-full max-w-md rounded-3xl bg-[#1A050A] border-2 border-rose-500/70 p-8 shadow-2xl flex flex-col items-center text-center space-y-6">
        <div className="w-16 h-16 rounded-2xl bg-rose-600/25 border border-rose-400/60 text-rose-300 flex items-center justify-center">
          <ShieldBan className="w-9 h-9" />
        </div>

        <p className="text-base sm:text-lg font-bold text-rose-100 leading-relaxed">
          {BANNED_DEVICE_MESSAGE}
        </p>

        <button
          type="button"
          onClick={onBack}
          className="w-full min-h-[50px] px-6 py-3 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-sm font-bold transition-colors cursor-pointer"
        >
          Back
        </button>
      </div>
    </div>
  );
}
