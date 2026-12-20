import { Plus, Trash2 } from 'lucide-react';
import {
  copyLines,
  digitsOnly,
  draftKey,
  emptyLine,
  formatInr,
  MAX_INSTALMENTS,
  MAX_OPTIONS,
  parseNonNegInt,
  totalOf,
  type InstalmentDraft,
  type LineDraft,
  type OptionDraft,
} from './quotationDraft';

const INPUT =
  'min-h-[44px] w-full rounded-lg border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900';
const NUMBER = `${INPUT} font-mono tabular-nums`;
const LABEL = 'text-[11px] font-medium text-admin-gray-600';
const LEGEND =
  'font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-admin-gray-600';
const ADD =
  'inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-admin-gray-300 bg-white px-3 font-label text-xs font-semibold text-admin-gray-900 hover:bg-admin-gray-100 disabled:opacity-40 md:min-h-[36px]';
const REMOVE =
  'inline-flex h-11 w-11 items-center justify-center rounded-lg border border-admin-gray-200 bg-white text-admin-gray-600 hover:text-error disabled:opacity-40';

interface LineItemsFieldProps {
  lines: LineDraft[];
  onChange: (lines: LineDraft[]) => void;
  /** Names the package in labels when there is more than one set of line items. */
  context?: string;
}

export function LineItemsField({ lines, onChange, context }: LineItemsFieldProps) {
  const suffix = context ? ` for ${context}` : '';
  const update = (key: string, patch: Partial<LineDraft>) =>
    onChange(lines.map((line) => (line.key === key ? { ...line, ...patch } : line)));

  return (
    <fieldset className="min-w-0 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <legend className={LEGEND}>Line items</legend>
        <button
          type="button"
          aria-label={context ? `Add item${suffix}` : undefined}
          onClick={() => onChange([...lines, emptyLine()])}
          className={ADD}
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          Add item
        </button>
      </div>
      <div className="space-y-2">
        {lines.map((line, idx) => (
          <div
            key={line.key}
            className="grid grid-cols-[1fr_1fr_auto] gap-2 rounded-xl border border-admin-gray-200 bg-admin-gray-50/60 p-3 sm:grid-cols-[1fr_5rem_7rem_auto]"
          >
            <label className="col-span-3 flex flex-col gap-1 sm:col-span-1">
              <span className={LABEL}>
                Description {idx + 1}
                <span className="sr-only">{suffix}</span>
              </span>
              <input
                type="text"
                required
                maxLength={120}
                value={line.label}
                onChange={(e) => update(line.key, { label: e.target.value })}
                placeholder="e.g. Trek package per seat"
                className={INPUT}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className={LABEL}>Qty</span>
              <input
                type="text"
                inputMode="numeric"
                required
                value={line.quantity}
                onChange={(e) => update(line.key, { quantity: digitsOnly(e.target.value) })}
                className={NUMBER}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className={LABEL}>Unit (₹)</span>
              <input
                type="text"
                inputMode="numeric"
                required
                value={line.unitAmountInr}
                onChange={(e) => update(line.key, { unitAmountInr: digitsOnly(e.target.value) })}
                className={NUMBER}
              />
            </label>
            <div className="flex items-end">
              <button
                type="button"
                aria-label={`Remove line item ${idx + 1}${suffix}`}
                disabled={lines.length <= 1}
                onClick={() => onChange(lines.filter((item) => item.key !== line.key))}
                className={REMOVE}
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        ))}
      </div>
    </fieldset>
  );
}

interface PackageOptionsFieldProps {
  options: OptionDraft[];
  onChange: (options: OptionDraft[]) => void;
  /** Back to one price, keeping the given package's lines. */
  onSinglePrice: (kept: OptionDraft) => void;
}

export function PackageOptionsField({
  options,
  onChange,
  onSinglePrice,
}: PackageOptionsFieldProps) {
  const update = (key: string, patch: Partial<OptionDraft>) =>
    onChange(options.map((option) => (option.key === key ? { ...option, ...patch } : option)));
  const remove = (key: string) => {
    const rest = options.filter((option) => option.key !== key);
    if (rest.length < 2) onSinglePrice(rest[0]);
    else onChange(rest);
  };

  return (
    <fieldset className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <legend className={LEGEND}>Package options</legend>
        <button
          type="button"
          disabled={options.length >= MAX_OPTIONS}
          onClick={() => {
            const last = options[options.length - 1];
            onChange([
              ...options,
              {
                key: draftKey(),
                name: '',
                description: '',
                recommended: false,
                items: copyLines(last.items),
                discountInr: last.discountInr,
              },
            ]);
          }}
          className={ADD}
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          Add package
        </button>
      </div>
      <p className="text-xs text-admin-gray-500">
        The customer picks one. Until then the quotation total is the recommended package, or the
        first one.
      </p>
      {options.map((option, idx) => {
        const title = option.name.trim() || `Package ${idx + 1}`;
        const total = totalOf(option.items, option.discountInr);
        return (
          <div
            key={option.key}
            role="group"
            aria-label={title}
            className="space-y-3 rounded-xl border border-admin-gray-300 p-3"
          >
            <div className="flex items-end gap-2">
              <label className="flex min-w-0 flex-1 flex-col gap-1">
                <span className={LABEL}>Package {idx + 1} name</span>
                <input
                  type="text"
                  required
                  maxLength={60}
                  value={option.name}
                  onChange={(e) => update(option.key, { name: e.target.value })}
                  placeholder="e.g. Comfort"
                  className={INPUT}
                />
              </label>
              <button
                type="button"
                aria-label={`Remove ${title}`}
                onClick={() => remove(option.key)}
                className={REMOVE}
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <label className="flex flex-col gap-1">
              <span className={LABEL}>Package {idx + 1} description (optional)</span>
              <input
                type="text"
                maxLength={240}
                value={option.description}
                onChange={(e) => update(option.key, { description: e.target.value })}
                className={INPUT}
              />
            </label>
            <label className="flex min-h-[44px] items-center gap-2 text-sm text-admin-gray-800">
              <input
                type="checkbox"
                checked={option.recommended}
                onChange={(e) =>
                  onChange(
                    options.map((item) => ({
                      ...item,
                      recommended: item.key === option.key && e.target.checked,
                    })),
                  )
                }
                className="h-5 w-5 accent-admin-green-700"
              />
              Recommend {title}
            </label>
            <LineItemsField
              lines={option.items}
              onChange={(items) => update(option.key, { items })}
              context={title}
            />
            <div className="grid grid-cols-2 items-end gap-3">
              <label className="flex flex-col gap-1">
                <span className={LABEL}>Package {idx + 1} discount (₹)</span>
                <input
                  type="text"
                  inputMode="numeric"
                  value={option.discountInr}
                  onChange={(e) =>
                    update(option.key, { discountInr: digitsOnly(e.target.value) })
                  }
                  className={NUMBER}
                />
              </label>
              <p className="pb-2 text-right">
                <span className="block text-[11px] text-admin-gray-500">Estimate until saved</span>
                <span
                  className={`font-mono text-lg font-bold tabular-nums ${
                    total < 0 ? 'text-error' : 'text-admin-gray-900'
                  }`}
                >
                  {formatInr(total)}
                </span>
              </p>
            </div>
          </div>
        );
      })}
    </fieldset>
  );
}

interface PaymentScheduleFieldProps {
  schedule: InstalmentDraft[];
  onChange: (schedule: InstalmentDraft[]) => void;
}

export function PaymentScheduleField({ schedule, onChange }: PaymentScheduleFieldProps) {
  const sum = schedule.reduce((total, part) => total + parseNonNegInt(part.percent), 0);
  const update = (key: string, patch: Partial<InstalmentDraft>) =>
    onChange(schedule.map((part) => (part.key === key ? { ...part, ...patch } : part)));

  return (
    <fieldset className="min-w-0 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <legend className={LEGEND}>Payment schedule (optional)</legend>
        <button
          type="button"
          disabled={schedule.length >= MAX_INSTALMENTS}
          onClick={() =>
            onChange([
              ...schedule,
              {
                key: draftKey(),
                label: '',
                percent: String(Math.max(0, 100 - sum)),
                dueDate: '',
              },
            ])
          }
          className={ADD}
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          Add payment
        </button>
      </div>
      {schedule.map((part, idx) => (
        <div
          key={part.key}
          className="grid grid-cols-[5rem_1fr_auto] gap-2 rounded-xl border border-admin-gray-200 bg-admin-gray-50/60 p-3 sm:grid-cols-[1fr_5rem_10rem_auto]"
        >
          <label className="col-span-3 flex flex-col gap-1 sm:col-span-1">
            <span className={LABEL}>Payment {idx + 1}</span>
            <input
              type="text"
              required
              maxLength={80}
              value={part.label}
              onChange={(e) => update(part.key, { label: e.target.value })}
              placeholder="e.g. Advance to confirm"
              className={INPUT}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className={LABEL}>Percent</span>
            <input
              type="text"
              inputMode="numeric"
              required
              maxLength={3}
              value={part.percent}
              onChange={(e) => update(part.key, { percent: digitsOnly(e.target.value) })}
              className={NUMBER}
            />
          </label>
          <label className="flex min-w-0 flex-col gap-1">
            <span className={LABEL}>Due date (optional)</span>
            <input
              type="date"
              value={part.dueDate}
              onChange={(e) => update(part.key, { dueDate: e.target.value })}
              className={INPUT}
            />
          </label>
          <div className="flex items-end">
            <button
              type="button"
              aria-label={`Remove payment ${idx + 1}`}
              onClick={() => onChange(schedule.filter((item) => item.key !== part.key))}
              className={REMOVE}
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      ))}
      {schedule.length > 0 && (
        <p className={`text-xs tabular-nums ${sum === 100 ? 'text-success' : 'text-error'}`}>
          {sum}% of 100% planned.
        </p>
      )}
    </fieldset>
  );
}
