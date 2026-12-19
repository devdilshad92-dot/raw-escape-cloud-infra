import { ChevronLeft, ChevronRight, Search, Tag, Users } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { fetchCustomerTags, searchCustomers } from '../../../services/customersApi';
import type { CustomerListItem } from '../../../types/customers';
import { formatIsoDate } from '../../../utils/batchLifecycle';
import {
  ADMIN_TABLE_TD,
  ADMIN_TABLE_TH,
  ADMIN_TABLE_THEAD_ROW,
  ADMIN_TABLE_TR,
  ADMIN_TABLE_WRAP,
} from '../AdminFormPrimitives';
import { CustomerProfileDrawer } from './CustomerProfileDrawer';

interface AdminCustomersSectionProps {
  getToken: () => Promise<string | null>;
  activeCustomerId: string | null;
  canManageLoyalty?: boolean;
  onOpenCustomer: (customerId: string) => void;
  onCloseCustomer: () => void;
  onOpenBooking?: (bookingId: string) => void;
}

const PAGE_SIZE = 25;

function formatInr(amount: number): string {
  return `₹${amount.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
}

/**
 * Customer directory (Operations / Super Admin).
 * Server-side paged search via POST (never puts phone numbers in URLs),
 * debounced with stale responses ignored.
 */
export function AdminCustomersSection({
  getToken,
  activeCustomerId,
  canManageLoyalty = false,
  onOpenCustomer,
  onCloseCustomer,
  onOpenBooking,
}: AdminCustomersSectionProps) {
  const headingId = useId();
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [tagFilter, setTagFilter] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [page, setPage] = useState(1);

  const [items, setItems] = useState<CustomerListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const requestSeqRef = useRef(0);

  // Debounce search input without putting PII in the URL.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(query.trim());
      setPage(1);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [query]);

  const loadTags = useCallback(async () => {
    try {
      const token = await getToken();
      if (!token) return;
      const next = await fetchCustomerTags(token);
      setTags(next);
    } catch {
      // Tag filter degrades gracefully if tag list cannot load.
    }
  }, [getToken]);

  useEffect(() => {
    void loadTags();
  }, [loadTags]);

  const loadCustomers = useCallback(
    async (signal?: AbortSignal) => {
      const seq = requestSeqRef.current + 1;
      requestSeqRef.current = seq;
      setIsLoading(true);
      setError(null);
      try {
        const token = await getToken();
        if (!token || signal?.aborted || seq !== requestSeqRef.current) return;
        const res = await searchCustomers(
          token,
          {
            query: debouncedQuery || null,
            tag: tagFilter || null,
            page,
            pageSize: PAGE_SIZE,
          },
          signal,
        );
        if (signal?.aborted || seq !== requestSeqRef.current) return;
        setItems(res.items);
        setTotal(res.total);
      } catch (err) {
        if (signal?.aborted || seq !== requestSeqRef.current) return;
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setError(err instanceof Error ? err.message : 'Unable to load customers.');
      } finally {
        if (!signal?.aborted && seq === requestSeqRef.current) {
          setIsLoading(false);
        }
      }
    },
    [getToken, debouncedQuery, tagFilter, page],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadCustomers(controller.signal);
    return () => controller.abort();
  }, [loadCustomers]);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-5 rounded-2xl border border-admin-gray-200/80 bg-white p-4 shadow-sm sm:p-6 lg:p-8"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-admin-gold-800">
            CRM Directory
          </p>
          <h2 id={headingId} className="font-headline text-headline-md text-admin-gray-900">
            Customers
          </h2>
          <p className="font-body text-body-sm text-admin-gray-500">
            One profile per traveller, with their bookings, leads and quotations.
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-admin-gray-200 bg-admin-gray-50 px-3 py-1 font-mono text-xs tabular-nums text-admin-gray-700">
          <Users className="h-3.5 w-3.5" aria-hidden="true" />
          {total.toLocaleString('en-IN')} total
        </span>
      </div>

      {/* Controls */}
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-admin-gray-400"
            aria-hidden="true"
          />
          <input
            type="search"
            aria-label="Search customers by name, phone, or email"
            placeholder="Search name, phone, or email"
            maxLength={120}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="studio-raw min-h-[44px] w-full rounded-lg border border-admin-gray-300 bg-white pl-9 pr-3 text-base text-admin-gray-900 focus:border-admin-green-700 focus:outline-none focus:ring-2 focus:ring-admin-green-700/20"
          />
        </div>
        <label className="flex items-center gap-2 sm:w-52">
          <span className="sr-only">Filter by tag</span>
          <select
            aria-label="Filter by tag"
            value={tagFilter}
            onChange={(e) => {
              setTagFilter(e.target.value);
              setPage(1);
            }}
            className="min-h-[44px] w-full rounded-lg border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
          >
            <option value="">All tags</option>
            {tags.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </label>
      </div>

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-error/40 bg-error-container/40 px-4 py-3 text-sm text-error"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadCustomers()}
            className="min-h-[44px] rounded-lg bg-admin-green-700 px-4 font-label text-label-sm text-white"
          >
            Retry
          </button>
        </div>
      )}

      {isLoading ? (
        <div aria-busy="true" className="rounded-xl border border-admin-gray-200 p-6 text-center text-sm text-admin-gray-500">
          Loading customers…
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-admin-gray-200 p-8 text-center text-sm text-admin-gray-500">
          No customers match your search or tag filter.
        </div>
      ) : (
        <>
          {/* Mobile cards */}
          <ul className="flex flex-col gap-3 md:hidden" aria-label="Customers">
            {items.map((c) => (
              <li
                key={c.id}
                className="rounded-2xl border border-admin-gray-200/85 bg-white p-4 shadow-[0_2px_12px_rgba(11,31,23,0.04)]"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-headline text-title-sm text-admin-gray-900">
                      {c.fullName}
                    </p>
                    <p className="font-mono text-xs tabular-nums text-admin-gray-600">{c.phone}</p>
                    {c.email && (
                      <p className="truncate text-xs text-admin-gray-500">{c.email}</p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenCustomer(c.id)}
                    aria-label={`Open profile for ${c.fullName}`}
                    className="min-h-[44px] shrink-0 rounded-lg border border-admin-gray-300 bg-white px-3 font-label text-xs font-semibold text-admin-gray-900 hover:border-admin-green-700"
                  >
                    Open
                  </button>
                </div>
                <div className="mt-3 grid grid-cols-3 gap-2 border-t border-admin-gray-100 pt-2.5 font-mono text-xs tabular-nums">
                  <div>
                    <span className="block text-[10px] uppercase text-admin-gray-500">Bookings</span>
                    <span className="font-semibold text-admin-gray-900">{c.bookingsCount}</span>
                  </div>
                  <div>
                    <span className="block text-[10px] uppercase text-admin-gray-500">Trips done</span>
                    <span className="font-semibold text-admin-gray-900">{c.tripsCompleted}</span>
                  </div>
                  <div>
                    <span className="block text-[10px] uppercase text-admin-gray-500">Balance</span>
                    <span
                      className={`font-semibold ${
                        c.outstandingBalanceInr > 0 ? 'text-amber-800' : 'text-admin-gray-900'
                      }`}
                    >
                      {formatInr(c.outstandingBalanceInr)}
                    </span>
                  </div>
                </div>
                {c.tags.length > 0 && (
                  <div className="mt-2.5 flex flex-wrap gap-1">
                    {c.tags.map((tag) => (
                      <span
                        key={tag}
                        className="inline-flex items-center gap-1 rounded-full bg-admin-gray-100 px-2 py-0.5 text-[11px] font-medium text-admin-gray-700"
                      >
                        <Tag className="h-2.5 w-2.5" aria-hidden="true" />
                        {tag}
                      </span>
                    ))}
                  </div>
                )}
              </li>
            ))}
          </ul>

          {/* Desktop table */}
          <div className={`hidden md:block ${ADMIN_TABLE_WRAP}`}>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className={ADMIN_TABLE_THEAD_ROW}>
                    <th className={ADMIN_TABLE_TH}>Customer</th>
                    <th className={ADMIN_TABLE_TH}>Tags</th>
                    <th className={`${ADMIN_TABLE_TH} text-right`}>Bookings</th>
                    <th className={`${ADMIN_TABLE_TH} text-right`}>Completed</th>
                    <th className={ADMIN_TABLE_TH}>Last trip</th>
                    <th className={`${ADMIN_TABLE_TH} text-right`}>Balance</th>
                    <th className={`${ADMIN_TABLE_TH} text-right`}>Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-admin-gray-100 text-sm">
                  {items.map((c) => (
                    <tr key={c.id} className={ADMIN_TABLE_TR}>
                      <td className={ADMIN_TABLE_TD}>
                        <div className="font-semibold text-admin-gray-900">{c.fullName}</div>
                        <div className="font-mono text-xs tabular-nums text-admin-gray-600">
                          {c.phone}
                          {c.email ? ` · ${c.email}` : ''}
                        </div>
                      </td>
                      <td className={ADMIN_TABLE_TD}>
                        <div className="flex flex-wrap gap-1">
                          {c.tags.length === 0 ? (
                            <span className="text-xs text-admin-gray-400">—</span>
                          ) : (
                            c.tags.map((tag) => (
                              <span
                                key={tag}
                                className="rounded-full bg-admin-gray-100 px-2 py-0.5 text-[11px] font-medium text-admin-gray-700"
                              >
                                {tag}
                              </span>
                            ))
                          )}
                        </div>
                      </td>
                      <td className={`${ADMIN_TABLE_TD} text-right font-mono tabular-nums`}>
                        {c.bookingsCount}
                      </td>
                      <td className={`${ADMIN_TABLE_TD} text-right font-mono tabular-nums`}>
                        {c.tripsCompleted}
                      </td>
                      <td className={`${ADMIN_TABLE_TD} font-mono text-xs tabular-nums text-admin-gray-600`}>
                        {c.lastTripDate ? formatIsoDate(c.lastTripDate) : '—'}
                      </td>
                      <td
                        className={`${ADMIN_TABLE_TD} text-right font-mono tabular-nums ${
                          c.outstandingBalanceInr > 0
                            ? 'font-semibold text-amber-800'
                            : 'text-admin-gray-700'
                        }`}
                      >
                        {formatInr(c.outstandingBalanceInr)}
                      </td>
                      <td className={`${ADMIN_TABLE_TD} text-right`}>
                        <button
                          type="button"
                          onClick={() => onOpenCustomer(c.id)}
                          aria-label={`Open profile for ${c.fullName}`}
                          className="inline-flex min-h-[36px] items-center rounded-lg border border-admin-gray-300 bg-white px-3 text-xs font-semibold text-admin-gray-900 hover:border-admin-green-700 hover:text-admin-green-800"
                        >
                          Profile
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Server-side pagination */}
          <nav
            aria-label="Customer pagination"
            className="flex items-center justify-between gap-3 pt-1"
          >
            <span className="font-mono text-xs tabular-nums text-admin-gray-600">
              Page {page} of {totalPages} ({total.toLocaleString('en-IN')} total)
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                aria-label="Previous page"
                className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-admin-gray-300 bg-white px-3 text-sm font-medium text-admin-gray-800 hover:bg-admin-gray-100 disabled:opacity-50"
              >
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                Prev
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                aria-label="Next page"
                className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-admin-gray-300 bg-white px-3 text-sm font-medium text-admin-gray-800 hover:bg-admin-gray-100 disabled:opacity-50"
              >
                Next
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </nav>
        </>
      )}

      {activeCustomerId && (
        <CustomerProfileDrawer
          customerId={activeCustomerId}
          getToken={getToken}
          canManageLoyalty={canManageLoyalty}
          onClose={onCloseCustomer}
          onOpenBooking={onOpenBooking}
          onCustomerChanged={() => {
            void loadCustomers();
            void loadTags();
          }}
        />
      )}
    </section>
  );
}
