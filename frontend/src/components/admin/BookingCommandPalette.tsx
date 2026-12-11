import { Search } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import type { AdminBatch, AdminBookingSummary, AdminTrip } from '../../types/admin';

const MAX_RESULTS = 8;

interface BookingCommandPaletteProps {
  bookings: AdminBookingSummary[];
  batchesById: Map<string, AdminBatch>;
  tripsById: Map<string, AdminTrip>;
  /** Called with the chosen booking; the ledger narrows its search to it. */
  onSelect: (booking: AdminBookingSummary) => void;
}

function bookingLabel(
  booking: AdminBookingSummary,
  batchesById: Map<string, AdminBatch>,
  tripsById: Map<string, AdminTrip>,
): string {
  const batch = batchesById.get(booking.batchId);
  const trip = batch ? tripsById.get(batch.tripId) : undefined;
  const where = trip && batch ? ` (${trip.title} ${batch.batchCode})` : '';
  return `${booking.leadName} • ${booking.publicReference}${where}`;
}

/**
 * ⌘K / Ctrl+K quick finder for the bookings ledger (Stitch Bookings command center):
 * type a name, reference or phone, pick with arrows + Enter.
 */
export function BookingCommandPalette({
  bookings,
  batchesById,
  tripsById,
  onSelect,
}: BookingCommandPaletteProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  useEscapeKey(isOpen, () => setIsOpen(false));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setQuery('');
    setCursor(0);
    inputRef.current?.focus();
  }, [isOpen]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const digits = q.replace(/\D/g, '');
    const matches = q
      ? bookings.filter(
          (b) =>
            b.leadName.toLowerCase().includes(q) ||
            b.publicReference.toLowerCase().includes(q) ||
            (digits.length >= 3 && (b.leadPhone ?? '').replace(/\D/g, '').includes(digits)),
        )
      : [...bookings].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return matches.slice(0, MAX_RESULTS);
  }, [bookings, query]);

  const choose = (booking: AdminBookingSummary) => {
    onSelect(booking);
    setIsOpen(false);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        aria-keyshortcuts="Meta+K Control+K"
        className="min-h-[40px] px-gutter-md rounded-md border border-admin-gray-300 bg-white font-mono text-[12px] text-admin-gray-600 hover:bg-admin-gray-100"
      >
        ⌘K Search
      </button>
      {isOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-admin-gray-900/40 px-3 pt-[12vh] backdrop-blur-sm"
          role="presentation"
          onClick={() => setIsOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Find a booking"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg overflow-hidden rounded-2xl border border-admin-gray-200 bg-white shadow-xl"
          >
            <div className="flex items-center gap-2 border-b border-admin-gray-200 px-4">
              <Search className="h-4 w-4 text-admin-gray-500" aria-hidden="true" />
              <input
                ref={inputRef}
                role="combobox"
                aria-expanded="true"
                aria-controls={listId}
                aria-activedescendant={results[cursor] ? `${listId}-${results[cursor].id}` : undefined}
                aria-label="Search bookings by name, reference or phone"
                value={query}
                placeholder="Name, reference or phone…"
                onChange={(e) => {
                  setQuery(e.target.value);
                  setCursor(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setCursor((c) => Math.min(c + 1, Math.max(results.length - 1, 0)));
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setCursor((c) => Math.max(c - 1, 0));
                  } else if (e.key === 'Enter' && results[cursor]) {
                    e.preventDefault();
                    choose(results[cursor]);
                  }
                }}
                className="studio-raw min-h-[52px] flex-1 border-0 bg-transparent text-base text-admin-gray-900 outline-none"
              />
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="rounded bg-admin-gray-100 px-1.5 py-0.5 font-mono text-[11px] text-admin-gray-600"
              >
                ESC
              </button>
            </div>
            <ul id={listId} role="listbox" aria-label="Matching bookings" className="max-h-[50vh] overflow-y-auto p-1.5">
              {results.length === 0 && (
                <li className="px-3 py-4 text-center text-sm text-admin-gray-500">No matching bookings.</li>
              )}
              {results.map((b, i) => (
                <li
                  key={b.id}
                  id={`${listId}-${b.id}`}
                  role="option"
                  aria-selected={i === cursor}
                  onMouseEnter={() => setCursor(i)}
                  onClick={() => choose(b)}
                  className={`flex cursor-pointer items-center justify-between gap-2 rounded-lg px-3 py-2.5 text-sm ${
                    i === cursor ? 'bg-admin-green-50 text-admin-gray-900' : 'text-admin-gray-700'
                  }`}
                >
                  <span className="truncate font-semibold">{bookingLabel(b, batchesById, tripsById)}</span>
                  <span className="shrink-0 font-mono text-[11px] text-admin-gray-500">{b.status}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </>
  );
}
