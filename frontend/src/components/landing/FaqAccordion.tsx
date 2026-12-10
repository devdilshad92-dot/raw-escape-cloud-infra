import { useId, useState } from 'react';
import type { Faq } from '../../types/landing';
import { MotionReveal } from '../motion/MotionReveal';
import { EditorialHeading } from '../common/EditorialHeading';

interface FaqAccordionProps {
  faqs: Faq[] | null | undefined;
  heading?: string;
  /** Distinguishes multiple accordions on one page for heading ids and test hooks. */
  idPrefix?: string;
  /** Optional anchor id so navigation can link to the section (e.g. `faqs`). */
  sectionId?: string;
}

/**
 * CMS-managed FAQs as an accessible disclosure list. Hidden until at least one is active.
 * Questions are grouped under their category when more than one category is present.
 */
export function FaqAccordion({
  faqs,
  heading = 'Frequently Asked Questions',
  idPrefix = 'faq',
  sectionId,
}: FaqAccordionProps) {
  const headingId = useId();
  const [openId, setOpenId] = useState<string | null>(null);
  const items = Array.isArray(faqs) ? faqs : [];
  if (items.length === 0) return null;

  const groups: { category: string; faqs: Faq[] }[] = [];
  for (const faq of items) {
    const group = groups.find((g) => g.category === faq.category);
    if (group) group.faqs.push(faq);
    else groups.push({ category: faq.category, faqs: [faq] });
  }
  const showCategories = groups.length > 1;

  return (
    <section
      id={sectionId}
      aria-labelledby={headingId}
      data-testid={`${idPrefix}-section`}
      className="flex flex-col gap-gutter-lg scroll-mt-28"
    >
      <EditorialHeading id={headingId} eyebrow="Good to know" text={heading} size="md" />
      {groups.map((group) => (
        <div key={group.category} className="flex flex-col gap-gutter-sm">
          {showCategories && (
            <h3 className="font-label text-label-lg uppercase tracking-wider text-on-surface-variant">
              {group.category}
            </h3>
          )}
          <MotionReveal
            as="ul"
            className="flex flex-col rounded-2xl border border-champagne/25 bg-surface-container-lowest shadow-card divide-y divide-stone-300/60"
          >
            {group.faqs.map((faq) => {
              const isOpen = openId === faq.id;
              const panelId = `${idPrefix}-answer-${faq.id}`;
              return (
                <li key={faq.id}>
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    aria-controls={panelId}
                    onClick={() => setOpenId(isOpen ? null : faq.id)}
                    className="w-full min-h-[48px] flex items-center justify-between gap-gutter-md px-gutter-lg py-gutter-md text-left font-headline text-title-sm text-on-surface hover:bg-surface-container transition-colors"
                  >
                    <span>{faq.question}</span>
                    <span
                      aria-hidden="true"
                      className={`shrink-0 text-primary transition-transform ${isOpen ? 'rotate-45' : ''}`}
                    >
                      +
                    </span>
                  </button>
                  <div
                    id={panelId}
                    role="region"
                    aria-label={faq.question}
                    hidden={!isOpen}
                    className="px-gutter-lg pb-gutter-md font-body text-body-md text-on-surface-variant whitespace-pre-line"
                  >
                    {faq.answer}
                  </div>
                </li>
              );
            })}
          </MotionReveal>
        </div>
      ))}
    </section>
  );
}
