import {
  AlertTriangle,
  Download,
  Filter,
  IndianRupee,
  Plus,
  Search,
  X,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { useFocusTrap } from '../../../hooks/useFocusTrap';
import {
  cancelVendorBill,
  createVendor,
  createVendorBill,
  downloadVendorStatementXlsx,
  fetchVendorDetail,
  fetchVendors,
  fetchVendorStatement,
  newIdempotencyKey,
  recordVendorPayment,
  updateVendor,
  updateVendorBill,
  voidVendorPayment,
} from '../../../services/financeOpsApi';
import type { AdminBatch } from '../../../types/admin';
import type {
  VendorBill,
  VendorCategory,
  VendorDetail,
  VendorPayment,
  VendorPaymentMethod,
  VendorStatement,
  VendorSummary,
} from '../../../types/financeOps';
import { formatDateTimeIst, formatIsoDate, todayIst } from '../../../utils/batchLifecycle';
import { saveBlob } from '../../../utils/download';
import { formatPaise } from '../../../utils/financeLedger';
import {
  ADMIN_TABLE_ACTION_BTN,
  ADMIN_TABLE_TH,
  ADMIN_TABLE_THEAD_ROW,
  RT_TABLE,
  RT_TBODY,
  RT_TD,
  RT_TD_ACTIONS,
  RT_TD_TITLE,
  RT_THEAD,
  RT_TR,
  RT_WRAP,
  statusBadgeClass,
} from '../AdminFormPrimitives';

const VENDOR_CATEGORIES: Array<{ value: VendorCategory; label: string }> = [
  { value: 'TRANSPORT', label: 'Transport' },
  { value: 'STAY', label: 'Stay' },
  { value: 'FOOD', label: 'Food' },
  { value: 'GUIDE', label: 'Guide' },
  { value: 'GEAR', label: 'Gear' },
  { value: 'PERMIT', label: 'Permit' },
  { value: 'OTHER', label: 'Other' },
];

const PAYMENT_METHODS: Array<{ value: VendorPaymentMethod; label: string }> = [
  { value: 'UPI', label: 'UPI' },
  { value: 'BANK_TRANSFER', label: 'Bank Transfer' },
  { value: 'CASH', label: 'Cash' },
];

const AMOUNT_RE = /^\d{1,8}(\.\d{1,2})?$/;

const INPUT_CLASS =
  'min-h-[44px] w-full rounded-xl border border-admin-gray-200 bg-white px-3 text-base text-admin-gray-900 focus:border-admin-green-700 focus:outline-none focus:ring-2 focus:ring-admin-green-600/30';

function categoryText(cat: string): string {
  return VENDOR_CATEGORIES.find((c) => c.value === cat)?.label ?? cat;
}

function methodText(method: string): string {
  return PAYMENT_METHODS.find((m) => m.value === method)?.label ?? method;
}

function paiseToInrInput(paise: number): string {
  return paise % 100 === 0 ? String(paise / 100) : (paise / 100).toFixed(2);
}

function parseAmountToPaise(raw: string): number | null {
  const cleaned = raw.replace(/[,\s₹]/g, '');
  if (!AMOUNT_RE.test(cleaned)) return null;
  const parsed = Number(cleaned);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return Math.round(parsed * 100);
}

function isBillOverdue(bill: VendorBill, today: string): boolean {
  return !bill.cancelledAt && bill.outstandingPaise > 0 && Boolean(bill.dueDate && bill.dueDate < today);
}

interface VendorsSectionProps {
  getToken: () => Promise<string | null>;
  batches?: AdminBatch[];
}

export function VendorsSection({ getToken, batches = [] }: VendorsSectionProps) {
  const headingId = useId();
  const [vendors, setVendors] = useState<VendorSummary[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [includeInactive, setIncludeInactive] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [activeVendorId, setActiveVendorId] = useState<string | null>(null);

  const seqRef = useRef(0);

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const loadVendors = useCallback(
    async (signal?: AbortSignal) => {
      const seq = seqRef.current + 1;
      seqRef.current = seq;
      setIsLoading(true);
      setError(null);
      try {
        const token = await getToken();
        if (!token || signal?.aborted || seq !== seqRef.current) return;
        const rows = await fetchVendors(
          token,
          {
            includeInactive,
            category: categoryFilter || undefined,
            search: search || undefined,
          },
          signal,
        );
        if (signal?.aborted || seq !== seqRef.current) return;
        setVendors(rows);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (seq !== seqRef.current) return;
        setError(err instanceof Error ? err.message : 'Unable to load vendors.');
      } finally {
        if (!signal?.aborted && seq === seqRef.current) setIsLoading(false);
      }
    },
    [getToken, includeInactive, categoryFilter, search],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadVendors(controller.signal);
    return () => controller.abort();
  }, [loadVendors]);

  const totals = useMemo(() => {
    return vendors.reduce(
      (acc, v) => ({
        billed: acc.billed + v.billedPaise,
        paid: acc.paid + v.paidPaise,
        outstanding: acc.outstanding + v.outstandingPaise,
        overdue: acc.overdue + v.overduePaise,
      }),
      { billed: 0, paid: 0, outstanding: 0, overdue: 0 },
    );
  }, [vendors]);

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 id={headingId} className="font-headline text-[22px] leading-7 text-admin-gray-900">
            Vendors &amp; Bills
          </h2>
          <p className="text-sm text-admin-gray-600">
            Track supplier bills, record payments safely, and export statements.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setCreateOpen(true)}
          className="inline-flex min-h-[44px] w-full sm:w-auto items-center justify-center gap-2 rounded-xl bg-admin-green-700 px-5 text-sm font-semibold text-white hover:bg-admin-green-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>Add vendor</span>
        </button>
      </div>

      {/* Summary tiles */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-2xl border border-admin-gray-200 bg-white p-4">
          <p className="font-mono text-[11px] uppercase tracking-[0.06em] text-admin-gray-500">Billed</p>
          <p className="mt-1 font-admin-sans text-xl font-bold tabular-nums text-admin-gray-900">
            {formatPaise(totals.billed)}
          </p>
        </div>
        <div className="rounded-2xl border border-admin-gray-200 bg-white p-4">
          <p className="font-mono text-[11px] uppercase tracking-[0.06em] text-admin-gray-500">Paid</p>
          <p className="mt-1 font-admin-sans text-xl font-bold tabular-nums text-admin-green-700">
            {formatPaise(totals.paid)}
          </p>
        </div>
        <div className="rounded-2xl border border-admin-gray-200 bg-white p-4">
          <p className="font-mono text-[11px] uppercase tracking-[0.06em] text-admin-gray-500">Outstanding</p>
          <p className="mt-1 font-admin-sans text-xl font-bold tabular-nums text-admin-gray-900">
            {formatPaise(totals.outstanding)}
          </p>
        </div>
        <div className={`rounded-2xl border p-4 ${totals.overdue > 0 ? 'border-rose-200 bg-rose-50' : 'border-admin-gray-200 bg-white'}`}>
          <p className={`font-mono text-[11px] uppercase tracking-[0.06em] ${totals.overdue > 0 ? 'text-rose-800' : 'text-admin-gray-500'}`}>
            Overdue
          </p>
          <p className={`mt-1 font-admin-sans text-xl font-bold tabular-nums ${totals.overdue > 0 ? 'text-rose-900' : 'text-admin-gray-900'}`}>
            {formatPaise(totals.overdue)}
          </p>
        </div>
      </div>

      {/* Filters (collapsed behind one button on mobile) */}
      <div className="flex flex-col gap-3 rounded-2xl border border-admin-gray-200 bg-white p-3 sm:p-4">
        <div className="flex items-center gap-2">
          <div className="relative flex-1 min-w-0">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-admin-gray-400"
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label="Search vendors"
              placeholder="Search vendors…"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              className="studio-raw min-h-[44px] w-full rounded-xl border border-admin-gray-200 bg-white pl-9 pr-3 text-base text-admin-gray-900 focus:border-admin-green-700 focus:outline-none focus:ring-2 focus:ring-admin-green-600/30"
            />
          </div>
          <button
            type="button"
            aria-expanded={filtersOpen}
            onClick={() => setFiltersOpen((o) => !o)}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-admin-gray-300 bg-white px-3.5 text-sm font-semibold text-admin-gray-800 md:hidden"
          >
            <Filter className="h-4 w-4" aria-hidden="true" />
            <span>Filters</span>
          </button>
        </div>

        <div className={`${filtersOpen ? 'flex' : 'hidden'} flex-col gap-3 md:flex md:flex-row md:items-center md:gap-4`}>
          <label className="flex flex-col gap-1 text-xs font-semibold text-admin-gray-700 md:flex-row md:items-center md:gap-2">
            <span>Category</span>
            <select
              aria-label="Filter by category"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className={`${INPUT_CLASS} md:w-48`}
            >
              <option value="">All categories</option>
              {VENDOR_CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
          <label className="studio-raw inline-flex min-h-[44px] cursor-pointer items-center gap-2 text-sm text-admin-gray-800">
            <input
              type="checkbox"
              checked={includeInactive}
              onChange={(e) => setIncludeInactive(e.target.checked)}
              className="h-4 w-4 rounded border-admin-gray-300 text-admin-green-700"
            />
            <span>Include inactive vendors</span>
          </label>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-error-container bg-error-container/30 p-4 text-sm text-danger-ink"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadVendors()}
            className="min-h-[44px] rounded-lg border border-danger-ink/30 bg-white px-4 font-semibold"
          >
            Retry
          </button>
        </div>
      )}

      {isLoading ? (
        <div
          aria-busy="true"
          aria-label="Loading vendors"
          className="h-40 rounded-2xl border border-admin-gray-200 bg-white animate-pulse"
        />
      ) : vendors.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-admin-gray-300 bg-white p-8 text-center text-sm text-admin-gray-600">
          {search || categoryFilter
            ? 'No vendors match this search.'
            : 'No vendors yet. Add your first vendor to track bills and payments.'}
        </div>
      ) : (
        <div className={RT_WRAP}>
          <table className={RT_TABLE}>
            <thead className={RT_THEAD}>
              <tr className={ADMIN_TABLE_THEAD_ROW}>
                <th className={ADMIN_TABLE_TH}>Vendor</th>
                <th className={ADMIN_TABLE_TH}>Billed</th>
                <th className={ADMIN_TABLE_TH}>Paid</th>
                <th className={ADMIN_TABLE_TH}>Outstanding</th>
                <th className={ADMIN_TABLE_TH}>Overdue</th>
                <th className={`${ADMIN_TABLE_TH} text-right`}>Action</th>
              </tr>
            </thead>
            <tbody className={RT_TBODY}>
              {vendors.map((v) => (
                <tr key={v.id} className={RT_TR}>
                  <td className={RT_TD_TITLE}>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-admin-gray-900">{v.name}</span>
                      <span className="rounded-full bg-admin-gray-100 px-2 py-0.5 font-mono text-[11px] text-admin-gray-700">
                        {categoryText(v.category)}
                      </span>
                      {!v.isActive && (
                        <span className={statusBadgeClass('CLOSED')}>Inactive</span>
                      )}
                    </div>
                    {(v.contactName || v.phone) && (
                      <p className="mt-0.5 text-xs text-admin-gray-500">
                        {[v.contactName, v.phone].filter(Boolean).join(' · ')}
                      </p>
                    )}
                  </td>
                  <td className={`${RT_TD} tabular-nums font-medium`} data-label="Billed">
                    {formatPaise(v.billedPaise)}
                  </td>
                  <td className={`${RT_TD} tabular-nums text-admin-green-700`} data-label="Paid">
                    {formatPaise(v.paidPaise)}
                  </td>
                  <td className={`${RT_TD} tabular-nums font-semibold`} data-label="Outstanding">
                    {formatPaise(v.outstandingPaise)}
                  </td>
                  <td className={RT_TD} data-label="Overdue">
                    {v.overduePaise > 0 ? (
                      <span className="inline-flex items-center gap-1 font-semibold tabular-nums text-danger-ink">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>{formatPaise(v.overduePaise)}</span>
                      </span>
                    ) : (
                      <span className="tabular-nums text-admin-gray-500">{formatPaise(0)}</span>
                    )}
                  </td>
                  <td className={RT_TD_ACTIONS}>
                    <button
                      type="button"
                      onClick={() => setActiveVendorId(v.id)}
                      className={`${ADMIN_TABLE_ACTION_BTN} w-full sm:w-auto`}
                    >
                      Open vendor
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {createOpen && (
        <CreateVendorDialog
          getToken={getToken}
          onClose={() => setCreateOpen(false)}
          onCreated={(created) => {
            setCreateOpen(false);
            setActiveVendorId(created.id);
            void loadVendors();
          }}
        />
      )}

      {activeVendorId && (
        <VendorDetailDrawer
          vendorId={activeVendorId}
          batches={batches}
          getToken={getToken}
          onClose={() => setActiveVendorId(null)}
          onChanged={() => void loadVendors()}
        />
      )}
    </section>
  );
}

function CreateVendorDialog({
  getToken,
  onClose,
  onCreated,
}: {
  getToken: () => Promise<string | null>;
  onClose: () => void;
  onCreated: (vendor: VendorSummary) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useFocusTrap(true, containerRef, onClose);

  const [name, setName] = useState('');
  const [category, setCategory] = useState<VendorCategory>('TRANSPORT');
  const [contactName, setContactName] = useState('');
  const [phone, setPhone] = useState('');
  const [paymentDetails, setPaymentDetails] = useState('');
  const [notes, setNotes] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (name.trim().length < 2) {
      setError('Vendor name must be at least 2 characters.');
      return;
    }
    setIsSaving(true);
    setError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Session expired.');
      const created = await createVendor(token, {
        name: name.trim(),
        category,
        contactName: contactName.trim() || null,
        phone: phone.trim() || null,
        paymentDetails: paymentDetails.trim() || null,
        notes: notes.trim() || null,
      });
      onCreated(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create vendor.');
    } finally {
      setIsSaving(false);
    }
  };

  return createPortal(
    <div
      className="admin-studio fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4"
      role="presentation"
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
    >
      <div
        ref={containerRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[100dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl bg-white sm:max-h-[90vh] sm:rounded-3xl"
      >
        <div className="flex items-center justify-between border-b border-admin-gray-200 px-5 py-4">
          <h3 id={titleId} className="font-headline text-lg font-semibold text-admin-gray-900">
            New vendor
          </h3>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="inline-flex h-[44px] w-[44px] items-center justify-center rounded-full text-admin-gray-700 hover:bg-admin-gray-100"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-1 flex-col overflow-y-auto">
          <div className="flex flex-1 flex-col gap-4 p-5">
            <label className="flex flex-col gap-1 text-sm font-semibold text-admin-gray-800">
              Vendor name
              <input
                type="text"
                required
                minLength={2}
                maxLength={150}
                value={name}
                onChange={(e) => setName(e.target.value)}
                className={INPUT_CLASS}
              />
            </label>
            <label className="flex flex-col gap-1 text-sm font-semibold text-admin-gray-800">
              Category
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as VendorCategory)}
                className={INPUT_CLASS}
              >
                {VENDOR_CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-sm font-semibold text-admin-gray-800">
                Contact name
                <input
                  type="text"
                  maxLength={150}
                  value={contactName}
                  onChange={(e) => setContactName(e.target.value)}
                  className={INPUT_CLASS}
                />
              </label>
              <label className="flex flex-col gap-1 text-sm font-semibold text-admin-gray-800">
                Phone
                <input
                  type="tel"
                  maxLength={16}
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className={INPUT_CLASS}
                />
              </label>
            </div>
            <label className="flex flex-col gap-1 text-sm font-semibold text-admin-gray-800">
              Payment details (UPI / bank account)
              <input
                type="text"
                maxLength={300}
                value={paymentDetails}
                onChange={(e) => setPaymentDetails(e.target.value)}
                placeholder="Private — visible only in vendor panel"
                className={INPUT_CLASS}
              />
            </label>
            <label className="flex flex-col gap-1 text-sm font-semibold text-admin-gray-800">
              Notes
              <textarea
                rows={2}
                maxLength={2000}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className={`${INPUT_CLASS} py-2`}
              />
            </label>
          </div>
          <div className="sticky bottom-0 flex flex-col gap-2 border-t border-admin-gray-200 bg-white px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            {error && (
              <p role="alert" className="text-sm font-medium text-danger-ink">
                {error}
              </p>
            )}
            <div className="flex gap-2">
              <button
                type="submit"
                disabled={isSaving}
                className="min-h-[44px] flex-1 rounded-xl bg-admin-green-700 px-5 text-sm font-semibold text-white disabled:opacity-50"
              >
                {isSaving ? 'Saving…' : 'Create vendor'}
              </button>
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] rounded-xl border border-admin-gray-300 px-4 text-sm font-semibold text-admin-gray-700"
              >
                Cancel
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}

function VendorDetailDrawer({
  vendorId,
  batches,
  getToken,
  onClose,
  onChanged,
}: {
  vendorId: string;
  batches: AdminBatch[];
  getToken: () => Promise<string | null>;
  onClose: () => void;
  onChanged: () => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useFocusTrap(true, containerRef, onClose);

  const [vendor, setVendor] = useState<VendorDetail | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Edit vendor form
  const [editingVendor, setEditingVendor] = useState(false);
  const [vName, setVName] = useState('');
  const [vCategory, setVCategory] = useState<VendorCategory>('TRANSPORT');
  const [vContact, setVContact] = useState('');
  const [vPhone, setVPhone] = useState('');
  const [vPayment, setVPayment] = useState('');
  const [vNotes, setVNotes] = useState('');
  const [vActive, setVActive] = useState(true);
  const [savingVendor, setSavingVendor] = useState(false);

  // Bill form
  const [billModalOpen, setBillModalOpen] = useState(false);
  const [editingBill, setEditingBill] = useState<VendorBill | null>(null);

  // Payment dialog
  const [payBill, setPayBill] = useState<VendorBill | null>(null);
  const [voidPaymentTarget, setVoidPaymentTarget] = useState<VendorPayment | null>(null);

  // Cancel confirm
  const [cancelBillTarget, setCancelBillTarget] = useState<VendorBill | null>(null);
  const [cancelling, setCancelling] = useState(false);

  // Statement
  const [stmtFrom, setStmtFrom] = useState('');
  const [stmtTo, setStmtTo] = useState(() => todayIst());
  const [statement, setStatement] = useState<VendorStatement | null>(null);
  const [stmtLoading, setStmtLoading] = useState(false);
  const [stmtDownloading, setStmtDownloading] = useState(false);
  const [stmtError, setStmtError] = useState<string | null>(null);

  const today = todayIst();

  const loadDetail = useCallback(
    async (signal?: AbortSignal) => {
      setIsLoading(true);
      setError(null);
      try {
        const token = await getToken();
        if (!token || signal?.aborted) return;
        const data = await fetchVendorDetail(token, vendorId, signal);
        if (signal?.aborted) return;
        setVendor(data);
        // A statement already on screen no longer matches the bills.
        setStatement(null);
        setVName(data.name);
        setVCategory(data.category as VendorCategory);
        setVContact(data.contactName ?? '');
        setVPhone(data.phone ?? '');
        setVPayment(data.paymentDetails ?? '');
        setVNotes(data.notes ?? '');
        setVActive(data.isActive);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setError(err instanceof Error ? err.message : 'Unable to load vendor details.');
      } finally {
        if (!signal?.aborted) setIsLoading(false);
      }
    },
    [getToken, vendorId],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadDetail(controller.signal);
    return () => controller.abort();
  }, [loadDetail]);

  const handleSaveVendor = async (e: FormEvent) => {
    e.preventDefault();
    setSavingVendor(true);
    setError(null);
    setNotice(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Session expired.');
      await updateVendor(token, vendorId, {
        name: vName.trim(),
        category: vCategory,
        contactName: vContact.trim() || null,
        phone: vPhone.trim() || null,
        paymentDetails: vPayment.trim() || null,
        notes: vNotes.trim() || null,
        isActive: vActive,
      });
      setEditingVendor(false);
      setNotice('Vendor details saved.');
      await loadDetail();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save vendor.');
    } finally {
      setSavingVendor(false);
    }
  };

  const handleConfirmCancelBill = async () => {
    if (!cancelBillTarget || cancelling) return;
    setCancelling(true);
    setError(null);
    setNotice(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Session expired.');
      await cancelVendorBill(token, cancelBillTarget.id);
      setCancelBillTarget(null);
      setNotice('Bill cancelled.');
      await loadDetail();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to cancel bill.');
    } finally {
      setCancelling(false);
    }
  };

  const handleLoadStatement = async () => {
    setStmtLoading(true);
    setStmtError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Session expired.');
      const res = await fetchVendorStatement(token, vendorId, {
        from: stmtFrom || undefined,
        to: stmtTo || undefined,
      });
      setStatement(res);
    } catch (err) {
      setStmtError(err instanceof Error ? err.message : 'Unable to load statement.');
    } finally {
      setStmtLoading(false);
    }
  };

  const handleDownloadStatement = async () => {
    if (stmtDownloading) return;
    setStmtDownloading(true);
    setStmtError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Session expired.');
      const blob = await downloadVendorStatementXlsx(token, vendorId, {
        from: stmtFrom || undefined,
        to: stmtTo || undefined,
      });
      saveBlob(blob, `vendor-statement-${vendorId}.xlsx`);
    } catch (err) {
      setStmtError(err instanceof Error ? err.message : 'Unable to download statement.');
    } finally {
      setStmtDownloading(false);
    }
  };

  const batchesById = useMemo(() => new Map(batches.map((b) => [b.id, b])), [batches]);

  return createPortal(
    <div
      className="admin-studio fixed inset-0 z-50 flex items-end justify-end bg-black/50 sm:p-0"
      role="presentation"
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
    >
      <div
        ref={containerRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="flex h-[100dvh] w-full flex-col overflow-hidden bg-admin-gray-50 sm:max-w-2xl sm:shadow-2xl"
      >
        <header className="flex items-center justify-between gap-3 border-b border-admin-gray-200 bg-white px-4 py-3 sm:px-6">
          <div className="min-w-0">
            <p className="font-mono text-[11px] uppercase tracking-[0.06em] text-admin-green-700">
              Vendor panel
            </p>
            <h3 id={titleId} className="truncate font-headline text-lg font-semibold text-admin-gray-900">
              {vendor?.name ?? 'Vendor details'}
            </h3>
          </div>
          <button
            type="button"
            aria-label="Close vendor panel"
            onClick={onClose}
            className="inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-full text-admin-gray-700 hover:bg-admin-gray-100"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </header>

        <div className="flex-1 space-y-5 overflow-y-auto p-4 pb-[max(2rem,env(safe-area-inset-bottom))] sm:p-6">
          {error && !cancelBillTarget && (
            <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-error-container bg-error-container/30 p-3 text-sm text-danger-ink">
              <span>{error}</span>
              <button
                type="button"
                onClick={() => void loadDetail()}
                className="min-h-[44px] rounded-lg border border-danger-ink/30 bg-white px-3 text-xs font-semibold"
              >
                Retry
              </button>
            </div>
          )}
          {notice && (
            <p role="status" className="rounded-xl border border-admin-green-200 bg-admin-green-50 p-3 text-sm text-admin-green-800">
              {notice}
            </p>
          )}

          {isLoading && !vendor ? (
            <div aria-busy="true" className="h-40 rounded-2xl bg-white animate-pulse" />
          ) : vendor ? (
            <>
              {/* Vendor overview & private payment details */}
              <div className="rounded-2xl border border-admin-gray-200 bg-white p-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-full bg-admin-gray-100 px-2.5 py-0.5 font-mono text-[11px] font-medium text-admin-gray-700">
                        {categoryText(vendor.category)}
                      </span>
                      <span className={statusBadgeClass(vendor.isActive ? 'ACTIVE' : 'CLOSED')}>
                        {vendor.isActive ? 'Active' : 'Inactive'}
                      </span>
                    </div>
                    {(vendor.contactName || vendor.phone) && (
                      <p className="mt-2 text-sm text-admin-gray-700">
                        {[vendor.contactName, vendor.phone].filter(Boolean).join(' · ')}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setEditingVendor((v) => !v)}
                    className={ADMIN_TABLE_ACTION_BTN}
                  >
                    {editingVendor ? 'Cancel edit' : 'Edit vendor'}
                  </button>
                </div>

                <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                  <div className="rounded-xl bg-admin-gray-50 p-3">
                    <dt className="text-xs text-admin-gray-500">Billed</dt>
                    <dd className="font-semibold tabular-nums">{formatPaise(vendor.billedPaise)}</dd>
                  </div>
                  <div className="rounded-xl bg-admin-gray-50 p-3">
                    <dt className="text-xs text-admin-gray-500">Paid</dt>
                    <dd className="font-semibold tabular-nums text-admin-green-700">{formatPaise(vendor.paidPaise)}</dd>
                  </div>
                  <div className="rounded-xl bg-admin-gray-50 p-3">
                    <dt className="text-xs text-admin-gray-500">Outstanding</dt>
                    <dd className="font-semibold tabular-nums">{formatPaise(vendor.outstandingPaise)}</dd>
                  </div>
                  <div className={`rounded-xl p-3 ${vendor.overduePaise > 0 ? 'bg-rose-50' : 'bg-admin-gray-50'}`}>
                    <dt className={`text-xs ${vendor.overduePaise > 0 ? 'text-rose-800' : 'text-admin-gray-500'}`}>Overdue</dt>
                    <dd className={`font-semibold tabular-nums ${vendor.overduePaise > 0 ? 'text-rose-900' : ''}`}>
                      {formatPaise(vendor.overduePaise)}
                    </dd>
                  </div>
                </dl>

                {/* Payment details shown ONLY inside this vendor panel */}
                <div className="rounded-xl border border-admin-gold-200 bg-admin-gold-50/40 p-3">
                  <p className="font-mono text-[11px] uppercase tracking-[0.06em] text-admin-gold-800">
                    Payment details (finance only)
                  </p>
                  <p className="mt-1 break-words text-sm text-admin-gray-900">
                    {vendor.paymentDetails || 'No payment details saved.'}
                  </p>
                </div>

                {vendor.notes && (
                  <p className="whitespace-pre-line text-sm text-admin-gray-600">{vendor.notes}</p>
                )}

                {editingVendor && (
                  <form onSubmit={(e) => void handleSaveVendor(e)} className="space-y-3 border-t border-admin-gray-200 pt-3">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <label className="flex flex-col gap-1 text-xs font-semibold text-admin-gray-700">
                        Name
                        <input type="text" required minLength={2} maxLength={150} value={vName} onChange={(e) => setVName(e.target.value)} className={INPUT_CLASS} />
                      </label>
                      <label className="flex flex-col gap-1 text-xs font-semibold text-admin-gray-700">
                        Category
                        <select value={vCategory} onChange={(e) => setVCategory(e.target.value as VendorCategory)} className={INPUT_CLASS}>
                          {VENDOR_CATEGORIES.map((c) => (
                            <option key={c.value} value={c.value}>{c.label}</option>
                          ))}
                        </select>
                      </label>
                      <label className="flex flex-col gap-1 text-xs font-semibold text-admin-gray-700">
                        Contact name
                        <input type="text" maxLength={150} value={vContact} onChange={(e) => setVContact(e.target.value)} className={INPUT_CLASS} />
                      </label>
                      <label className="flex flex-col gap-1 text-xs font-semibold text-admin-gray-700">
                        Phone
                        <input type="tel" maxLength={16} value={vPhone} onChange={(e) => setVPhone(e.target.value)} className={INPUT_CLASS} />
                      </label>
                    </div>
                    <label className="flex flex-col gap-1 text-xs font-semibold text-admin-gray-700">
                      Payment details
                      <input type="text" maxLength={300} value={vPayment} onChange={(e) => setVPayment(e.target.value)} className={INPUT_CLASS} />
                    </label>
                    <label className="flex flex-col gap-1 text-xs font-semibold text-admin-gray-700">
                      Notes
                      <textarea rows={2} maxLength={2000} value={vNotes} onChange={(e) => setVNotes(e.target.value)} className={`${INPUT_CLASS} py-2`} />
                    </label>
                    <label className="studio-raw inline-flex min-h-[44px] items-center gap-2 text-sm text-admin-gray-800">
                      <input type="checkbox" checked={vActive} onChange={(e) => setVActive(e.target.checked)} className="h-4 w-4 rounded border-admin-gray-300 text-admin-green-700" />
                      <span>Active vendor</span>
                    </label>
                    <button
                      type="submit"
                      disabled={savingVendor}
                      className="min-h-[44px] w-full sm:w-auto rounded-xl bg-admin-green-700 px-5 text-sm font-semibold text-white disabled:opacity-50"
                    >
                      {savingVendor ? 'Saving…' : 'Save vendor'}
                    </button>
                  </form>
                )}
              </div>

              {/* Bills */}
              <section className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="font-headline text-base font-semibold text-admin-gray-900">
                    Bills ({vendor.bills.length})
                  </h4>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingBill(null);
                      setBillModalOpen(true);
                    }}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-admin-green-700 px-4 text-sm font-semibold text-white hover:bg-admin-green-800"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    <span>Add bill</span>
                  </button>
                </div>

                {vendor.bills.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-admin-gray-300 bg-white p-4 text-center text-sm text-admin-gray-500">
                    No bills recorded for this vendor yet.
                  </p>
                ) : (
                  <ul className="space-y-3">
                    {vendor.bills.map((bill) => {
                      const overdue = isBillOverdue(bill, today);
                      const cancelled = Boolean(bill.cancelledAt);
                      const unpaid = bill.paidPaise === 0;
                      const batch = bill.batchId ? batchesById.get(bill.batchId) : undefined;
                      return (
                        <li
                          key={bill.id}
                          className={`rounded-2xl border bg-white p-4 space-y-3 ${
                            overdue ? 'border-rose-300' : 'border-admin-gray-200'
                          }`}
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-semibold text-admin-gray-900">
                                  {bill.description}
                                </span>
                                {bill.billNumber && (
                                  <span className="font-mono text-xs text-admin-gray-500">
                                    #{bill.billNumber}
                                  </span>
                                )}
                                {cancelled && (
                                  <span className={statusBadgeClass('CANCELLED')}>Cancelled</span>
                                )}
                                {overdue && (
                                  <span className="inline-flex items-center gap-1 rounded-full bg-error-container px-2 py-0.5 font-mono text-[11px] font-semibold uppercase text-danger-ink">
                                    <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                                    Overdue
                                  </span>
                                )}
                                {!cancelled && !overdue && bill.outstandingPaise === 0 && (
                                  <span className={statusBadgeClass('CONFIRMED')}>Paid</span>
                                )}
                              </div>
                              <p className="mt-1 text-xs text-admin-gray-500">
                                Bill date: {formatIsoDate(bill.billDate)}
                                {bill.dueDate ? ` · Due: ${formatIsoDate(bill.dueDate)}` : ''}
                                {batch ? ` · Batch: ${batch.batchCode}` : ''}
                              </p>
                            </div>
                            <div className="text-right tabular-nums">
                              <p className="font-semibold text-admin-gray-900">{formatPaise(bill.amountPaise)}</p>
                              <p className="text-xs text-admin-gray-500">
                                Paid {formatPaise(bill.paidPaise)} · Due {formatPaise(bill.outstandingPaise)}
                              </p>
                            </div>
                          </div>

                          {bill.payments.length > 0 && (
                            <ul className="divide-y divide-admin-gray-100 rounded-xl bg-admin-gray-50 px-3 py-1 text-xs">
                              {bill.payments.map((p) => {
                                const isVoided = Boolean(p.voidedAt);
                                return (
                                  <li
                                    key={p.id}
                                    className="flex flex-wrap items-center justify-between gap-2 py-2"
                                  >
                                    <div className="min-w-0 flex-1 space-y-0.5">
                                      <div className="flex flex-wrap items-center gap-2">
                                        <span
                                          className={
                                            isVoided
                                              ? 'line-through text-admin-gray-500'
                                              : 'text-admin-gray-700'
                                          }
                                        >
                                          {formatIsoDate(p.paidOn)} · {methodText(p.method)}
                                          {p.reference ? ` · Ref: ${p.reference}` : ''}
                                        </span>
                                        {isVoided && (
                                          <span className={statusBadgeClass('CANCELLED')}>
                                            Cancelled
                                          </span>
                                        )}
                                      </div>
                                      {isVoided && (
                                        <p className="text-[11px] text-admin-gray-600">
                                          {p.voidReason ? `Reason: ${p.voidReason}` : 'Cancelled'}
                                          {p.voidedAt
                                            ? ` · ${formatDateTimeIst(p.voidedAt)}`
                                            : ''}
                                        </p>
                                      )}
                                    </div>
                                    <div className="flex items-center gap-2">
                                      <span
                                        className={`font-semibold tabular-nums ${
                                          isVoided
                                            ? 'line-through text-admin-gray-400'
                                            : 'text-admin-green-700'
                                        }`}
                                      >
                                        {formatPaise(p.amountPaise)}
                                      </span>
                                      {!isVoided && (
                                        <button
                                          type="button"
                                          onClick={() => setVoidPaymentTarget(p)}
                                          className="min-h-[44px] sm:min-h-[32px] rounded-lg border border-rose-300 bg-white px-2.5 text-[11px] font-semibold text-danger-ink hover:bg-rose-50"
                                        >
                                          Cancel this payment
                                        </button>
                                      )}
                                    </div>
                                  </li>
                                );
                              })}
                            </ul>
                          )}

                          {!cancelled && (
                            <div className="flex flex-wrap gap-2">
                              {bill.outstandingPaise > 0 && (
                                <button
                                  type="button"
                                  onClick={() => setPayBill(bill)}
                                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-admin-green-700 px-4 text-xs font-semibold text-white hover:bg-admin-green-800"
                                >
                                  <IndianRupee className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>Record payment</span>
                                </button>
                              )}
                              {unpaid && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingBill(bill);
                                      setBillModalOpen(true);
                                    }}
                                    className={ADMIN_TABLE_ACTION_BTN}
                                  >
                                    Edit bill
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setError(null);
                                      setCancelBillTarget(bill);
                                    }}
                                    className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-rose-300 bg-white px-3 text-xs font-semibold text-danger-ink hover:bg-rose-50"
                                  >
                                    Cancel bill
                                  </button>
                                </>
                              )}
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>

              {/* Statement */}
              <section className="rounded-2xl border border-admin-gray-200 bg-white p-4 space-y-3">
                <h4 className="font-headline text-base font-semibold text-admin-gray-900">
                  Vendor statement
                </h4>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="flex flex-col gap-1 text-xs font-semibold text-admin-gray-700">
                    From date
                    <input
                      type="date"
                      value={stmtFrom}
                      onChange={(e) => setStmtFrom(e.target.value)}
                      className={INPUT_CLASS}
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-xs font-semibold text-admin-gray-700">
                    To date
                    <input
                      type="date"
                      value={stmtTo}
                      onChange={(e) => setStmtTo(e.target.value)}
                      className={INPUT_CLASS}
                    />
                  </label>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={stmtLoading}
                    onClick={() => void handleLoadStatement()}
                    className="min-h-[44px] rounded-xl bg-admin-green-700 px-4 text-sm font-semibold text-white disabled:opacity-50"
                  >
                    {stmtLoading ? 'Loading…' : 'View statement'}
                  </button>
                  <button
                    type="button"
                    disabled={stmtDownloading}
                    onClick={() => void handleDownloadStatement()}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-admin-gray-300 bg-white px-4 text-sm font-semibold text-admin-gray-800 hover:border-admin-green-700 disabled:opacity-50"
                  >
                    <Download className="h-4 w-4" aria-hidden="true" />
                    <span>{stmtDownloading ? 'Downloading…' : 'Download Excel'}</span>
                  </button>
                </div>
                {stmtError && (
                  <p role="alert" className="text-sm font-medium text-danger-ink">
                    {stmtError}
                  </p>
                )}
                {statement && (
                  <div className="space-y-3 pt-2">
                    <div className="grid grid-cols-2 gap-3 text-sm">
                      <div className="rounded-xl bg-admin-gray-50 p-3">
                        <p className="text-xs text-admin-gray-500">Opening balance</p>
                        <p className="font-semibold tabular-nums">{formatPaise(statement.openingBalancePaise)}</p>
                      </div>
                      <div className="rounded-xl bg-admin-gray-50 p-3">
                        <p className="text-xs text-admin-gray-500">Closing balance</p>
                        <p className="font-semibold tabular-nums">{formatPaise(statement.closingBalancePaise)}</p>
                      </div>
                    </div>
                    {statement.rows.length === 0 ? (
                      <p className="text-sm text-admin-gray-500">No entries in this date range.</p>
                    ) : (
                      <div className="overflow-x-auto rounded-xl border border-admin-gray-200">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-admin-gray-50 font-mono uppercase text-admin-gray-600">
                            <tr>
                              <th className="px-3 py-2">Date</th>
                              <th className="px-3 py-2">Type</th>
                              <th className="px-3 py-2">Description</th>
                              <th className="px-3 py-2 text-right">Bill</th>
                              <th className="px-3 py-2 text-right">Paid</th>
                              <th className="px-3 py-2 text-right">Balance</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-admin-gray-100">
                            {statement.rows.map((r, i) => (
                              <tr key={`${r.entryDate}-${r.entryType}-${i}`}>
                                <td className="px-3 py-2 whitespace-nowrap">{formatIsoDate(r.entryDate)}</td>
                                <td className="px-3 py-2 font-mono">{r.entryType}</td>
                                <td className="px-3 py-2">
                                  {r.description}
                                  {r.reference ? ` (${r.reference})` : ''}
                                </td>
                                <td className="px-3 py-2 text-right tabular-nums">
                                  {r.billPaise > 0 ? formatPaise(r.billPaise) : '—'}
                                </td>
                                <td className="px-3 py-2 text-right tabular-nums text-admin-green-700">
                                  {r.paymentPaise > 0 ? formatPaise(r.paymentPaise) : '—'}
                                </td>
                                <td className="px-3 py-2 text-right font-semibold tabular-nums">
                                  {formatPaise(r.runningBalancePaise)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}
              </section>
            </>
          ) : null}
        </div>

        {billModalOpen && (
          <VendorBillDialog
            vendorId={vendorId}
            bill={editingBill}
            batches={batches}
            getToken={getToken}
            onClose={() => {
              setBillModalOpen(false);
              setEditingBill(null);
            }}
            onSaved={() => {
              setBillModalOpen(false);
              setEditingBill(null);
              setNotice(editingBill ? 'Bill updated.' : 'Bill added.');
              void loadDetail();
              onChanged();
            }}
          />
        )}

        {payBill && (
          <RecordVendorPaymentDialog
            bill={payBill}
            getToken={getToken}
            onClose={() => setPayBill(null)}
            onRecorded={() => {
              setPayBill(null);
              setNotice('Payment recorded.');
              void loadDetail();
              onChanged();
            }}
          />
        )}

        {cancelBillTarget && (
          <ConfirmCancelBillDialog
            bill={cancelBillTarget}
            busy={cancelling}
            error={error}
            onClose={() => {
              setCancelBillTarget(null);
              setError(null);
            }}
            onConfirm={() => void handleConfirmCancelBill()}
          />
        )}

        {voidPaymentTarget && (
          <VoidVendorPaymentDialog
            payment={voidPaymentTarget}
            getToken={getToken}
            onClose={() => setVoidPaymentTarget(null)}
            onVoided={() => {
              setVoidPaymentTarget(null);
              setNotice('Payment cancelled. The amount is due again.');
              void loadDetail();
              onChanged();
            }}
          />
        )}
      </div>
    </div>,
    document.body,
  );
}

function VendorBillDialog({
  vendorId,
  bill,
  batches,
  getToken,
  onClose,
  onSaved,
}: {
  vendorId: string;
  bill: VendorBill | null;
  batches: AdminBatch[];
  getToken: () => Promise<string | null>;
  onClose: () => void;
  onSaved: () => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useFocusTrap(true, containerRef, onClose);

  const [description, setDescription] = useState(bill?.description ?? '');
  const [billNumber, setBillNumber] = useState(bill?.billNumber ?? '');
  const [batchId, setBatchId] = useState(bill?.batchId ?? '');
  const [amountInr, setAmountInr] = useState(bill ? paiseToInrInput(bill.amountPaise) : '');
  const [billDate, setBillDate] = useState(bill?.billDate ?? todayIst());
  const [dueDate, setDueDate] = useState(bill?.dueDate ?? '');
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const cleanedAmount = amountInr.replace(/[,\s₹]/g, '');
    if (!parseAmountToPaise(cleanedAmount)) {
      setError('Enter a valid positive amount in ₹ (up to 2 decimals).');
      return;
    }
    if (description.trim().length < 2) {
      setError('Description must be at least 2 characters.');
      return;
    }
    setIsSaving(true);
    setError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Session expired.');
      if (bill) {
        await updateVendorBill(token, bill.id, {
          batchId: batchId || null,
          billNumber: billNumber.trim() || null,
          description: description.trim(),
          amountInr: cleanedAmount,
          billDate,
          dueDate: dueDate || null,
        });
      } else {
        await createVendorBill(token, vendorId, {
          batchId: batchId || null,
          billNumber: billNumber.trim() || null,
          description: description.trim(),
          amountInr: cleanedAmount,
          billDate,
          dueDate: dueDate || null,
        });
      }
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save bill.');
    } finally {
      setIsSaving(false);
    }
  };

  return createPortal(
    <div
      className="admin-studio fixed inset-0 z-[60] flex items-end justify-center bg-black/60 sm:items-center sm:p-4"
      role="presentation"
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
    >
      <div
        ref={containerRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[100dvh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl bg-white sm:max-h-[90vh] sm:rounded-3xl"
      >
        <div className="flex items-center justify-between border-b border-admin-gray-200 px-5 py-4">
          <h3 id={titleId} className="font-headline text-lg font-semibold text-admin-gray-900">
            {bill ? 'Edit bill' : 'Add bill'}
          </h3>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="inline-flex h-[44px] w-[44px] items-center justify-center rounded-full text-admin-gray-700 hover:bg-admin-gray-100"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
        <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-1 flex-col overflow-y-auto">
          <div className="flex flex-1 flex-col gap-3 p-5">
            <label className="flex flex-col gap-1 text-sm font-semibold text-admin-gray-800">
              Description
              <input
                type="text"
                required
                minLength={2}
                maxLength={200}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className={INPUT_CLASS}
              />
            </label>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-sm font-semibold text-admin-gray-800">
                Bill number
                <input
                  type="text"
                  maxLength={60}
                  value={billNumber}
                  onChange={(e) => setBillNumber(e.target.value)}
                  placeholder="Optional"
                  className={INPUT_CLASS}
                />
              </label>
              <label className="flex flex-col gap-1 text-sm font-semibold text-admin-gray-800">
                Amount (₹)
                <input
                  type="text"
                  inputMode="decimal"
                  required
                  value={amountInr}
                  onChange={(e) => setAmountInr(e.target.value)}
                  className={`${INPUT_CLASS} tabular-nums`}
                />
              </label>
            </div>
            <label className="flex flex-col gap-1 text-sm font-semibold text-admin-gray-800">
              Linked batch (optional)
              <select value={batchId} onChange={(e) => setBatchId(e.target.value)} className={INPUT_CLASS}>
                <option value="">No batch linked</option>
                {batches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.batchCode} ({formatIsoDate(b.startDate)})
                  </option>
                ))}
              </select>
            </label>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-sm font-semibold text-admin-gray-800">
                Bill date
                <input type="date" value={billDate} onChange={(e) => setBillDate(e.target.value)} className={INPUT_CLASS} />
              </label>
              <label className="flex flex-col gap-1 text-sm font-semibold text-admin-gray-800">
                Due date
                <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className={INPUT_CLASS} />
              </label>
            </div>
          </div>
          <div className="sticky bottom-0 flex flex-col gap-2 border-t border-admin-gray-200 bg-white px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            {error && (
              <p role="alert" className="text-sm font-medium text-danger-ink">
                {error}
              </p>
            )}
            <div className="flex gap-2">
              <button
                type="submit"
                disabled={isSaving}
                className="min-h-[44px] flex-1 rounded-xl bg-admin-green-700 px-5 text-sm font-semibold text-white disabled:opacity-50"
              >
                {isSaving ? 'Saving…' : bill ? 'Save bill' : 'Add bill'}
              </button>
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] rounded-xl border border-admin-gray-300 px-4 text-sm font-semibold text-admin-gray-700"
              >
                Cancel
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}

function RecordVendorPaymentDialog({
  bill,
  getToken,
  onClose,
  onRecorded,
}: {
  bill: VendorBill;
  getToken: () => Promise<string | null>;
  onClose: () => void;
  onRecorded: () => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useFocusTrap(true, containerRef, onClose);

  // One Idempotency-Key generated per form opening; reused on retry after error/timeout.
  const idempotencyKeyRef = useRef<string>(newIdempotencyKey());
  const inFlightRef = useRef(false);

  const [amountInr, setAmountInr] = useState(() => paiseToInrInput(bill.outstandingPaise));
  const [method, setMethod] = useState<VendorPaymentMethod>('UPI');
  const [reference, setReference] = useState('');
  const [paidOn, setPaidOn] = useState(() => todayIst());
  const [confirming, setConfirming] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleReview = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const paise = parseAmountToPaise(amountInr);
    if (!paise) {
      setError('Enter a valid positive amount in ₹ (up to 2 decimals).');
      return;
    }
    if (paise > bill.outstandingPaise) {
      setError(`Amount cannot exceed outstanding balance (${formatPaise(bill.outstandingPaise)}).`);
      return;
    }
    setConfirming(true);
  };

  const handleConfirm = async () => {
    if (inFlightRef.current || isSubmitting) return;
    const cleanedAmount = amountInr.replace(/[,\s₹]/g, '');
    const paise = parseAmountToPaise(cleanedAmount);
    if (!paise || paise > bill.outstandingPaise) {
      setError(`Amount cannot exceed outstanding balance (${formatPaise(bill.outstandingPaise)}).`);
      setConfirming(false);
      return;
    }
    inFlightRef.current = true;
    setIsSubmitting(true);
    setError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Session expired.');
      await recordVendorPayment(
        token,
        bill.id,
        {
          amountInr: cleanedAmount,
          method,
          reference: reference.trim() || null,
          paidOn: paidOn || todayIst(),
        },
        idempotencyKeyRef.current,
      );
      onRecorded();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to record payment. Retry safely.');
    } finally {
      inFlightRef.current = false;
      setIsSubmitting(false);
    }
  };

  const reviewedPaise = parseAmountToPaise(amountInr) ?? 0;

  return createPortal(
    <div
      className="admin-studio fixed inset-0 z-[60] flex items-end justify-center bg-black/60 sm:items-center sm:p-4"
      role="presentation"
      onClick={(e) => {
        e.stopPropagation();
        if (!isSubmitting) onClose();
      }}
    >
      <div
        ref={containerRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[100dvh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl bg-white sm:max-h-[90vh] sm:rounded-3xl"
      >
        <div className="flex items-center justify-between border-b border-admin-gray-200 px-5 py-4">
          <h3 id={titleId} className="font-headline text-lg font-semibold text-admin-gray-900">
            Record vendor payment
          </h3>
          <button
            type="button"
            aria-label="Close"
            disabled={isSubmitting}
            onClick={onClose}
            className="inline-flex h-[44px] w-[44px] items-center justify-center rounded-full text-admin-gray-700 hover:bg-admin-gray-100 disabled:opacity-50"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {!confirming ? (
          <form onSubmit={handleReview} className="flex flex-1 flex-col overflow-y-auto">
            <div className="flex flex-1 flex-col gap-3 p-5">
              <p className="text-sm text-admin-gray-700">
                Bill: <span className="font-semibold">{bill.description}</span>
                <br />
                Outstanding:{' '}
                <span className="font-semibold tabular-nums">
                  {formatPaise(bill.outstandingPaise)}
                </span>
              </p>
              <label className="flex flex-col gap-1 text-sm font-semibold text-admin-gray-800">
                Payment amount (₹)
                <input
                  type="text"
                  inputMode="decimal"
                  required
                  value={amountInr}
                  onChange={(e) => setAmountInr(e.target.value)}
                  className={`${INPUT_CLASS} tabular-nums`}
                />
              </label>
              <label className="flex flex-col gap-1 text-sm font-semibold text-admin-gray-800">
                Method
                <select
                  value={method}
                  onChange={(e) => setMethod(e.target.value as VendorPaymentMethod)}
                  className={INPUT_CLASS}
                >
                  {PAYMENT_METHODS.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-sm font-semibold text-admin-gray-800">
                Reference (UTR / receipt no.)
                <input
                  type="text"
                  maxLength={120}
                  value={reference}
                  onChange={(e) => setReference(e.target.value)}
                  placeholder="Optional"
                  className={INPUT_CLASS}
                />
              </label>
              <label className="flex flex-col gap-1 text-sm font-semibold text-admin-gray-800">
                Paid on
                <input
                  type="date"
                  value={paidOn}
                  onChange={(e) => setPaidOn(e.target.value)}
                  className={INPUT_CLASS}
                />
              </label>
            </div>
            <div className="sticky bottom-0 flex flex-col gap-2 border-t border-admin-gray-200 bg-white px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
              {error && (
                <p role="alert" className="text-sm font-medium text-danger-ink">
                  {error}
                </p>
              )}
              <div className="flex gap-2">
                <button
                  type="submit"
                  className="min-h-[44px] flex-1 rounded-xl bg-admin-green-700 px-5 text-sm font-semibold text-white"
                >
                  Review payment
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[44px] rounded-xl border border-admin-gray-300 px-4 text-sm font-semibold text-admin-gray-700"
                >
                  Cancel
                </button>
              </div>
            </div>
          </form>
        ) : (
          <div className="flex flex-1 flex-col justify-between">
            <div className="space-y-3 p-5 text-sm text-admin-gray-800">
              <p className="font-semibold text-admin-gray-900">
                Confirm recording this payment?
              </p>
              <dl className="space-y-2 rounded-xl border border-admin-gray-200 bg-admin-gray-50 p-4">
                <div className="flex justify-between">
                  <dt className="text-admin-gray-500">Bill</dt>
                  <dd className="font-medium text-right">{bill.description}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-admin-gray-500">Amount</dt>
                  <dd className="font-bold tabular-nums">{formatPaise(reviewedPaise)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-admin-gray-500">Method</dt>
                  <dd className="font-medium">{methodText(method)}</dd>
                </div>
                {reference.trim() && (
                  <div className="flex justify-between">
                    <dt className="text-admin-gray-500">Reference</dt>
                    <dd className="font-mono text-xs">{reference.trim()}</dd>
                  </div>
                )}
                <div className="flex justify-between">
                  <dt className="text-admin-gray-500">Paid on</dt>
                  <dd>{formatIsoDate(paidOn || todayIst())}</dd>
                </div>
              </dl>
              <p className="text-xs text-admin-gray-500">
                Vendor payments are append-only and protected against duplicate submission.
              </p>
            </div>
            <div className="sticky bottom-0 flex flex-col gap-2 border-t border-admin-gray-200 bg-white px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
              {error && (
                <p role="alert" className="text-sm font-medium text-danger-ink">
                  {error}
                </p>
              )}
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => void handleConfirm()}
                  className="min-h-[44px] flex-1 rounded-xl bg-admin-green-700 px-5 text-sm font-semibold text-white disabled:opacity-50"
                >
                  {isSubmitting ? 'Recording…' : 'Confirm payment'}
                </button>
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => setConfirming(false)}
                  className="min-h-[44px] rounded-xl border border-admin-gray-300 px-4 text-sm font-semibold text-admin-gray-700 disabled:opacity-50"
                >
                  Back
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

function ConfirmCancelBillDialog({
  bill,
  busy,
  error,
  onClose,
  onConfirm,
}: {
  bill: VendorBill;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useFocusTrap(true, containerRef, onClose);

  return createPortal(
    <div
      className="admin-studio fixed inset-0 z-[60] flex items-end justify-center bg-black/60 sm:items-center sm:p-4"
      role="presentation"
      onClick={(e) => {
        e.stopPropagation();
        if (!busy) onClose();
      }}
    >
      <div
        ref={containerRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm rounded-t-3xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-4 sm:rounded-3xl"
      >
        <h3 id={titleId} className="font-headline text-lg font-semibold text-admin-gray-900">
          Cancel unpaid bill?
        </h3>
        <p className="text-sm text-admin-gray-700">
          This cancels <span className="font-semibold">{bill.description}</span> (
          <span className="tabular-nums">{formatPaise(bill.amountPaise)}</span>) and removes its
          linked expense entry.
        </p>
        {error && (
          <p role="alert" className="text-sm font-medium text-danger-ink">
            {error}
          </p>
        )}
        <div className="flex gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className="min-h-[44px] flex-1 rounded-xl bg-danger-ink px-4 text-sm font-semibold text-white disabled:opacity-50"
          >
            {busy ? 'Cancelling…' : 'Cancel bill'}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="min-h-[44px] rounded-xl border border-admin-gray-300 px-4 text-sm font-semibold text-admin-gray-700"
          >
            Keep
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function VoidVendorPaymentDialog({
  payment,
  getToken,
  onClose,
  onVoided,
}: {
  payment: VendorPayment;
  getToken: () => Promise<string | null>;
  onClose: () => void;
  onVoided: () => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useFocusTrap(true, containerRef, onClose);

  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const cleaned = reason.trim();
    if (cleaned.length < 3) {
      setError('Enter a reason (at least 3 characters).');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Session expired.');
      await voidVendorPayment(token, payment.id, cleaned);
      onVoided();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to cancel payment.');
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div
      className="admin-studio fixed inset-0 z-[60] flex items-end justify-center bg-black/60 sm:items-center sm:p-4"
      role="presentation"
      onClick={(e) => {
        e.stopPropagation();
        if (!busy) onClose();
      }}
    >
      <div
        ref={containerRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm rounded-t-3xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-4 sm:rounded-3xl"
      >
        <h3 id={titleId} className="font-headline text-lg font-semibold text-admin-gray-900">
          Cancel this payment?
        </h3>
        <p className="text-sm text-admin-gray-700">
          Cancelling this payment of{' '}
          <span className="font-semibold tabular-nums">{formatPaise(payment.amountPaise)}</span>{' '}
          keeps it in the history struck through, and the amount becomes due again.
        </p>
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
          <label className="flex flex-col gap-1 text-sm font-semibold text-admin-gray-800">
            Reason for cancellation
            <textarea
              required
              minLength={3}
              maxLength={300}
              rows={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Entered wrong amount or bill"
              className={`${INPUT_CLASS} py-2`}
            />
          </label>
          {error && (
            <p role="alert" className="text-sm font-medium text-danger-ink">
              {error}
            </p>
          )}
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={busy}
              className="min-h-[44px] flex-1 rounded-xl bg-danger-ink px-4 text-sm font-semibold text-white disabled:opacity-50"
            >
              {busy ? 'Cancelling…' : 'Cancel this payment'}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className="min-h-[44px] rounded-xl border border-admin-gray-300 px-4 text-sm font-semibold text-admin-gray-700"
            >
              Keep
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}
