import { MAX_SPLIT_TRAVELLERS } from '../../utils/costSplit';

interface TravellerStepperProps {
  travellers: number;
  onChange: (travellers: number) => void;
  testId?: string;
}

const BUTTON =
  'h-11 w-11 rounded-md border border-outline-variant bg-surface-container-low font-label text-title-md text-on-surface disabled:opacity-40';

/** Group size from 1 to the largest group checkout accepts. */
export function TravellerStepper({ travellers, onChange, testId }: TravellerStepperProps) {
  return (
    <div className="flex items-center gap-gutter-sm">
      <span className="font-label text-label-md text-on-surface-variant">Travellers</span>
      <button
        type="button"
        aria-label="Fewer travellers"
        disabled={travellers <= 1}
        onClick={() => onChange(Math.max(1, travellers - 1))}
        className={BUTTON}
      >
        −
      </button>
      <span
        data-testid={testId}
        aria-live="polite"
        className="w-6 text-center font-mono text-title-sm tabular-nums"
      >
        {travellers}
      </span>
      <button
        type="button"
        aria-label="More travellers"
        disabled={travellers >= MAX_SPLIT_TRAVELLERS}
        onClick={() => onChange(Math.min(MAX_SPLIT_TRAVELLERS, travellers + 1))}
        className={BUTTON}
      >
        +
      </button>
    </div>
  );
}
