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
    <div className="col-span-full flex items-start justify-between gap-gutter-md border-b border-admin-gray-200/60 pb-4">
      <div className="flex min-w-0 flex-col gap-1">
        <p className="font-mono text-[11px] leading-4 uppercase tracking-[0.08em] text-admin-green-500">
          {eyebrow}
        </p>
        <h3 id={titleId} className={`font-headline ${titleClassName} text-admin-gray-900`}>
          {title}
        </h3>
        {description && <p className="font-body text-body-sm text-admin-gray-500">{description}</p>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

export const ADMIN_TABLE_WRAP =
  'bg-white border border-admin-gray-200/85 rounded-2xl shadow-[0_2px_12px_rgba(11,31,23,0.04)] overflow-hidden';
export const ADMIN_TABLE_THEAD_ROW =
  'bg-admin-gray-50 border-b border-admin-gray-200/80 font-mono text-[11px] font-medium uppercase tracking-[0.06em] text-admin-gray-600';
export const ADMIN_TABLE_TH = 'py-3.5 px-5 font-semibold';
export const ADMIN_TABLE_TD = 'py-4 px-5';
export const ADMIN_TABLE_TR = 'hover:bg-admin-gray-50 transition-colors';
export const ADMIN_TABLE_ACTION_BTN =
  'inline-flex items-center justify-center border border-admin-gray-200 bg-white hover:border-admin-green-700 hover:text-admin-green-800 text-admin-gray-700 text-xs font-medium rounded-lg px-2.5 py-1.5 transition-colors disabled:opacity-50';

/** Consistent luxury pill badge styling for booking, batch, promo, and catalog statuses. */
export function statusBadgeClass(status: string): string {
  const s = status.toUpperCase();
  if (
    s === 'CONFIRMED' ||
    s === 'COMPLETED' ||
    s === 'CONVERTED' ||
    s === 'OPEN' ||
    s === 'ACTIVE' ||
    s === 'PUBLISHED' ||
    s === 'NOTIFIED'
  ) {
    return 'inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide bg-admin-green-50 text-admin-green-800 border border-admin-green-200/80';
  }
  if (
    s === 'RESERVED' ||
    s === 'PAYMENT_PENDING' ||
    s === 'PENDING' ||
    s === 'REFUND_PENDING' ||
    s === 'FILLING' ||
    s === 'WAITING' ||
    s === 'PAUSED' ||
    s === 'SCHEDULED'
  ) {
    return 'inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide bg-amber-50 text-admin-green-800 border border-amber-200/80';
  }
  if (s === 'CANCELLED' || s === 'PAYMENT_FAILED' || s === 'REFUNDED') {
    return 'inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide bg-rose-50 text-rose-700 border border-rose-200/80';
  }
  return 'inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide bg-admin-gray-100 text-admin-gray-600 border border-admin-gray-200/80';
}
