import type { BeginnerGuide } from '../../types/landing';
import { MotionReveal } from '../motion/MotionReveal';

interface BeginnerGuideSectionProps {
  guide: BeginnerGuide | null | undefined;
}

/**
 * CMS-configured "New to trekking?" steps. Hidden until administrators configure it.
 */
export function BeginnerGuideSection({ guide }: BeginnerGuideSectionProps) {
  if (!guide || guide.steps.length === 0) return null;

  return (
    <section
      id="beginner-guide"
      aria-labelledby="beginner-guide-heading"
      className="scroll-mt-28 flex flex-col gap-gutter-lg p-gutter-lg md:p-gutter-xl rounded-xl bg-primary text-on-primary"
    >
      <div className="flex flex-col gap-gutter-xs">
        <h2 id="beginner-guide-heading" className="font-headline text-headline-md">
          {guide.heading}
        </h2>
        {guide.subtitle && <p className="font-body text-body-lg opacity-90">{guide.subtitle}</p>}
      </div>
      <ol className="grid grid-cols-1 md:grid-cols-3 gap-gutter-md">
        {guide.steps.map((step, index) => (
          <MotionReveal
            as="li"
            key={`${index}-${step.title}`}
            index={index}
            className="flex flex-col gap-gutter-xs p-gutter-lg rounded-2xl bg-on-primary/10 ring-1 ring-on-primary/10"
          >
            <span aria-hidden="true" className="font-mono text-mono-sm opacity-80">
              Step {index + 1}
            </span>
            <h3 className="font-display text-title-md">{step.title}</h3>
            <p className="font-body text-body-md opacity-90">{step.description}</p>
          </MotionReveal>
        ))}
      </ol>
    </section>
  );
}
