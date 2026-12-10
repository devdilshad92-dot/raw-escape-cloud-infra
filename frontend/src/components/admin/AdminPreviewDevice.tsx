import { Monitor, Smartphone } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';

export type PreviewViewport = 'mobile' | 'desktop';

export const PHONE_VIEWPORT = { width: 390, height: 844 } as const;
/** Desktop preview height; its width follows the pane. */
export const DESKTOP_PREVIEW_HEIGHT = 720;
/** Phone bezel padding (px) on each side of the 390px screen. */
const BEZEL = 10;

interface AdminPreviewDeviceProps {
  /** Heading shown above the frame, e.g. "Live preview (unsaved)". */
  heading: string;
  viewport: PreviewViewport;
  onViewportChange: (viewport: PreviewViewport) => void;
  /** Rendered inside the screen; receives the screen size (desktop width is the pane's). */
  children: (screen: { width: number | '100%'; height: number }) => ReactNode;
  className?: string;
}

/**
 * Device-framed preview: a 390×844 phone (scaled down to fit narrow panes instead of being
 * clipped) or a full-width desktop browser, switched with one tap.
 */
export function AdminPreviewDevice({
  heading,
  viewport,
  onViewportChange,
  children,
  className = '',
}: AdminPreviewDeviceProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const phoneWidth = PHONE_VIEWPORT.width + BEZEL * 2;
  const phoneHeight = PHONE_VIEWPORT.height + BEZEL * 2;

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width <= 0) return;
      const byWidth = width / phoneWidth;
      const byHeight = height > 200 ? height / phoneHeight : 1;
      setScale(Math.min(1, byWidth, byHeight));
    });
    observer.observe(stage);
    return () => observer.disconnect();
  }, [phoneWidth, phoneHeight]);

  return (
    <section
      aria-label={heading}
      className={`flex flex-col gap-gutter-sm min-h-0 min-w-0 ${className}`.trim()}
    >
      <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
        <h3 className="font-label text-label-lg text-on-surface">{heading}</h3>
        <div role="group" aria-label="Preview viewport" className="inline-flex rounded-full border border-outline-variant bg-surface p-0.5">
          {(
            [
              ['mobile', `Mobile ${PHONE_VIEWPORT.width}px`, Smartphone],
              ['desktop', 'Desktop', Monitor],
            ] as const
          ).map(([key, label, Icon]) => (
            <button
              key={key}
              type="button"
              aria-pressed={viewport === key}
              onClick={() => onViewportChange(key)}
              className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-full px-3 font-label text-label-sm transition-colors ${
                viewport === key ? 'bg-primary text-on-primary' : 'text-on-surface hover:bg-surface-container'
              }`}
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
              {label}
            </button>
          ))}
        </div>
      </div>

      <div ref={stageRef} className="relative flex-1 min-h-0 overflow-hidden flex justify-center">
        {viewport === 'mobile' ? (
          <div style={{ width: phoneWidth * scale, height: phoneHeight * scale }} className="shrink-0">
            <div
              data-testid="phone-frame"
              style={{
                width: phoneWidth,
                height: phoneHeight,
                padding: BEZEL,
                transform: `scale(${scale})`,
                transformOrigin: '0 0',
              }}
              className="rounded-[2.75rem] bg-primary shadow-card ring-1 ring-champagne/40"
            >
              <div className="h-full w-full overflow-hidden rounded-[2.2rem] bg-background">
                {children(PHONE_VIEWPORT)}
              </div>
            </div>
          </div>
        ) : (
          <div className="w-full h-full min-h-[24rem] flex flex-col rounded-xl border border-outline-variant bg-background shadow-card overflow-hidden">
            <div aria-hidden="true" className="flex items-center gap-1.5 px-3 h-7 bg-surface-container-low border-b border-outline-variant">
              <span className="w-2.5 h-2.5 rounded-full bg-outline-variant" />
              <span className="w-2.5 h-2.5 rounded-full bg-outline-variant" />
              <span className="w-2.5 h-2.5 rounded-full bg-outline-variant" />
            </div>
            <div className="flex-1 min-h-0 overflow-auto">
              {children({ width: '100%', height: DESKTOP_PREVIEW_HEIGHT })}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
