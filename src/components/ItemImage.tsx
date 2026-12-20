import { useEffect, useState } from 'react';
import { Package } from 'lucide-react';

interface ItemImageProps {
  src: string;
  alt: string;
  className?: string;
}

export function ItemImage({ src, alt, className = '' }: ItemImageProps) {
  const [failed, setFailed] = useState(false);
  const [retryTick, setRetryTick] = useState(0);

  useEffect(() => {
    setFailed(false);
    setRetryTick(0);
  }, [src]);

  function handleError() {
    if (retryTick < 1 && src) {
      setTimeout(() => {
        setRetryTick((n) => n + 1);
      }, 1200);
      return;
    }
    setFailed(true);
  }

  if (!src || failed) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-gradient-to-br from-[#161322] via-[#0D0B14] to-[#07070A] text-violet-300/70 ${className}`}
        role="img"
        aria-label={alt}
      >
        <Package className="w-10 h-10 mb-2 stroke-[1.5]" />
        <span className="text-xs font-medium tracking-wide text-zinc-400 px-3 text-center truncate max-w-full">
          {alt}
        </span>
      </div>
    );
  }

  const effectiveSrc =
    retryTick > 0
      ? `${src}${src.includes('?') ? '&' : '?'}retry=${retryTick}`
      : src;

  return (
    <img
      src={effectiveSrc}
      alt={alt}
      decoding="async"
      referrerPolicy="no-referrer"
      onError={handleError}
      className={className}
    />
  );
}
