import type { ReactNode } from 'react';

interface StudioFormHeaderProps {
  /** Short uppercase context line, e.g. "Traveller reviews". */
  eyebrow: string;
  title: ReactNode;
  description?: ReactNode;
  /** Optional control aligned to the right, e.g. a Cancel or Close button. */
  action?: ReactNode;
  /** Heading id, for forms and dialogs labelled by their title. */
  titleId?: string;
  titleClassName?: string;
}

/**
 * Header for admin create/edit forms and modals: champagne eyebrow, Fraunces title,
 * optional description and a hairline divider. Spans every column in grid forms.
 */
export function StudioFormHeader({
  eyebrow,
  title,
  description,
  action,
  titleId,
  titleClassName = 'text-title-lg',
}: StudioFormHeaderProps) {
  return (
    <div className="col-span-full flex items-start justify-between gap-gutter-md border-b border-champagne/30 pb-4">
      <div className="flex min-w-0 flex-col gap-1">
        <p className="font-label text-[11px] font-semibold uppercase tracking-[0.16em] text-champagne-ink">
          {eyebrow}
        </p>
        <h3 id={titleId} className={`font-headline ${titleClassName} text-on-surface`}>
          {title}
        </h3>
        {description && <p className="font-body text-body-sm text-on-surface-variant">{description}</p>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}
