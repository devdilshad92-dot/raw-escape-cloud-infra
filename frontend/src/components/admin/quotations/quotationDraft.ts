import type {
  QuotationInstalment,
  QuotationItem,
  QuotationOptionInput,
  QuotationResponse,
} from '../../../types/customers';

/** Limits enforced again by `app/schemas/quotations.py`. */
export const MAX_OPTIONS = 4;
export const MAX_INSTALMENTS = 6;

export interface LineDraft {
  key: string;
  label: string;
  quantity: string;
  unitAmountInr: string;
}

export interface OptionDraft {
  key: string;
  name: string;
  description: string;
  recommended: boolean;
  items: LineDraft[];
  discountInr: string;
}

export interface InstalmentDraft {
  key: string;
  label: string;
  percent: string;
  dueDate: string;
}

let sequence = 0;
export const draftKey = (): string => `draft-${(sequence += 1)}`;

export function parseNonNegInt(raw: string): number {
  const n = Number.parseInt(raw.trim(), 10);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

export function parsePosInt(raw: string, fallback = 1): number {
  const n = Number.parseInt(raw.trim(), 10);
  return Number.isFinite(n) && n >= 1 ? n : fallback;
}

export const digitsOnly = (raw: string): string => raw.replace(/[^\d]/g, '');

export function formatInr(amount: number): string {
  return `₹${amount.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
}

export const hasActiveLink = (quotation: QuotationResponse): boolean =>
  quotation.shareExpiresAt !== null && new Date(quotation.shareExpiresAt) > new Date();

export const toLineDrafts = (items: QuotationItem[]): LineDraft[] =>
  items.map((item) => ({
    key: draftKey(),
    label: item.label,
    quantity: String(item.quantity),
    unitAmountInr: String(item.unitAmountInr),
  }));

export const emptyLine = (): LineDraft => ({
  key: draftKey(),
  label: '',
  quantity: '1',
  unitAmountInr: '0',
});

/** A copy with new row keys, so editing one package never edits another. */
export const copyLines = (lines: LineDraft[]): LineDraft[] =>
  lines.map((line) => ({ ...line, key: draftKey() }));

export const toItems = (lines: LineDraft[]): QuotationItem[] =>
  lines.map((line) => ({
    label: line.label.trim(),
    quantity: parsePosInt(line.quantity, 0),
    unitAmountInr: parseNonNegInt(line.unitAmountInr),
  }));

export const subtotalOf = (lines: LineDraft[]): number =>
  toItems(lines).reduce((sum, item) => sum + item.quantity * item.unitAmountInr, 0);

export const totalOf = (lines: LineDraft[], discountInr: string): number =>
  subtotalOf(lines) - parseNonNegInt(discountInr);

export const toOptionDrafts = (quotation: QuotationResponse): OptionDraft[] =>
  quotation.options.map((option) => ({
    key: draftKey(),
    name: option.name,
    description: option.description,
    recommended: option.recommended,
    items: toLineDrafts(option.items),
    discountInr: String(option.discountInr),
  }));

export const toInstalmentDrafts = (quotation: QuotationResponse): InstalmentDraft[] =>
  quotation.paymentSchedule.map((part) => ({
    key: draftKey(),
    label: part.label,
    percent: String(part.percent),
    dueDate: part.dueDate ?? '',
  }));

export const toOptionInputs = (options: OptionDraft[]): QuotationOptionInput[] =>
  options.map((option) => ({
    name: option.name.trim(),
    description: option.description.trim(),
    recommended: option.recommended,
    items: toItems(option.items),
    discountInr: parseNonNegInt(option.discountInr),
  }));

export const toInstalments = (schedule: InstalmentDraft[]): QuotationInstalment[] =>
  schedule.map((part) => ({
    label: part.label.trim(),
    percent: parsePosInt(part.percent, 0),
    dueDate: part.dueDate || null,
  }));

const badLines = (lines: LineDraft[]): boolean =>
  toItems(lines).some((item) => !item.label || item.quantity < 1);

/** First problem with the offer in plain words, or null. The server checks all of it again. */
export function offerError(
  items: LineDraft[],
  discountInr: string,
  options: OptionDraft[],
  schedule: InstalmentDraft[],
): string | null {
  if (options.length === 0) {
    if (badLines(items)) {
      return 'Every line item needs a description and a quantity of at least 1.';
    }
    if (totalOf(items, discountInr) < 0) return 'Discount cannot exceed the subtotal.';
  } else {
    const names = options.map((option) => option.name.trim().toLowerCase());
    if (names.some((name) => !name)) return 'Give every package a name.';
    if (new Set(names).size !== names.length) return 'Each package needs its own name.';
    for (const option of options) {
      if (badLines(option.items)) {
        return `${option.name.trim()}: every line item needs a description and a quantity of at least 1.`;
      }
      if (totalOf(option.items, option.discountInr) < 0) {
        return `${option.name.trim()}: discount cannot exceed the subtotal.`;
      }
    }
  }
  if (schedule.length > 0) {
    const parts = toInstalments(schedule);
    if (parts.some((part) => !part.label || part.percent < 1)) {
      return 'Every payment needs a label and a percentage.';
    }
    if (parts.reduce((sum, part) => sum + part.percent, 0) !== 100) {
      return 'The payment schedule must add up to 100%.';
    }
    const dates = parts.flatMap((part) => (part.dueDate ? [part.dueDate] : []));
    if (dates.some((date, index) => index > 0 && date < dates[index - 1])) {
      return 'List the payments in the order they are due.';
    }
  }
  return null;
}
