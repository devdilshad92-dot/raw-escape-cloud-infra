import { useId, useState } from 'react';
import type { Completeness, CompletenessItem, CompletenessLevel } from '../../../utils/trekCompleteness';
import type { TrekAdviceItem } from '../../../utils/trekAdvice';

interface TrekProgressProps {
  completeness: Completeness;
  advice: TrekAdviceItem[];
  onOpen: (item: Pick<CompletenessItem, 'tab' | 'focusSelector'>) => void;
}

const LEVELS: [CompletenessLevel, string][] = [
  ['save', 'Needed to save'],
  ['publish', 'Needed to publish'],
  ['recommended', 'Recommended'],
  ['optional', 'Optional'],
];
const ITEM_BTN =
  'min-h-[44px] max-w-full rounded-lg border border-admin-gray-200 bg-white px-3 py-2 text-left text-sm text-admin-gray-900 hover:border-admin-green-700';

/** How complete the trek is, what is missing, and hints worth a second look. */
export function TrekProgress({ completeness, advice, onOpen }: TrekProgressProps) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const { items, percent } = completeness;
  const missing = items.filter((item) => !item.done);
  const counted = missing.filter((item) => item.level !== 'optional').length;
  const summary = [
    counted === 0 ? 'Nothing missing' : `${counted} missing`,
    advice.length > 0 && `${advice.length} worth checking`,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <section aria-label="Trek progress" className="rounded-2xl border border-admin-gray-200 bg-white p-3 sm:px-4">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm text-admin-gray-800">
            <span className="font-semibold tabular-nums text-admin-gray-900">{percent}% complete</span>
            <span className="text-admin-gray-600"> · {summary}</span>
          </p>
          <div
            role="progressbar"
            aria-label="Trek completeness"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            className="mt-2 h-2 overflow-hidden rounded-full bg-admin-gray-200"
          >
            <div
              className="h-full origin-left rounded-full bg-admin-green-700 transition-transform motion-reduce:transition-none"
              style={{ transform: `scaleX(${percent / 100})` }}
            />
          </div>
        </div>
        {(missing.length > 0 || advice.length > 0) && (
          <button
            type="button"
            aria-expanded={open}
            aria-controls={panelId}
            onClick={() => setOpen((value) => !value)}
            className="min-h-[44px] shrink-0 rounded-xl border border-admin-gray-300 bg-white px-3 text-sm font-semibold text-admin-gray-800"
          >
            {open ? 'Hide' : 'Show'}
          </button>
        )}
      </div>
      <div id={panelId} className={open ? 'mt-3 flex flex-col gap-3' : 'hidden'}>
        {LEVELS.map(([level, label]) => {
          const rows = missing.filter((item) => item.level === level);
          if (rows.length === 0) return null;
          return (
            <div key={level}>
              <h3 className="text-xs font-semibold text-admin-gray-600">{label}</h3>
              <ul className="mt-1 flex flex-wrap gap-2">
                {rows.map((item) => (
                  <li key={item.key} className="max-w-full">
                    <button type="button" onClick={() => onOpen(item)} className={ITEM_BTN}>
                      {item.label}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
        {advice.length > 0 && (
          <div>
            <h3 className="text-xs font-semibold text-admin-gray-600">
              Worth checking (these do not stop you saving)
            </h3>
            <ul className="mt-1 flex flex-col gap-2">
              {advice.map((item) => (
                <li key={item.key}>
                  <button type="button" onClick={() => onOpen(item)} className={`${ITEM_BTN} w-full break-words`}>
                    {item.message}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}
