import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { AnimationPreset } from '../../types/landing';
import { MotionPresetOverrideContext } from '../../hooks/useMotionPreset';

interface LivePreviewFrameProps {
  title: string;
  /** CSS width of the simulated viewport, e.g. 390 for a phone. */
  width: number | '100%';
  height: number;
  /** Unsaved site-wide motion preset; mirrored onto the frame's `<html data-motion>`. */
  motionPreset?: AnimationPreset;
  className?: string;
  children: ReactNode;
}

/** Copy the app's stylesheets into the frame (and again whenever Vite swaps them in dev). */
function syncStyles(doc: Document): void {
  const styles = document.querySelectorAll('style, link[rel="stylesheet"]');
  const base = doc.createElement('base');
  // An about:blank frame has no URL of its own; relative CMS paths (/media/...) resolve here.
  base.href = document.baseURI;
  doc.head.replaceChildren(base, ...Array.from(styles, (node) => node.cloneNode(true)));
}

/**
 * Renders live React content inside an iframe so Tailwind breakpoints follow the preview's
 * width (a 390px phone gets the real mobile layout). The app's stylesheets are copied in, and
 * React context (router, motion) still flows through the portal.
 */
export function LivePreviewFrame({
  title,
  width,
  height,
  motionPreset,
  className = '',
  children,
}: LivePreviewFrameProps) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [mountNode, setMountNode] = useState<HTMLElement | null>(null);

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return undefined;
    const attach = () => {
      const doc = frame.contentDocument;
      if (!doc?.body) return;
      syncStyles(doc);
      doc.documentElement.className = document.documentElement.className;
      doc.body.className = 'bg-background text-admin-gray-900 antialiased';
      doc.body.style.margin = '0';
      setMountNode(doc.body);
    };
    attach();
    // Some browsers swap in a fresh about:blank document after the first paint.
    frame.addEventListener('load', attach);
    // Keep copied styles fresh when the host page adds or replaces stylesheets (HMR, lazy CSS).
    const observer =
      typeof MutationObserver === 'undefined'
        ? null
        : new MutationObserver(() => {
            const doc = frame.contentDocument;
            if (doc?.head) syncStyles(doc);
          });
    observer?.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => {
      frame.removeEventListener('load', attach);
      observer?.disconnect();
    };
  }, []);

  useEffect(() => {
    const doc = frameRef.current?.contentDocument;
    if (doc && motionPreset) doc.documentElement.dataset.motion = motionPreset.toLowerCase();
  }, [motionPreset, mountNode]);

  const content = motionPreset ? (
    <MotionPresetOverrideContext.Provider value={motionPreset}>{children}</MotionPresetOverrideContext.Provider>
  ) : (
    children
  );

  return (
    <iframe
      ref={frameRef}
      title={title}
      style={{ width, height }}
      className={`block border-0 bg-background ${className}`.trim()}
    >
      {mountNode && createPortal(content, mountNode)}
    </iframe>
  );
}
