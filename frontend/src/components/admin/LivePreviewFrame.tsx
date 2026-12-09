import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

interface LivePreviewFrameProps {
  title: string;
  /** CSS width of the simulated viewport, e.g. 390 for a phone. */
  width: number | '100%';
  height: number;
  children: ReactNode;
}

/**
 * Renders live React content inside an iframe so Tailwind breakpoints follow the preview's
 * width (a 390px phone gets the real mobile layout). The app's stylesheets are copied in, and
 * React context (router, motion) still flows through the portal.
 */
export function LivePreviewFrame({ title, width, height, children }: LivePreviewFrameProps) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [mountNode, setMountNode] = useState<HTMLElement | null>(null);

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return undefined;
    const attach = () => {
      const doc = frame.contentDocument;
      if (!doc?.body) return;
      const styles = document.querySelectorAll('style, link[rel="stylesheet"]');
      doc.head.replaceChildren(...Array.from(styles, (node) => node.cloneNode(true)));
      doc.documentElement.className = document.documentElement.className;
      doc.body.className = 'bg-background text-on-surface antialiased';
      doc.body.style.margin = '0';
      setMountNode(doc.body);
    };
    attach();
    // Some browsers swap in a fresh about:blank document after the first paint.
    frame.addEventListener('load', attach);
    return () => frame.removeEventListener('load', attach);
  }, []);

  return (
    <iframe
      ref={frameRef}
      title={title}
      style={{ width, height }}
      className="mx-auto block max-w-full rounded-2xl border border-outline-variant bg-background shadow-card transition-[width] duration-300"
    >
      {mountNode && createPortal(children, mountNode)}
    </iframe>
  );
}
