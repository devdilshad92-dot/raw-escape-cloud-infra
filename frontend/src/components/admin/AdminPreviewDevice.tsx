import { Monitor, Smartphone } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';

export type PreviewViewport = 'mobile' | 'desktop';

export const PHONE_VIEWPORT = { width: 390, height: 844 } as const;
/** Desktop preview height; its width follows the pane. */
export const DESKTOP_PREVIEW_HEIGHT = 720;
/** Compact floating preview card max width (px). */
const CARD_MAX_WIDTH = 320;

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
  const cardWidth = PHONE_VIEWPORT.width;
  const cardHeight = PHONE_VIEWPORT.height;

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(([entry]) => {
      const { width } = entry.contentRect;
      if (width <= 0) return;
      setScale(Math.min(1, Math.min(width, CARD_MAX_WIDTH) / cardWidth));
    });
    observer.observe(stage);
    return () => observer.disconnect();
  }, [cardWidth]);

  return (
    <section
      aria-label={heading}
      className={`flex flex-col gap-3 min-h-0 min-w-0 rounded-3xl border border-admin-gray-200 bg-admin-gray-100/80 p-4 ${className}`.trim()}
    >
      <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
        <h3 className="font-admin-sans text-[17px] font-semibold text-admin-gray-900">{heading}</h3>
        <div role="group" aria-label="Preview viewport" className="inline-flex w-full rounded-xl border border-admin-gray-200 bg-white p-1">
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
              className={`inline-flex flex-1 min-h-[44px] md:min-h-[36px] items-center justify-center gap-1.5 rounded-lg px-3 font-mono text-[12px] transition-colors ${
                viewport === key ? 'bg-admin-green-700 text-white' : 'text-admin-gray-700 hover:bg-admin-gray-100'
              }`}
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
              {label}
            </button>
          ))}
        </div>
      </div>

      <div ref={stageRef} className="relative flex justify-center">
        {viewport === 'mobile' ? (
          <div style={{ width: cardWidth * scale, height: cardHeight * scale }} className="w-full max-w-[320px] shrink-0">
            <div
              data-testid="phone-frame"
              style={{
                width: cardWidth,
                height: cardHeight,
                transform: `scale(${scale})`,
                transformOrigin: '0 0',
              }}
              className="admin-light-preserve rounded-2xl bg-white shadow-[0_14px_40px_-14px_rgba(11,31,23,0.18)] overflow-hidden"
            >
              <div className="h-full w-full overflow-y-auto bg-background">
                {children(PHONE_VIEWPORT)}
              </div>
            </div>
          </div>
        ) : (
          <div className="admin-light-preserve w-full max-w-[320px] h-[520px] flex flex-col rounded-2xl bg-white shadow-[0_14px_40px_-14px_rgba(11,31,23,0.18)] overflow-hidden">
            <div className="flex-1 min-h-0 overflow-auto">
              {children({ width: '100%', height: DESKTOP_PREVIEW_HEIGHT })}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
