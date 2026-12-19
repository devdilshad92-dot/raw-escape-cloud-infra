import { useState } from 'react';
import type { SectionChoice, SectionOffer } from '../../../utils/trekSections';
import { TrekDialog } from './TrekDialog';
import { PRIMARY_BTN, SECONDARY_BTN } from './styles';

interface ApplySectionsDialogProps {
  title: string;
  description: string;
  offers: SectionOffer[];
  onApply: (choices: Record<string, SectionChoice>) => void;
  onClose: () => void;
}

/** Shows what each section holds now and would become. Filled sections are kept by default. */
export function ApplySectionsDialog({
  title,
  description,
  offers,
  onApply,
  onClose,
}: ApplySectionsDialogProps) {
  const [choices, setChoices] = useState<Record<string, SectionChoice>>(() =>
    Object.fromEntries(offers.map((o) => [o.key, o.defaultOn ? 'replace' : 'keep'])),
  );
  const chosen = offers.filter((o) => choices[o.key] !== 'keep').length;
  return (
    <TrekDialog
      title={title}
      description={description}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className={SECONDARY_BTN}>
            Cancel
          </button>
          <button type="button" disabled={chosen === 0} onClick={() => onApply(choices)} className={PRIMARY_BTN}>
            {chosen === 0 ? 'Choose a section' : `Fill ${chosen} ${chosen === 1 ? 'section' : 'sections'}`}
          </button>
        </>
      }
    >
      {offers.length === 0 && <p className="text-sm text-admin-gray-600">There is nothing to copy here.</p>}
      <ul className="flex flex-col gap-3">
        {offers.map((offer) => {
          const options: [SectionChoice, string][] = offer.current
            ? [
                ['keep', 'Keep mine'],
                ['replace', 'Replace'],
              ]
            : [
                ['replace', 'Fill'],
                ['keep', 'Skip'],
              ];
          if (offer.current && offer.canAppend) options.push(['append', 'Add after my days']);
          return (
            <li key={offer.key} className="rounded-xl border border-admin-gray-200 p-3">
              <fieldset className="min-w-0">
                <legend className="text-sm font-semibold text-admin-gray-900">{offer.label}</legend>
                {offer.current && (
                  <p className="mt-1 break-words text-sm text-admin-gray-600">Now: {offer.current}</p>
                )}
                <p className="mt-1 break-words text-sm text-admin-gray-800">New: {offer.next}</p>
                <div className="mt-1 flex flex-wrap gap-x-5">
                  {options.map(([value, label]) => (
                    <label key={value} className="inline-flex min-h-[44px] items-center gap-2 text-sm text-admin-gray-900">
                      <input
                        type="radio"
                        name={`apply-${offer.key}`}
                        checked={choices[offer.key] === value}
                        onChange={() => setChoices((prev) => ({ ...prev, [offer.key]: value }))}
                        className="h-5 w-5 accent-primary"
                      />
                      {label}
                    </label>
                  ))}
                </div>
              </fieldset>
            </li>
          );
        })}
      </ul>
    </TrekDialog>
  );
}
