import { ArrowDown, ArrowUp } from 'lucide-react';
import { useState } from 'react';
import type { BrochureSectionKey } from '../../../types/brochure';
import { completeSectionOrder, SIGNATURE_SECTIONS } from '../../../utils/brochureForm';

const LABELS = new Map(SIGNATURE_SECTIONS.map((section) => [section.key, section.label]));
const MOVE =
  'inline-flex h-11 w-11 items-center justify-center rounded-md border border-admin-gray-200 bg-white text-admin-gray-900 hover:bg-admin-gray-100 disabled:opacity-40';

interface SectionOrderFieldProps {
  order: BrochureSectionKey[];
  onChange: (order: BrochureSectionKey[]) => void;
}

/** Page order of the Signature design, changed with buttons so it works by touch and keyboard. */
export function SectionOrderField({ order, onChange }: SectionOrderFieldProps) {
  const [announcement, setAnnouncement] = useState('');
  const move = (index: number, step: -1 | 1) => {
    const next = [...order];
    [next[index], next[index + step]] = [next[index + step], next[index]];
    onChange(next);
    setAnnouncement(`${LABELS.get(order[index])} moved to position ${index + step + 1}.`);
  };

  return (
    <fieldset className="flex flex-col gap-gutter-xs">
      <legend className="mb-gutter-xs font-label text-label-lg text-admin-gray-900">
        Page order
      </legend>
      <p className="font-body text-body-sm text-admin-gray-500">
        The cover and the journey come first and the closing page last. Pages that are switched off
        or empty are skipped.
      </p>
      <ol className="flex flex-col gap-1.5">
        {order.map((key, index) => (
          <li
            key={key}
            className="flex items-center gap-2 rounded-md border border-admin-gray-200 bg-white py-1 pl-3 pr-1 font-body text-body-md text-admin-gray-900"
          >
            <span className="w-5 tabular-nums text-admin-gray-500">{index + 1}</span>
            <span className="min-w-0 flex-1">{LABELS.get(key)}</span>
            <button
              type="button"
              aria-label={`Move ${LABELS.get(key)} up`}
              disabled={index === 0}
              onClick={() => move(index, -1)}
              className={MOVE}
            >
              <ArrowUp className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label={`Move ${LABELS.get(key)} down`}
              disabled={index === order.length - 1}
              onClick={() => move(index, 1)}
              className={MOVE}
            >
              <ArrowDown className="h-4 w-4" aria-hidden="true" />
            </button>
          </li>
        ))}
      </ol>
      <button
        type="button"
        onClick={() => {
          onChange(completeSectionOrder());
          setAnnouncement('Usual page order restored.');
        }}
        className="min-h-[44px] self-start rounded-md border border-admin-gray-200 px-gutter-sm font-label text-label-sm"
      >
        Use the usual order
      </button>
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </fieldset>
  );
}
