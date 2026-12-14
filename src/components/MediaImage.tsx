import { useEffect, useState } from 'react';
import { BookOpen, Film } from 'lucide-react';
import { isSafeHttpUrl } from '@/src/lib/mediaHelpers';

interface MediaImageProps {
  src?: string | null;
  alt: string;
  title?: string;
  kind?: 'manga' | 'anime';
  className?: string;
}

export function MediaImage({
  src,
  alt,
  title,
  kind = 'manga',
  className = '',
}: MediaImageProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  const validSrc = !failed && isSafeHttpUrl(src) ? src! : null;
  const corsFriendly = Boolean(validSrc && /^https?:\/\/[^/]*anilist\.co\//i.test(validSrc));

  if (!validSrc) {
    return (
      <div
        className={`flex h-full w-full flex-col items-center justify-center gap-2 bg-gradient-to-br from-[#162133] via-[#101723] to-[#0b1019] p-3 text-center text-[#8fa1b9] ${className}`}
        aria-label={alt}
      >
        {kind === 'anime' ? (
          <Film className="h-5 w-5 text-[#43c9bf]/75" aria-hidden="true" />
        ) : (
          <BookOpen className="h-5 w-5 text-[#eab56b]/75" aria-hidden="true" />
        )}
        {title && (
          <span className="line-clamp-3 text-[11px] font-medium leading-tight text-[#b3c0d1]">
            {title}
          </span>
        )}
      </div>
    );
  }

  return (
    <img
      src={validSrc}
      alt={alt}
      loading="lazy"
      crossOrigin={corsFriendly ? 'anonymous' : undefined}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`h-full w-full object-cover ${className}`}
    />
  );
}

