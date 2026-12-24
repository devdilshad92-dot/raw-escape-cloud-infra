import { responsiveSrcSet } from '../../utils/responsiveImage';
import { ImageOff } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

interface EditorialImageProps {
  src: string | null | undefined;
  alt: string;
  className?: string;
  imgClassName?: string;
  /** CSS object-position focal point, e.g. 'center 30%'. */
  objectPosition?: string;
  /** Set true for above-the-fold LCP images so opacity is never delayed. */
  eager?: boolean;
  /** Optional subtle 1.015 -> 1 settle on load. */
  settleScale?: boolean;
  draggable?: boolean;
  sizes?: string;
  srcSet?: string;
}

/**
 * Shared image presentation component with a warm `#EAE5DA` placeholder,
 * gentle one-time decode reveal (no continuous pulse), cached-image handling,
 * reduced-motion respect, and a clean fallback when loading fails.
 */
export function EditorialImage({
  src,
  alt,
  className = '',
  imgClassName = '',
  objectPosition,
  eager = false,
  settleScale = true,
  draggable = false,
  sizes,
  srcSet,
}: EditorialImageProps) {
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [loaded, setLoaded] = useState<boolean>(eager);
  const [failed, setFailed] = useState<boolean>(!src);

  useEffect(() => {
    setFailed(!src);
    if (!src) {
      setLoaded(false);
      return;
    }
    if (eager) {
      setLoaded(true);
      return;
    }
    // Cached images can be complete before React attaches onLoad.
    if (imgRef.current?.complete && imgRef.current.naturalWidth > 0) {
      setLoaded(true);
    } else {
      setLoaded(false);
    }
  }, [src, eager]);

  return (
    <div className={`relative overflow-hidden bg-[#EAE5DA] ${className}`.trim()}>
      {failed || !src ? (
        <div
          role="img"
          aria-label={alt}
          className="absolute inset-0 flex items-center justify-center text-on-surface-variant/45"
        >
          <ImageOff className="h-6 w-6" aria-hidden="true" />
        </div>
      ) : (
        <img
          ref={imgRef}
          src={src}
          sizes={sizes ?? '(min-width: 1024px) 400px, (min-width: 640px) 50vw, 65vw'}
          srcSet={srcSet ?? responsiveSrcSet(src)}
          alt={alt}
          draggable={draggable}
          loading={eager ? 'eager' : 'lazy'}
          fetchPriority={eager ? 'high' : 'auto'}
          onLoad={() => setLoaded(true)}
          onError={() => {
            setFailed(true);
            setLoaded(false);
          }}
          style={objectPosition ? { objectPosition } : undefined}
          className={`w-full h-full object-cover ${
            eager
              ? ''
              : `transition-[opacity,transform] duration-[420ms] ease-out motion-reduce:transition-none motion-reduce:opacity-100 motion-reduce:scale-100 ${
                  loaded
                    ? 'opacity-100 scale-100'
                    : settleScale
                      ? 'opacity-0 scale-[1.015]'
                      : 'opacity-0'
                }`
          } ${imgClassName}`.trim()}
        />
      )}
    </div>
  );
}

