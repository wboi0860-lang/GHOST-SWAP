interface SwappedStampProps {
  size?: 'sm' | 'md' | 'lg';
}

export function SwappedStamp({ size = 'md' }: SwappedStampProps) {
  const sizeClass =
    size === 'sm'
      ? 'text-sm sm:text-base px-2.5 py-0.5 border-[3px] tracking-[0.16em]'
      : size === 'lg'
        ? 'text-4xl sm:text-5xl px-6 py-2 border-[6px] tracking-[0.2em]'
        : 'text-2xl sm:text-3xl px-4 py-1.5 border-[4px] tracking-[0.18em]';

  return (
    <div
      aria-label="SWAPPED"
      className="absolute inset-0 z-30 flex items-center justify-center pointer-events-none select-none overflow-hidden"
    >
      <div
        className={`-rotate-[30deg] opacity-80 font-display font-extrabold uppercase text-red-500 border-red-500 rounded-md bg-transparent shadow-sm ${sizeClass}`}
      >
        SWAPPED
      </div>
    </div>
  );
}
