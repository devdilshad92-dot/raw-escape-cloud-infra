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
  'inline-flex items-center justify-center min-h-[44px] md:min-h-0 border border-admin-gray-300 bg-white hover:border-admin-green-700 hover:text-admin-green-800 text-admin-gray-800 text-xs font-semibold rounded-lg px-3.5 md:px-2.5 py-2 md:py-1.5 transition-colors disabled:opacity-50';
export const ADMIN_FIELD_LABEL =
  'font-label text-label-sm font-medium text-admin-gray-700';
export const ADMIN_FIELD_INPUT =
  'w-full rounded-lg border border-admin-gray-200 bg-white px-3 py-2 text-admin-gray-900 placeholder:text-admin-gray-400 focus:border-admin-green-700 focus:outline-none focus:ring-2 focus:ring-admin-green-700/20';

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
    return 'inline-flex items-center rounded-full px-2.5 py-0.5 font-mono text-[11px] font-medium uppercase tracking-[0.04em] bg-admin-green-100 text-admin-green-700';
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
    return 'inline-flex items-center rounded-full px-2.5 py-0.5 font-mono text-[11px] font-medium uppercase tracking-[0.04em] bg-warning-container text-warning';
  }
  if (s === 'CANCELLED' || s === 'PAYMENT_FAILED' || s === 'REFUNDED') {
    return 'inline-flex items-center rounded-full px-2.5 py-0.5 font-mono text-[11px] font-medium uppercase tracking-[0.04em] bg-error-container text-danger-ink';
  }
  return 'inline-flex items-center rounded-full px-2.5 py-0.5 font-mono text-[11px] font-medium uppercase tracking-[0.04em] bg-admin-gray-200/70 text-admin-gray-700';
}

/*
 * Responsive data table: a normal table from `md` up; below it each row becomes a stacked
 * card and every cell shows its column name from `data-label`. One DOM for both layouts.
 */
export const RT_WRAP =
  'md:bg-white md:border md:border-admin-gray-200 md:rounded-2xl md:shadow-[0_2px_12px_rgba(25,28,27,0.04)] md:overflow-hidden';
export const RT_TABLE = 'block w-full text-left border-collapse md:table';
export const RT_THEAD = 'hidden md:table-header-group';
export const RT_TBODY =
  'block space-y-3 md:space-y-0 md:table-row-group md:divide-y md:divide-admin-gray-100';
export const RT_TR =
  'block rounded-2xl border border-admin-gray-200 bg-white p-4 md:table-row md:rounded-none md:border-0 md:bg-transparent md:p-0 md:hover:bg-admin-gray-50 transition-colors';
/** Title cell: full-width heading on phones, plain cell on desktop. */
export const RT_TD_TITLE = 'block pb-2 md:table-cell md:py-4 md:px-5 md:pb-4';
/** Data cell: "LABEL  value" row on phones (label from data-label), plain cell on desktop. */
export const RT_TD =
  'flex items-start justify-between gap-4 py-1.5 text-right md:table-cell md:py-4 md:px-5 md:text-left before:shrink-0 before:content-[attr(data-label)] before:font-mono before:text-[11px] before:uppercase before:tracking-[0.06em] before:text-admin-gray-500 before:pt-0.5 md:before:content-none';
/** Actions cell: full-width button row on phones. */
export const RT_TD_ACTIONS =
  'flex flex-wrap gap-2 pt-3 mt-2 border-t border-admin-gray-100 md:table-cell md:border-0 md:mt-0 md:py-4 md:px-5 md:text-right';
