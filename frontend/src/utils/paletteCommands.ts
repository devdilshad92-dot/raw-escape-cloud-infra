import type { AdminBatch, AdminTrip } from '../types/admin';
import type { AdminTabKey } from './adminRoles';
import { formatIsoDate } from './batchLifecycle';

export interface PaletteCommand {
  id: string;
  title: string;
  subtitle: string;
  tab: AdminTabKey;
  /** Open this departure, or start a desk booking on it. */
  batchId?: string;
  startBooking?: boolean;
}

/** Plain phrases that open a screen. Every word listed must be in the text. */
const PHRASES: Array<{ words: RegExp[]; title: string; tab: AdminTabKey }> = [
  { words: [/^(unpaid|owe|owes|owed|balances?|dues?)$/], title: 'See who still owes money', tab: 'receivables' },
  { words: [/^(slow|filling|demand|forecast|break-?even)$/], title: 'See how departures are selling', tab: 'demand' },
  { words: [/^(follow-?ups?|chase|abandoned|inactive)$/], title: 'See who to contact', tab: 'followups' },
  { words: [/^(credits?|vouchers?)$/], title: 'Open travel credit', tab: 'credits' },
  { words: [/^(duplicates?|unusual|cash-?flow|cash)$/], title: 'Open money checks', tab: 'checks' },
  { words: [/^(missing|incomplete|gaps)$/], title: 'See what trek pages are missing', tab: 'quality' },
  { words: [/^(policy|policies|alerts|limits)$/], title: 'Open policies and alerts', tab: 'rules' },
  { words: [/^(expenses?|profit|loss)$/], title: 'Open profit and loss', tab: 'money' },
  { words: [/^(places?|villages?|peaks?)$/], title: 'Open the location library', tab: 'locations' },
];

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const FILLER = new Set([
  'show', 'open', 'the', 'for', 'on', 'in', 'to', 'a', 'all', 'of', 'me', 'new', 'booking',
  'departure', 'departures', 'batch', 'batches', 'trek', 'treks', 'trip', 'trips',
]);

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function monthRange(iso: string, offset: number): [string, string] {
  const [y, m] = iso.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1 + offset, 1)).toISOString().slice(0, 10);
  const last = new Date(Date.UTC(y, m + offset, 0)).toISOString().slice(0, 10);
  return [first, last];
}

/** Reads a date phrase and returns the range with the phrase removed from the text. */
export function readDateWords(
  text: string,
  today: string,
): { range: [string, string] | null; rest: string } {
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
  const take = (pattern: RegExp, range: (m: RegExpMatchArray) => [string, string]) => {
    const match = text.match(pattern);
    return match ? { range: range(match), rest: text.replace(pattern, ' ') } : null;
  };
  // The weekend is Saturday and Sunday; on a Sunday it is already under way.
  const saturday = weekday === 0 ? addDays(today, -1) : addDays(today, 6 - weekday);
  return (
    take(/\btoday\b/, () => [today, today]) ??
    take(/\btomorrow\b/, () => [addDays(today, 1), addDays(today, 1)]) ??
    take(/\b(this|next) weekend\b/, (m) => {
      const start = addDays(saturday, m[1] === 'next' ? 7 : 0);
      return [start, addDays(start, 1)];
    }) ??
    take(/\b(this|next) week\b/, (m) => {
      const monday = addDays(today, -((weekday + 6) % 7) + (m[1] === 'next' ? 7 : 0));
      return [monday, addDays(monday, 6)];
    }) ??
    take(/\b(last|this|next) month\b/, (m) =>
      monthRange(today, m[1] === 'last' ? -1 : m[1] === 'next' ? 1 : 0),
    ) ??
    // "Friday" and "next Friday" both mean the first one after today.
    take(new RegExp(`\\b(?:next |this )?(${WEEKDAYS.join('|')})\\b`), (m) => {
      const ahead = (WEEKDAYS.indexOf(m[1]) - weekday + 7) % 7 || 7;
      return [addDays(today, ahead), addDays(today, ahead)];
    }) ?? { range: null, rest: text }
  );
}

/**
 * Fixed patterns only, worked out in the browser from data already loaded. Text that fits no
 * pattern returns nothing and the normal search answers it.
 */
export function readCommands(
  query: string,
  ctx: { trips: AdminTrip[]; batches: AdminBatch[]; allowedTabs: AdminTabKey[]; today: string },
): PaletteCommand[] {
  const text = query.trim().toLowerCase().replace(/\s+/g, ' ');
  if (text.length < 3) return [];
  const words = text.split(' ');
  const out: PaletteCommand[] = PHRASES.filter(
    (p) => ctx.allowedTabs.includes(p.tab) && p.words.every((re) => words.some((w) => re.test(w))),
  ).map((p) => ({ id: `go:${p.tab}`, title: p.title, subtitle: 'Open page', tab: p.tab }));

  const { range, rest } = readDateWords(text, ctx.today);
  const restWords = rest.split(/\s+/).filter(Boolean);
  const wantsBooking = restWords[0] === 'book' || /\bnew booking\b/.test(rest);
  const wantsDeparture = /\b(departures?|batch(es)?)\b/.test(rest);
  if (!range && !wantsBooking && !wantsDeparture) return out;

  const nameWords = restWords.filter((w) => w !== 'book' && !FILLER.has(w));
  const tab: AdminTabKey = wantsBooking ? 'offline' : 'departures';
  if (!ctx.allowedTabs.includes(tab) || (!range && nameWords.length === 0)) return out;

  const titles = new Map(ctx.trips.map((t) => [t.id, t.title]));
  const matches = ctx.batches
    .filter((b) => {
      const title = (titles.get(b.tripId) ?? '').toLowerCase();
      if (!nameWords.every((w) => title.includes(w))) return false;
      if (wantsBooking && (b.status !== 'OPEN' || b.startDate < ctx.today)) return false;
      return range
        ? b.startDate >= range[0] && b.startDate <= range[1]
        : b.startDate >= ctx.today;
    })
    .sort((a, b) => a.startDate.localeCompare(b.startDate))
    .slice(0, 6);
  return [
    ...out,
    ...matches.map((b) => ({
      id: `${tab}:${b.id}`,
      title: `${wantsBooking ? 'Book' : 'Open'} ${titles.get(b.tripId) ?? b.batchCode}`,
      subtitle: `${formatIsoDate(b.startDate)} · ${b.batchCode}`,
      tab,
      batchId: b.id,
      startBooking: wantsBooking,
    })),
  ];
}
