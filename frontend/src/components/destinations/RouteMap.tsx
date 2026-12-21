import { useState } from 'react';
import type { ItineraryDay } from '../../types/landing';

export function RouteMap({ days }: { days: ItineraryDay[] }) {
  const [selected, setSelected] = useState(0);
  const pins = days.flatMap(({ day, title, routePin }) =>
    routePin ? [{ day, title, ...routePin }] : []);
  if (!pins.length) return null;
  const active = pins[selected] ?? pins[0];
  const origin = pins[0];
  const cos = Math.cos(origin.latitude * Math.PI / 180);
  const offsets = pins.map(pin => ({
    ...pin,
    x: ((pin.longitude - origin.longitude + 540) % 360 - 180) * cos,
    y: origin.latitude - pin.latitude,
  }));
  const xs = offsets.map(p => p.x);
  const ys = offsets.map(p => p.y);
  const width = Math.max(...xs) - Math.min(...xs);
  const height = Math.max(...ys) - Math.min(...ys);
  const scale = Math.min(520 / (width || 1e-9), 180 / (height || 1e-9));
  const points = offsets.map(p => ({
    ...p,
    left: 300 + (p.x - Math.min(...xs) - width / 2) * scale,
    top: 130 + (p.y - Math.min(...ys) - height / 2) * scale,
  }));

  return (
    <section aria-label="Route landmarks" className="my-6 overflow-hidden rounded-3xl border border-champagne/40 bg-white">
      <div className="relative bg-pine-gradient text-white">
        <svg viewBox="0 0 600 260" aria-hidden="true" className="block w-full">
          {Array.from({ length: 14 }, (_, i) => (
            <path key={i} d={`M${i*50} 0v260 M0 ${i*50}h600`} stroke="currentColor" opacity=".07" />
          ))}
          <polyline points={points.map(p => p.left + ',' + p.top).join(' ')} stroke="#DAB783"
            fill="none" strokeWidth="3" strokeDasharray="6 6" />
          <text x="564" y="24" fill="currentColor" fontSize="16">N ↑</text>
        </svg>
        {points.map((point, i) => (
          <button key={point.day} type="button" aria-label={`Map pin for day ${point.day}`}
            aria-pressed={point.day === active.day} onClick={() => setSelected(i)}
            style={{ left: point.left / 6 + '%', top: point.top / 2.6 + '%' }}
            className="absolute grid h-11 w-11 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full focus-visible:z-20 focus-visible:outline focus-visible:outline-white aria-pressed:z-10">
            <span className={`grid h-7 w-7 place-items-center rounded-full border font-mono text-sm ${point.day === active.day ? 'border-white bg-white text-primary' : 'border-champagne bg-primary text-white'}`}>{point.day}</span>
          </button>
        ))}
      </div>
      <div className="space-y-3 p-4">
        <div className="flex flex-wrap gap-2">
          {pins.map((pin, i) => (
            <button type="button" key={pin.day} onClick={() => setSelected(i)}
              aria-pressed={pin.day === active.day}
              className="min-h-[44px] rounded-full border border-champagne/40 px-4 text-sm text-primary aria-pressed:bg-primary aria-pressed:text-white">
              Day {pin.day}
            </button>
          ))}
        </div>
        <p aria-live="polite" className="font-headline text-xl text-primary">{active.title}</p>
        <a href={`https://www.google.com/maps/search/?api=1&query=${active.latitude},${active.longitude}`}
          target="_blank" rel="noopener noreferrer" className="inline-block text-sm font-semibold text-champagne-ink underline">
          Open day {active.day} in Google Maps
        </a>
        <p className="text-xs text-on-surface-variant">Landmarks in itinerary order. Dashed lines connect stops and do not show the walking trail.</p>
      </div>
    </section>
  );
}
