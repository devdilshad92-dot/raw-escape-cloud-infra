import type { BeginnerGuide } from '../../types/landing';
import { MotionReveal } from '../motion/MotionReveal';
import { EditorialHeading } from '../common/EditorialHeading';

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
      className="scroll-mt-28 flex flex-col gap-gutter-xl p-6 md:p-12 rounded-xl bg-primary text-on-primary ring-1 ring-inset ring-champagne/30"
    >
      <div className="flex flex-col gap-gutter-sm">
        <EditorialHeading
          id="beginner-guide-heading"
          eyebrow="First trek"
          text={guide.heading}
          tone="dark"
        />
        {guide.subtitle && <p className="font-body text-body-lg opacity-90">{guide.subtitle}</p>}
      </div>
      <ol className="grid grid-cols-1 md:grid-cols-3 gap-gutter-md">
        {guide.steps.map((step, index) => (
          <MotionReveal
            as="li"
            key={`${index}-${step.title}`}
            index={index}
            className="flex flex-col gap-gutter-xs p-6 rounded-2xl bg-on-primary/5 ring-1 ring-champagne/25"
          >
            <span aria-hidden="true" className="font-label text-[11px] font-semibold uppercase tracking-[0.22em] text-champagne">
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
