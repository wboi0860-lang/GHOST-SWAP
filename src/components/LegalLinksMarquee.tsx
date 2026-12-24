const TERMS_URL = 'https://sites.google.com/view/swap-termsandconditions-/home';
const PRIVACY_URL = 'https://sites.google.com/view/swapprivacypolicy/home';

function MarqueeLabel({ text, slow = false }: { text: string; slow?: boolean }) {
  return (
    <span className="block w-full overflow-hidden whitespace-nowrap" aria-hidden="true">
      <span className={slow ? 'animate-swap-marquee-ltr-slow' : 'animate-swap-marquee-ltr'}>
        <span className="inline-flex items-center shrink-0 pr-8">{text}</span>
        <span className="inline-flex items-center shrink-0 pr-8">{text}</span>
        <span className="inline-flex items-center shrink-0 pr-8">{text}</span>
        <span className="inline-flex items-center shrink-0 pr-8">{text}</span>
      </span>
    </span>
  );
}

export function LegalLinksMarquee() {
  return (
    <div className="grid grid-cols-2 gap-2.5 w-full">
      <a
        href={TERMS_URL}
        target="_blank"
        rel="noopener noreferrer"
        aria-label="Terms and Conditions"
        className="min-h-[44px] w-full px-3 rounded-xl bg-white hover:bg-violet-50 border border-zinc-200 hover:border-violet-300 text-zinc-800 hover:text-violet-700 text-xs font-bold flex items-center overflow-hidden transition-colors shadow-sm"
      >
        <span className="text-sm font-semibold">Terms</span>
      </a>

      <a
        href={PRIVACY_URL}
        target="_blank"
        rel="noopener noreferrer"
        aria-label="Privacy Policy"
        className="min-h-[44px] w-full px-3 rounded-xl bg-white hover:bg-violet-50 border border-zinc-200 hover:border-violet-300 text-zinc-800 hover:text-violet-700 text-xs font-bold flex items-center overflow-hidden transition-colors shadow-sm"
      >
        <span className="text-sm font-semibold">Privacy</span>
      </a>
    </div>
  );
}
