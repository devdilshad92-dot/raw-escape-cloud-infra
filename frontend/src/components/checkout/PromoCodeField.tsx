import { useId, useState } from 'react';

interface PromoCodeFieldProps {
  appliedCode: string | null;
  /** Discount the server quoted for the applied code; null while checking. */
  discountFormatted: string | null;
  error: string | null;
  isChecking: boolean;
  disabled?: boolean;
  label?: string;
  placeholder?: string;
  onApply: (code: string) => void;
  onRemove: () => void;
}

/**
 * Promo / referral code entry for checkout. Enter applies the code instead of submitting the
 * reservation form.
 */
export function PromoCodeField({
  appliedCode,
  discountFormatted,
  error,
  isChecking,
  disabled = false,
  label = 'Promo code (optional)',
  placeholder = '',
  onApply,
  onRemove,
}: PromoCodeFieldProps) {
  const inputId = useId();
  const errorId = useId();
  const [draft, setDraft] = useState('');

  const apply = () => {
    const code = draft.trim().toUpperCase();
    if (code) onApply(code);
  };

  if (appliedCode && !error) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-gutter-sm p-gutter-md rounded-md bg-primary-container/40 border border-primary">
        <p className="font-body text-body-md text-on-surface" aria-live="polite">
          <span className="font-mono font-semibold">{appliedCode}</span>{' '}
          {isChecking
            ? 'checking…'
            : discountFormatted
              ? `applied: you save ${discountFormatted}`
              : 'will be checked when you reserve'}
        </p>
        <button
          type="button"
          onClick={() => {
            setDraft('');
            onRemove();
          }}
          disabled={disabled}
          className="min-h-[36px] px-gutter-sm rounded-md border border-outline-variant font-label text-label-sm"
        >
          Remove
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-gutter-xs">
      <label htmlFor={inputId} className="font-label text-label-sm text-on-surface-variant">
        {label}
      </label>
      <div className="flex gap-gutter-xs">
        <input
          id={inputId}
          type="text"
          value={draft}
          placeholder={placeholder}
          maxLength={32}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          disabled={disabled}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? errorId : undefined}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              apply();
            }
          }}
          className="flex-1 min-h-[44px] rounded-md border border-outline-variant bg-surface px-gutter-md font-mono text-body-md uppercase text-on-surface"
        />
        <button
          type="button"
          onClick={apply}
          disabled={disabled || !draft.trim()}
          className="min-h-[44px] px-gutter-md rounded-md border border-primary text-primary font-label text-label-lg disabled:opacity-50"
        >
          Apply
        </button>
      </div>
      {error && (
        <p id={errorId} role="alert" className="font-body text-body-sm text-error">
          {error}{' '}
          <button type="button" onClick={onRemove} className="underline">
            Clear
          </button>
        </p>
      )}
    </div>
  );
}
