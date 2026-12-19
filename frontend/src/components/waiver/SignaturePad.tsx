import { useRef, type PointerEvent } from 'react';
import { CANVAS_HEIGHT, CANVAS_WIDTH, MAX_LINES, MAX_POINTS, pointCount } from '../../utils/waiver';

interface SignaturePadProps {
  strokes: number[][];
  onChange: (strokes: number[][]) => void;
  label: string;
}

/** Draw with a finger, pen or mouse. People who cannot draw can type their name instead. */
export function SignaturePad({ strokes, onChange, label }: SignaturePadProps) {
  const svg = useRef<SVGSVGElement>(null);
  const drawing = useRef<number | null>(null);
  // Several moves can arrive before React renders again.
  const latest = useRef(strokes);
  latest.current = strokes;

  const point = (event: PointerEvent): [number, number] => {
    const box = svg.current!.getBoundingClientRect();
    const scale = (offset: number, size: number, max: number) =>
      Math.min(max, Math.max(0, Math.round((offset / (size || 1)) * max)));
    return [
      scale(event.clientX - box.left, box.width, CANVAS_WIDTH),
      scale(event.clientY - box.top, box.height, CANVAS_HEIGHT),
    ];
  };

  const update = (next: number[][]) => {
    latest.current = next;
    onChange(next);
  };

  const start = (event: PointerEvent<SVGSVGElement>) => {
    if (drawing.current !== null || latest.current.length >= MAX_LINES) return;
    event.preventDefault();
    drawing.current = event.pointerId;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    update([...latest.current, point(event)]);
  };

  const move = (event: PointerEvent<SVGSVGElement>) => {
    if (drawing.current !== event.pointerId || pointCount(latest.current) >= MAX_POINTS) return;
    const line = latest.current[latest.current.length - 1];
    const [x, y] = point(event);
    const [lastX, lastY] = line.slice(-2);
    if (Math.abs(x - lastX) + Math.abs(y - lastY) < 4) return;
    update([...latest.current.slice(0, -1), [...line, x, y]]);
  };

  const end = (event: PointerEvent<SVGSVGElement>) => {
    if (drawing.current === event.pointerId) drawing.current = null;
  };

  return (
    <div className="flex flex-col gap-2">
      <svg
        ref={svg}
        role="img"
        aria-label={label}
        viewBox={`0 0 ${CANVAS_WIDTH} ${CANVAS_HEIGHT}`}
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
        className="aspect-[5/2] w-full cursor-crosshair touch-none select-none rounded-xl border-2 border-dashed border-stone-400 bg-white"
        fill="none"
        stroke="#0B1F17"
        strokeWidth={6}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {strokes.length === 0 && (
          <text
            x={CANVAS_WIDTH / 2}
            y={CANVAS_HEIGHT / 2}
            textAnchor="middle"
            dominantBaseline="middle"
            fill="#57534E"
            stroke="none"
            fontSize={48}
          >
            Sign here
          </text>
        )}
        {strokes.map((line, index) => (
          <polyline key={index} points={line.join(' ')} />
        ))}
      </svg>
      <button
        type="button"
        disabled={strokes.length === 0}
        onClick={() => update([])}
        className="min-h-[44px] self-start rounded-lg px-3 font-label text-label-md text-on-surface-variant underline underline-offset-2 disabled:opacity-50"
      >
        Clear drawing
      </button>
    </div>
  );
}
