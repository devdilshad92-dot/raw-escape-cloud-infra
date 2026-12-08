import { MotionConfig, motion } from 'framer-motion';

/**
 * Minimal root application shell wired to the Raw Escape design system
 * and reduced-motion-aware Framer Motion configuration.
 */
export function App() {
  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen flex flex-col bg-surface text-on-surface font-body">
        <motion.main
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.25, ease: [0.2, 0, 0, 1] }}
          className="flex-1 w-full max-w-6xl mx-auto px-page-margin md:px-gutter-xl py-section flex flex-col gap-gutter-lg"
        >
          <div className="rounded-lg border border-outline-variant bg-surface-container-low p-gutter-lg">
            <p className="font-mono text-mono-sm text-secondary uppercase tracking-wider">
              Frontend Foundation Ready
            </p>
            <h1 className="mt-gutter-xs font-display text-display-lg-mobile md:text-display-lg text-primary">
              Raw Escape Design System
            </h1>
            <p className="mt-gutter-sm text-body-md text-on-surface-variant">
              Tailwind design tokens, typography, spacing, and Framer Motion are configured.
            </p>
          </div>
        </motion.main>
      </div>
    </MotionConfig>
  );
}

export default App;

