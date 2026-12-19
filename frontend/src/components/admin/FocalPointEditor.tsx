import { useRef, type KeyboardEvent, type PointerEvent } from 'react';
import type { FocalPoint } from '../../types/brochure';

interface FocalPointEditorProps {
  src: string;
  /** null = the centre (or the saved default, when the caller shows one). */
  value: FocalPoint | null;
  onChange: (next: FocalPoint | null) => void;
  resetLabel?: string;
}

const CENTRE: FocalPoint = { x: 0.5, y: 0.5 };
const KEY_STEP = 0.05;

/** The crops a photo has to survive. The brochure crops with the same CSS rule. */
const CROPS: { label: string; className: string }[] = [
  { label: 'Full page', className: 'aspect-[210/297] h-28' },
  { label: 'Wide band', className: 'aspect-[21/9] h-16' },
  { label: 'Square', className: 'aspect-square h-20' },
];

const clamp = (value: number) => Math.round(Math.min(1, Math.max(0, value)) * 1000) / 1000;
const percent = (value: number) => Math.round(value * 100);

/** Click, drag or use the arrow keys to choose the part of a photo that crops must keep. */
export function FocalPointEditor({
  src,
  value,
  onChange,
  resetLabel = 'Reset to centre',
}: FocalPointEditorProps) {
  const frameRef = useRef<HTMLDivElement>(null);
  const point = value ?? CENTRE;
  const position = `${point.x * 100}% ${point.y * 100}%`;

  const pick = (event: PointerEvent<HTMLDivElement>) => {
    const box = frameRef.current?.getBoundingClientRect();
    if (!box?.width || !box.height) return;
    onChange({
      x: clamp((event.clientX - box.left) / box.width),
      y: clamp((event.clientY - box.top) / box.height),
    });
  };

  const handleKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    const move = {
      ArrowLeft: [-KEY_STEP, 0],
      ArrowRight: [KEY_STEP, 0],
      ArrowUp: [0, -KEY_STEP],
      ArrowDown: [0, KEY_STEP],
    }[event.key];
    if (!move) return;
    event.preventDefault();
    onChange({ x: clamp(point.x + move[0]), y: clamp(point.y + move[1]) });
  };

  return (
    <div className="flex flex-col gap-2" data-testid="focal-point-editor">
      <div
        ref={frameRef}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture?.(event.pointerId);
          pick(event);
        }}
        onPointerMove={(event) => {
          if (event.buttons === 1) pick(event);
        }}
        className="relative w-full touch-none cursor-crosshair select-none overflow-hidden rounded-md bg-admin-gray-100"
      >
        <img src={src} alt="" draggable={false} className="block h-auto w-full" />
        <button
          type="button"
          aria-label={`Focal point: ${percent(point.x)}% across, ${percent(point.y)}% down. Use the arrow keys to move it.`}
          onKeyDown={handleKey}
          style={{ left: `${point.x * 100}%`, top: `${point.y * 100}%` }}
          className="absolute flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
        >
          <span className="h-5 w-5 rounded-full border-2 border-white bg-admin-green-700/60 shadow-[0_0_0_2px_rgb(0_0_0/0.45)]" />
        </button>
      </div>
      <div className="flex flex-wrap items-end gap-3" aria-label="Crop preview" role="group">
        {CROPS.map((crop) => (
          <figure key={crop.label} className="flex flex-col gap-1">
            <img
              src={src}
              alt=""
              className={`rounded object-cover ${crop.className}`}
              style={{ objectPosition: position }}
            />
            <figcaption className="font-body text-body-sm text-admin-gray-500">{crop.label}</figcaption>
          </figure>
        ))}
      </div>
      <button
        type="button"
        disabled={value === null}
        onClick={() => onChange(null)}
        className="min-h-[44px] self-start rounded-md border border-admin-gray-200 px-3 font-label text-label-sm text-admin-gray-900 disabled:opacity-50"
      >
        {resetLabel}
      </button>
    </div>
  );
}
