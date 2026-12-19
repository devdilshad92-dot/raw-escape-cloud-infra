import type {
  BillingKind,
  BillingPaymentStatus,
  BillingState,
} from '../types/billing';

export const BILLING_KIND_LABELS: Record<BillingKind, string> = {
  INVOICE: 'Invoice',
  PAYMENT_RECEIPT: 'Payment receipt',
  REFUND_RECEIPT: 'Refund receipt',
};

export const BILLING_STATE_LABELS: Record<BillingState, string> = {
  DRAFT: 'Draft',
  ISSUED: 'Issued',
  VOID: 'Void',
};

export const BILLING_PAYMENT_STATUS_LABELS: Record<BillingPaymentStatus, string> = {
  UNPAID: 'Unpaid',
  PARTIALLY_PAID: 'Partially paid',
  PAID: 'Paid',
  PARTIALLY_REFUNDED: 'Partially refunded',
  REFUNDED: 'Refunded',
};

export const BILLING_AUDIT_ACTION_LABELS: Record<string, string> = {
  'billing.document_drafted': 'Draft saved',
  'billing.document_issued': 'Issued',
  'billing.document_draft_deleted': 'Draft deleted',
  'billing.document_voided': 'Voided',
  'billing.document_corrected': 'Corrected',
  'billing.document_shared': 'Share link created',
  'billing.document_unshared': 'Share link turned off',
};

const BADGE_BASE =
  'inline-flex items-center rounded-full px-2.5 py-0.5 font-mono text-[11px] font-medium whitespace-nowrap';

export function billingStateBadgeClass(state: BillingState): string {
  switch (state) {
    case 'ISSUED':
      return `${BADGE_BASE} bg-admin-green-100 text-admin-green-700`;
    case 'DRAFT':
      return `${BADGE_BASE} bg-warning-container text-warning`;
    case 'VOID':
      return `${BADGE_BASE} bg-error-container text-danger-ink`;
  }
}

export function billingPaymentBadgeClass(status: BillingPaymentStatus): string {
  switch (status) {
    case 'PAID':
      return `${BADGE_BASE} bg-emerald-50 text-emerald-800 border border-emerald-200`;
    case 'PARTIALLY_PAID':
      return `${BADGE_BASE} bg-amber-50 text-amber-800 border border-amber-200`;
    case 'PARTIALLY_REFUNDED':
      return `${BADGE_BASE} bg-sky-50 text-sky-800 border border-sky-200`;
    case 'REFUNDED':
      return `${BADGE_BASE} bg-rose-50 text-rose-800 border border-rose-200`;
    case 'UNPAID':
      return `${BADGE_BASE} bg-admin-gray-100 text-admin-gray-700 border border-admin-gray-200`;
  }
}

export function billingKindLabel(kind: string): string {
  return BILLING_KIND_LABELS[kind as BillingKind] ?? 'Document';
}

export function billingStateLabel(state: string): string {
  return BILLING_STATE_LABELS[state as BillingState] ?? state;
}

export function billingPaymentStatusLabel(status: string): string {
  return BILLING_PAYMENT_STATUS_LABELS[status as BillingPaymentStatus] ?? status;
}

export function billingAuditActionLabel(action: string): string {
  return BILLING_AUDIT_ACTION_LABELS[action] ?? action.replace(/^billing\./, '').replace(/_/g, ' ');
}

export function billingPurposeLabel(purpose: string): string {
  switch (purpose) {
    case 'BOOKING':
      return 'Booking payment';
    case 'BALANCE':
      return 'Balance payment';
    case 'ADDONS':
      return 'Gear add-ons';
    default:
      return purpose.replace(/_/g, ' ');
  }
}

export function formatRateBps(rateBps: number): string {
  const pct = rateBps / 100;
  return `${Number.isInteger(pct) ? pct : Number(pct.toFixed(2))}%`;
}

export function parseRatePercentToBps(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d{1,2}(\.\d{1,2})?$/.test(trimmed)) return null;
  const bps = Math.round(Number(trimmed) * 100);
  return bps >= 1 && bps <= 4000 ? bps : null;
}

export function isTaxReviewRequiredError(message: string): boolean {
  const lower = message.toLowerCase();
  return lower.includes('straddles') || lower.includes('taxtreatment') || lower.includes('accounting review');
}

export function isDraftExistsError(message: string): boolean {
  return message.toLowerCase().includes('draft invoice already exists');
}

/**
 * Open a PDF blob in a new browser tab that was opened synchronously before an await.
 * Revokes the object URL after a generous delay so print preview can finish loading.
 */
export async function openPdfInNewTab(loadBlob: () => Promise<Blob>): Promise<void> {
  const win = window.open('', '_blank');
  if (!win) {
    throw new Error('Allow pop-ups for this site to preview or print the PDF.');
  }
  win.opener = null;
  try {
    const blob = await loadBlob();
    const url = URL.createObjectURL(blob);
    win.location.href = url;
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (err) {
    win.close();
    throw err;
  }
}
