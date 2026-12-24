import { useMemo, useRef, useState } from 'react';
import {
  commitImport,
  previewImport,
  type BulkImportCommitBody,
  type BulkImportPreview,
  type BulkImportResult,
  type BulkImportRowPayload,
} from '../../../services/bulkImportApi';
import type { AdminBatch, AdminTrip } from '../../../types/admin';
import { formatIsoDate } from '../../../utils/batchLifecycle';
import { formatInr } from '../../../utils/tripPackages';

const PAGE_SIZE = 25;
const TEMPLATE_HEADER =
  'Name,Phone,Email,Seats,Pickup point,Amount paid,Payment method,Notes,Traveller names';

function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 4) return '••••••';
  return `••••••${digits.slice(-4)}`;
}

function downloadTemplate(): void {
  const blob = new Blob([`${TEMPLATE_HEADER}\r\n`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'bulk-bookings-template.csv';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

interface BulkBookingImportProps {
  batches: AdminBatch[];
  trips: AdminTrip[];
  getToken: () => Promise<string | null>;
  onImported?: () => void;
}

export function BulkBookingImport({
  batches,
  trips,
  getToken,
  onImported,
}: BulkBookingImportProps) {
  const openBatches = useMemo(
    () => batches.filter((b) => b.status !== 'CANCELLED' && b.status !== 'CLOSED'),
    [batches],
  );
  const tripsById = useMemo(() => new Map(trips.map((t) => [t.id, t])), [trips]);

  const [batchId, setBatchId] = useState<string>(() => openBatches[0]?.id ?? '');
  const [preview, setPreview] = useState<BulkImportPreview | null>(null);
  const [result, setResult] = useState<BulkImportResult | null>(null);
  const [confirmDuplicates, setConfirmDuplicates] = useState(false);
  const [page, setPage] = useState(0);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Keep the exact commit payload for retries after transient network errors.
  const previewRequestRef = useRef(0);
  const pendingBodyRef = useRef<BulkImportCommitBody | null>(null);

  const selectedBatchId = openBatches.some((b) => b.id === batchId)
    ? batchId
    : (openBatches[0]?.id ?? '');

  const resetPreview = () => {
    setPreview(null);
    setResult(null);
    setConfirmDuplicates(false);
    setPage(0);
    setError(null);
    pendingBodyRef.current = null;
  };

  const handleFileChange = async (file: File | undefined) => {
    if (!file) return;
    if (!selectedBatchId) {
      setError('Select an open departure first.');
      return;
    }
    resetPreview();
    const requestId = ++previewRequestRef.current;
    setLoadingPreview(true);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      const data = await previewImport(token, selectedBatchId, file);
      // A newer file or departure choice wins over a late, older answer.
      if (requestId === previewRequestRef.current) setPreview(data);
    } catch (err) {
      if (requestId === previewRequestRef.current) {
        setError(err instanceof Error ? err.message : 'Unable to preview this file.');
      }
    } finally {
      if (requestId === previewRequestRef.current) setLoadingPreview(false);
    }
  };

  const handleCommit = async () => {
    if (!preview || submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      if (!pendingBodyRef.current) {
        const rows: BulkImportRowPayload[] = preview.rows
          .filter((row) => row.errors.length === 0)
          .map((row) => ({
            rowNumber: row.rowNumber,
            leadName: row.leadName,
            phone: row.phone,
            email: row.email,
            seats: row.seats,
            pickupPoint: row.pickupPoint,
            amountPaidInr: row.amountPaidInr,
            paymentMethod: row.paymentMethod as BulkImportRowPayload['paymentMethod'],
            notes: row.notes,
            travellerNames: row.travellerNames,
          }));
        pendingBodyRef.current = {
          batchId: preview.batchId,
          contentHash: preview.contentHash,
          rows,
          confirmDuplicates,
        };
      }
      const res = await commitImport(token, pendingBodyRef.current);
      pendingBodyRef.current = null;
      setResult(res);
      setPreview(null);
      onImported?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create bookings.');
    } finally {
      setSubmitting(false);
    }
  };

  const totalPages = preview ? Math.max(1, Math.ceil(preview.rows.length / PAGE_SIZE)) : 1;
  const pageRows = preview
    ? preview.rows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)
    : [];

  const canCommit =
    Boolean(preview) &&
    preview!.validRows > 0 &&
    preview!.errorRows === 0 &&
    preview!.batchOpen &&
    preview!.fitsCapacity &&
    (!preview!.hasWarnings || confirmDuplicates) &&
    !submitting;

  return (
    <details className="group mt-6 rounded-2xl border border-admin-gray-200 bg-white">
      <summary className="flex min-h-[48px] cursor-pointer list-none items-center gap-2 px-4 text-sm font-semibold text-admin-gray-900 [&::-webkit-details-marker]:hidden">
        <span
          aria-hidden="true"
          className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-admin-gray-100 text-admin-green-700 group-open:hidden"
        >
          +
        </span>
        <span
          aria-hidden="true"
          className="hidden h-6 w-6 items-center justify-center rounded-full bg-admin-gray-100 text-admin-green-700 group-open:inline-flex"
        >
          −
        </span>
        Import many bookings (Excel or CSV)
      </summary>

      <div className="space-y-4 border-t border-admin-gray-200 p-4 text-sm">
        <p className="text-xs text-admin-gray-500">
          Each row creates one separate booking on the selected departure. Nothing is saved until you confirm.
        </p>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1 block text-xs font-semibold text-admin-gray-700">
              Departure
            </span>
            <select
              aria-label="Bulk import departure"
              value={selectedBatchId}
              disabled={loadingPreview || submitting}
              onChange={(e) => {
                previewRequestRef.current += 1;
                setBatchId(e.target.value);
                resetPreview();
              }}
              className="min-h-[44px] w-full rounded-xl border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
            >
              {openBatches.length === 0 && <option value="">No open departures</option>}
              {openBatches.map((batch) => {
                const trip = tripsById.get(batch.tripId);
                return (
                  <option key={batch.id} value={batch.id}>
                    {trip ? `${trip.title} · ` : ''}
                    {batch.batchCode} ({formatIsoDate(batch.startDate)})
                  </option>
                );
              })}
            </select>
          </label>

          <label className="block">
            <span className="mb-1 block text-xs font-semibold text-admin-gray-700">
              Upload file (.xlsx or .csv)
            </span>
            <input
              type="file"
              accept=".xlsx,.csv"
              aria-label="Upload bookings file"
              disabled={loadingPreview || submitting || !selectedBatchId}
              className="block min-h-[44px] w-full min-w-0 rounded-xl border border-admin-gray-300 bg-white px-2 py-1.5 text-base file:mr-3 file:min-h-[32px] file:rounded-lg file:border-0 file:bg-admin-gray-100 file:px-3 file:text-xs file:font-semibold"
              onChange={(e) => {
                const file = e.currentTarget.files?.[0];
                e.currentTarget.value = '';
                void handleFileChange(file);
              }}
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={downloadTemplate}
            className="min-h-[44px] rounded-xl border border-admin-gray-300 px-3 text-xs font-semibold text-admin-gray-700 hover:bg-admin-gray-50"
          >
            Download template
          </button>
          {loadingPreview && <span className="text-xs text-admin-gray-500">Reading file…</span>}
        </div>

        {error && (
          <p
            role="alert"
            className="rounded-xl border border-error/30 bg-red-50 px-3 py-2 text-sm text-error"
          >
            {error}
          </p>
        )}

        {preview && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
              <div className="rounded-xl border border-admin-gray-200 bg-admin-gray-50 p-2.5">
                <p className="text-xs text-admin-gray-500">Rows</p>
                <p className="text-base font-semibold tabular-nums">{preview.totalRows}</p>
              </div>
              <div className="rounded-xl border border-admin-gray-200 bg-admin-gray-50 p-2.5">
                <p className="text-xs text-admin-gray-500">Valid</p>
                <p className="text-base font-semibold tabular-nums text-admin-green-800">
                  {preview.validRows}
                </p>
              </div>
              <div className="rounded-xl border border-admin-gray-200 bg-admin-gray-50 p-2.5">
                <p className="text-xs text-admin-gray-500">Errors</p>
                <p className={`text-base font-semibold tabular-nums ${preview.errorRows > 0 ? 'text-error' : ''}`}>
                  {preview.errorRows}
                </p>
              </div>
              <div className="rounded-xl border border-admin-gray-200 bg-admin-gray-50 p-2.5">
                <p className="text-xs text-admin-gray-500">Seats</p>
                <p className="text-base font-semibold tabular-nums">{preview.totalSeats}</p>
              </div>
              <div className="rounded-xl border border-admin-gray-200 bg-admin-gray-50 p-2.5">
                <p className="text-xs text-admin-gray-500">Seats left</p>
                <p className="text-base font-semibold tabular-nums">{preview.seatsLeft}</p>
              </div>
              <div className="rounded-xl border border-admin-gray-200 bg-admin-gray-50 p-2.5">
                <p className="text-xs text-admin-gray-500">Fits</p>
                <p
                  className={`text-base font-semibold ${
                    preview.fitsCapacity && preview.batchOpen ? 'text-admin-green-800' : 'text-error'
                  }`}
                >
                  {preview.fitsCapacity && preview.batchOpen ? '✓ Yes' : '✗ No'}
                </p>
              </div>
            </div>

            {!preview.batchOpen && (
              <p role="alert" className="text-sm font-medium text-error">
                This departure is {preview.batchStatus} and cannot accept new bookings.
              </p>
            )}

            {/* Desktop table */}
            <div className="hidden overflow-x-auto rounded-xl border border-admin-gray-200 sm:block">
              <table className="w-full text-left text-xs">
                <thead className="bg-admin-gray-50 text-admin-gray-600">
                  <tr>
                    <th className="px-3 py-2 font-semibold">Row</th>
                    <th className="px-3 py-2 font-semibold">Name</th>
                    <th className="px-3 py-2 font-semibold">Phone</th>
                    <th className="px-3 py-2 font-semibold">Seats</th>
                    <th className="px-3 py-2 font-semibold">Amount</th>
                    <th className="px-3 py-2 font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-admin-gray-200">
                  {pageRows.map((row) => (
                    <tr key={row.rowNumber}>
                      <td className="px-3 py-2 tabular-nums">{row.rowNumber}</td>
                      <td className="px-3 py-2 font-medium text-admin-gray-900">{row.leadName || '—'}</td>
                      <td className="px-3 py-2 tabular-nums">{maskPhone(row.phone)}</td>
                      <td className="px-3 py-2 tabular-nums">{row.seats}</td>
                      <td className="px-3 py-2 tabular-nums">{formatInr(row.amountPaidInr)}</td>
                      <td className="px-3 py-2">
                        <div className="flex flex-wrap gap-1">
                          {row.errors.map((err, i) => (
                            <span
                              key={`e-${i}`}
                              className="rounded-md bg-red-50 px-2 py-0.5 text-[11px] font-medium text-error"
                            >
                              {err.message}
                            </span>
                          ))}
                          {row.warnings.map((warn, i) => (
                            <span
                              key={`w-${i}`}
                              className="rounded-md bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-accent-ink"
                            >
                              {warn}
                            </span>
                          ))}
                          {row.errors.length === 0 && row.warnings.length === 0 && (
                            <span className="text-admin-green-800">Ready</span>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile stacked cards */}
            <div className="space-y-2 sm:hidden">
              {pageRows.map((row) => (
                <div
                  key={row.rowNumber}
                  className="rounded-xl border border-admin-gray-200 bg-admin-gray-50 p-3 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-admin-gray-900">
                      #{row.rowNumber} · {row.leadName || '—'}
                    </span>
                    <span className="tabular-nums text-admin-gray-600">{row.seats} seat(s)</span>
                  </div>
                  <div className="mt-1 flex items-center justify-between text-admin-gray-600 tabular-nums">
                    <span>{maskPhone(row.phone)}</span>
                    <span>{formatInr(row.amountPaidInr)}</span>
                  </div>
                  {(row.errors.length > 0 || row.warnings.length > 0) && (
                    <div className="mt-2 flex flex-wrap gap-1">
                      {row.errors.map((err, i) => (
                        <span
                          key={`me-${i}`}
                          className="rounded-md bg-red-50 px-2 py-0.5 text-[11px] font-medium text-error"
                        >
                          {err.message}
                        </span>
                      ))}
                      {row.warnings.map((warn, i) => (
                        <span
                          key={`mw-${i}`}
                          className="rounded-md bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-accent-ink"
                        >
                          {warn}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>

            {totalPages > 1 && (
              <div className="flex items-center justify-between gap-2 text-xs">
                <button
                  type="button"
                  disabled={page === 0}
                  onClick={() => setPage((p) => Math.max(0, p - 1))}
                  className="min-h-[44px] rounded-xl border border-admin-gray-300 px-3 disabled:opacity-40"
                >
                  Previous
                </button>
                <span className="tabular-nums text-admin-gray-600">
                  Page {page + 1} of {totalPages}
                </span>
                <button
                  type="button"
                  disabled={page >= totalPages - 1}
                  onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                  className="min-h-[44px] rounded-xl border border-admin-gray-300 px-3 disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            )}

            {preview.hasWarnings && (
              <label className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl border border-accent-ink/30 bg-amber-50 px-3 py-2 text-xs font-medium text-accent-ink">
                <input
                  type="checkbox"
                  checked={confirmDuplicates}
                  onChange={(e) => {
                    setConfirmDuplicates(e.target.checked);
                    pendingBodyRef.current = null;
                  }}
                  className="h-4 w-4"
                />
                I reviewed the possible duplicates
              </label>
            )}

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={!canCommit}
                onClick={() => void handleCommit()}
                className="min-h-[44px] rounded-xl bg-admin-green-800 px-4 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40"
              >
                {submitting
                  ? 'Creating bookings…'
                  : `Create ${preview.validRows} booking${preview.validRows === 1 ? '' : 's'}`}
              </button>
              <button
                type="button"
                onClick={resetPreview}
                disabled={submitting}
                className="min-h-[44px] rounded-xl px-3 text-sm text-admin-gray-600 hover:bg-admin-gray-100"
              >
                Clear
              </button>
            </div>
          </div>
        )}

        {result && (
          <div
            role="status"
            className="space-y-2 rounded-xl border border-admin-green-800/30 bg-green-50 p-3 text-sm"
          >
            <p className="font-semibold text-admin-green-900">
              {result.replayed
                ? 'Already imported earlier'
                : `Created ${result.created.length} booking${result.created.length === 1 ? '' : 's'} (${result.totalSeats} seats).`}
            </p>
            <ul className="max-h-60 space-y-1 overflow-y-auto text-xs">
              {result.created.map((item) => (
                <li key={item.bookingId}>
                  <a
                    href={`?tab=bookings&booking=${encodeURIComponent(item.bookingId)}`}
                    className="font-medium text-admin-green-800 underline"
                  >
                    {item.publicReference}
                  </a>{' '}
                  <span className="text-admin-gray-600">
                    (row {item.rowNumber} · {item.seatCount} seat{item.seatCount === 1 ? '' : 's'})
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </details>
  );
}
