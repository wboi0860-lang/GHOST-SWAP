import { useState } from 'react';

export function AboutFounderCard() {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <div className="w-full flex flex-col items-end pt-4 pb-2 space-y-2.5">
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        aria-expanded={isOpen}
        aria-controls="about-founder-details"
        className="rounded-2xl bg-black border border-violet-500/80 px-4 py-2.5 text-[11px] font-extrabold tracking-[0.14em] text-violet-300 uppercase shadow-lg shadow-violet-950/40 cursor-pointer hover:border-violet-400 transition-colors"
      >
        About Founder
      </button>

      {isOpen && (
        <aside
          id="about-founder-details"
          aria-label="About the founder"
          className="w-full max-w-xs rounded-2xl bg-black border border-violet-500/80 p-4 text-left shadow-lg shadow-violet-950/40 space-y-2.5"
        >
          <h3 className="text-[11px] font-extrabold tracking-[0.14em] text-violet-300 uppercase">
            ABOUT THE FOUNDER
          </h3>

          <div className="text-[11px] text-zinc-200 leading-relaxed space-y-0.5">
            <div>
              <span className="text-zinc-400">Name:</span> DAVID NWACHUKWU OLUEBUBE
            </div>
            <div>
              <span className="text-zinc-400">Age While Building App:</span> 18
            </div>
            <div>
              <span className="text-zinc-400">Country:</span> Nigeria
            </div>
          </div>

          <div className="text-[11px] text-zinc-300 leading-relaxed space-y-2 pt-1 border-t border-violet-500/25">
            <div className="text-violet-300 font-semibold">About:</div>
            <p>
              David Ebube was just 18 years old in Nigeria when he built SWAP from his phone — with no team, no funding, and no big company behind him.
            </p>
            <p>
              He saw people around him who had things they didn&apos;t need, and needed things they couldn&apos;t afford. So he built a simple solution: swap what you have for what you want.
            </p>
            <p className="text-zinc-100 font-medium">
              SWAP is produced by FYNITE, a company made by DAVID EBUBE.
            </p>
          </div>
        </aside>
      )}
    </div>
  );
}
