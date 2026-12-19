import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BookingDocumentsPanel } from '../src/components/admin/billing/BookingDocumentsPanel';
import { BusinessTaxSettings } from '../src/components/admin/billing/BusinessTaxSettings';
import { DocumentDrawer } from '../src/components/admin/billing/DocumentDrawer';
import { InvoicesSection } from '../src/components/admin/billing/InvoicesSection';
import { IssueInvoiceDialog } from '../src/components/admin/billing/IssueInvoiceDialog';
import { AdminFinancePnlPanel } from '../src/components/admin/AdminFinancePnlPanel';
import type { AdminBatch, AdminTrip } from '../src/types/admin';
import type {
  BillingDocumentDetailResponse,
  BillingDocumentItem,
  BillingMetaResponse,
  BookingDocumentsResponse,
  InvoicingConfig,
} from '../src/types/billing';
import { getAllowedTabs, getDefaultTab, getRoleCapabilities } from '../src/utils/adminRoles';
import { ADMIN_TAB_LABELS } from '../src/utils/adminTabLabels';
import { getAllowedWorkspaces } from '../src/utils/adminWorkspaces';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const META_GST_OFF: BillingMetaResponse = {
  invoicePrefix: 'RE-INV',
  receiptPrefix: 'RE-RCP',
  gstEnabled: false,
  gstActive: false,
  registrationState: null,
  states: [
    { code: '29', name: 'Karnataka', isUtgst: false },
    { code: '32', name: 'Kerala', isUtgst: false },
  ],
};

const META_GST_ON: BillingMetaResponse = {
  ...META_GST_OFF,
  gstEnabled: true,
  gstActive: true,
  registrationState: '32',
};

const TRIPS = [{ id: 'trip-1', title: 'Netravathi Peak' }] as unknown as AdminTrip[];
const BATCHES = [
  { id: 'batch-1', tripId: 'trip-1', batchCode: 'NET-01', startDate: '2026-12-20' },
] as unknown as AdminBatch[];

const ISSUED_INVOICE: BillingDocumentItem = {
  id: 'doc-inv-1',
  kind: 'INVOICE',
  state: 'ISSUED',
  number: 'RE-INV-2026-0001',
  fyStartYear: 2026,
  bookingId: 'bk-1',
  paymentId: null,
  refundId: null,
  amountPaise: 500000,
  taxablePaise: 0,
  cgstPaise: 0,
  sgstPaise: 0,
  igstPaise: 0,
  isGst: false,
  issueDate: '2026-12-19',
  issuedAt: '2026-12-19T06:00:00Z',
  voidReason: null,
  voidedAt: null,
  replacesDocumentId: null,
  replacesNumber: null,
  replacedByNumber: null,
  isShared: false,
  shareExpiresAt: null,
  createdAt: '2026-12-19T06:00:00Z',
  bookingReference: 'RE-BK001',
  customerName: 'Asha Nair',
  tripTitle: 'Netravathi Peak',
  batchCode: 'NET-01',
  paymentStatus: 'PARTIALLY_PAID',
  isOutdated: true,
};

const DRAFT_INVOICE: BillingDocumentItem = {
  ...ISSUED_INVOICE,
  id: 'doc-draft-1',
  state: 'DRAFT',
  number: null,
  issueDate: null,
  issuedAt: null,
  isOutdated: false,
};

const PAYMENT_RECEIPT: BillingDocumentItem = {
  ...ISSUED_INVOICE,
  id: 'doc-rcp-1',
  kind: 'PAYMENT_RECEIPT',
  number: 'RE-RCP-2026-0001',
  paymentId: 'pay-1',
  amountPaise: 200000,
  paymentStatus: 'PARTIALLY_PAID',
  isOutdated: false,
};

const BASE_SETTINGS: InvoicingConfig = {
  businessName: 'Raw Escape',
  businessAddress: 'Kochi, Kerala',
  businessEmail: 'hello@rawescape.in',
  businessPhone: '+91 98450 00000',
  logoUrl: null,
  invoicePrefix: 'RE-INV',
  receiptPrefix: 'RE-RCP',
  invoiceFooter: null,
  terms: null,
  paymentInstructions: null,
  gst: {
    enabled: false,
    legalName: null,
    gstin: null,
    registeredAddress: null,
    registrationState: null,
    effectiveDate: null,
    sacCode: null,
    rateBps: null,
    pricingMethod: null,
    taxTreatmentConfirmed: false,
    taxTreatmentConfirmedNote: null,
  },
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  // Downloads revoke their URL on a timer that can outlive the test.
  URL.createObjectURL = () => 'blob:done';
  URL.revokeObjectURL = () => undefined;
});

describe('billing roles and workspaces', () => {
  it('assigns billing capabilities per role and keeps default tabs unchanged', () => {
    expect(getRoleCapabilities('super_admin')).toMatchObject({
      canViewBilling: true,
      canManageBilling: true,
      canManageBillingSettings: true,
      canDownloadLeaderReceipts: false,
    });
    expect(getRoleCapabilities('finance_manager')).toMatchObject({
      canViewBilling: true,
      canManageBilling: true,
      canManageBillingSettings: false,
      canDownloadLeaderReceipts: false,
    });
    expect(getRoleCapabilities('operations_manager')).toMatchObject({
      canViewBilling: true,
      canManageBilling: false,
      canManageBillingSettings: false,
      canDownloadLeaderReceipts: false,
    });
    expect(getRoleCapabilities('trek_leader')).toMatchObject({
      canViewBilling: false,
      canManageBilling: false,
      canManageBillingSettings: false,
      canDownloadLeaderReceipts: true,
    });
    expect(getRoleCapabilities('content_manager')).toMatchObject({
      canViewBilling: false,
      canManageBilling: false,
      canManageBillingSettings: false,
      canDownloadLeaderReceipts: false,
    });

    expect(getDefaultTab('super_admin')).toBe('overview');
    expect(getDefaultTab('operations_manager')).toBe('offline');
    expect(getDefaultTab('finance_manager')).toBe('money');
    expect(getDefaultTab('trek_leader')).toBe('departures');
    expect(getDefaultTab('content_manager')).toBe('cms');

    expect(ADMIN_TAB_LABELS.invoices).toBe('Invoices & receipts');
    expect(ADMIN_TAB_LABELS.business).toBe('Business & tax');

    const superWs = getAllowedWorkspaces(getAllowedTabs('super_admin'), 'super_admin');
    const moneyTabs = superWs.find((w) => w.key === 'money')!.pills.flatMap((p) => p.tabs);
    expect(moneyTabs.indexOf('invoices')).toBe(moneyTabs.indexOf('analytics') + 1);
    // The Money workspace opens its first pill: adding invoices must not change it for operations.
    const opsMoney = getAllowedWorkspaces(
      getAllowedTabs('operations_manager'),
      'operations_manager',
    ).find((w) => w.key === 'money')!;
    expect(opsMoney.pills[0].tabs[0]).toBe('analytics');
    const websiteTabs = superWs.find((w) => w.key === 'website')!.pills.flatMap((p) => p.tabs);
    expect(websiteTabs.indexOf('business')).toBe(websiteTabs.indexOf('automations') + 1);

    const opsTabs = getAllowedTabs('operations_manager');
    expect(opsTabs).toContain('invoices');
    expect(opsTabs).not.toContain('business');
  });
});

describe('InvoicesSection', () => {
  it('renders separate badges, outdated hint, hides GST when off, and prevents double export', async () => {
    let exportCalls = 0;
    let resolveExport!: (res: Response) => void;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/admin/billing/meta')) return json(META_GST_OFF);
        if (url.endsWith('/api/admin/billing/documents/search')) {
          return json({
            items: [ISSUED_INVOICE],
            total: 1,
            page: 1,
            pageSize: 25,
            summary: {
              invoicedPaise: 500000,
              receivedPaise: 200000,
              refundedPaise: 0,
              taxPaise: 0,
            },
          });
        }
        if (url.endsWith('/api/admin/billing/documents/export.xlsx')) {
          exportCalls += 1;
          return new Promise<Response>((resolve) => {
            resolveExport = resolve;
          });
        }
        return json({}, 404);
      }),
    );

    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: vi.fn(() => 'blob:test'),
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: vi.fn(),
    });

    render(
      <InvoicesSection
        getToken={async () => 'tok'}
        trips={TRIPS}
        batches={BATCHES}
        canManageBilling
      />,
    );

    expect(await screen.findAllByText('RE-INV-2026-0001')).not.toHaveLength(0);
    expect(screen.getAllByText('Booking changed since this was issued').length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Partially paid/).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'GST report' })).not.toBeInTheDocument();
    expect(screen.getByTestId('billing-summary')).not.toHaveTextContent(/GST/i);

    const exportBtn = screen.getByRole('button', { name: 'Export Excel' });
    fireEvent.click(exportBtn);
    fireEvent.click(exportBtn);
    await waitFor(() => expect(exportCalls).toBe(1));
    resolveExport(new Response(new Blob(['xlsx']), { status: 200 }));
    await waitFor(() => expect(exportBtn).not.toBeDisabled());
  });
});

describe('IssueInvoiceDialog', () => {
  it('shows no GST text at all when gstActive is false', () => {
    const { container } = render(
      <IssueInvoiceDialog
        bookingId="bk-1"
        bookingReference="RE-BK001"
        getToken={async () => 'tok'}
        meta={META_GST_OFF}
        canManageBilling={false}
        onClose={vi.fn()}
        onIssued={vi.fn()}
        onDraftExists={vi.fn()}
      />,
    );

    expect(container.parentElement?.textContent ?? '').not.toMatch(/gst/i);
    expect(screen.getByRole('dialog').textContent ?? '').not.toMatch(/gst/i);
  });

  it('shows tax review choice only for finance/super when API requires review, and prevents double issue', async () => {
    let calls = 0;
    const onIssued = vi.fn();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        calls += 1;
        if (calls === 1) {
          return json(
            {
              error: {
                message:
                  'This booking straddles the GST effective date and needs accounting review. Specify taxTreatment (GST or NON_GST) and a taxNote.',
              },
            },
            409,
          );
        }
        return json(ISSUED_INVOICE, 201);
      }),
    );

    render(
      <IssueInvoiceDialog
        bookingId="bk-1"
        bookingReference="RE-BK001"
        getToken={async () => 'tok'}
        meta={META_GST_ON}
        canManageBilling
        onClose={vi.fn()}
        onIssued={onIssued}
        onDraftExists={vi.fn()}
      />,
    );

    // The place of supply is never guessed: issuing without one sends nothing.
    fireEvent.click(screen.getByRole('button', { name: 'Issue' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Select a place of supply');
    expect(calls).toBe(0);
    fireEvent.change(screen.getByLabelText('Place of supply (required)'), {
      target: { value: '32' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Issue' }));
    expect(await screen.findByText('Tax treatment review required')).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Issue without GST'));
    fireEvent.change(screen.getByLabelText('Note (required)'), {
      target: { value: 'CA confirmed non-GST' },
    });

    const issueBtn = screen.getByRole('button', { name: 'Issue' });
    fireEvent.click(issueBtn);
    fireEvent.click(issueBtn);
    await waitFor(() => expect(onIssued).toHaveBeenCalledTimes(1));
    expect(calls).toBe(2);
  });
});

describe('BookingDocumentsPanel by role', () => {
  it('shows only issued payment receipts with Download for trek leaders', async () => {
    const docsRes: BookingDocumentsResponse = {
      documents: [ISSUED_INVOICE, DRAFT_INVOICE, PAYMENT_RECEIPT],
      payments: [],
      refunds: [],
      canInvoice: false,
      cannotInvoiceReason: null,
    };
    const fetchMock = vi.fn(async () => json(docsRes));
    vi.stubGlobal('fetch', fetchMock);

    render(
      <BookingDocumentsPanel
        bookingId="bk-1"
        bookingReference="RE-BK001"
        getToken={async () => 'tok'}
        canViewBilling={false}
        canManageBilling={false}
        canDownloadLeaderReceipts
      />,
    );

    expect(await screen.findByText('RE-RCP-2026-0001')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download' })).toBeInTheDocument();
    expect(screen.queryByText('RE-INV-2026-0001')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Issue invoice' })).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith(
      expect.stringContaining('/api/admin/billing/meta'),
      expect.anything(),
    );
  });

  it('prevents double-click on Create receipt and opens draft issue button for ops', async () => {
    let receiptCalls = 0;
    let resolveReceipt!: (res: Response) => void;
    const docsRes: BookingDocumentsResponse = {
      documents: [DRAFT_INVOICE],
      payments: [
        {
          id: 'pay-1',
          purpose: 'BOOKING',
          method: 'UPI',
          reference: 'ref-1',
          amountPaise: 200000,
          capturedAt: '2026-12-19T05:00:00Z',
          liveDocumentId: null,
        },
      ],
      refunds: [],
      canInvoice: false,
      cannotInvoiceReason: null,
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/admin/billing/meta')) return json(META_GST_OFF);
        if (url.endsWith('/api/admin/billing/bookings/bk-1/documents')) return json(docsRes);
        if (url.endsWith('/api/admin/billing/payments/pay-1/receipt')) {
          receiptCalls += 1;
          return new Promise<Response>((resolve) => {
            resolveReceipt = resolve;
          });
        }
        if (url.endsWith('/api/admin/billing/documents/doc-rcp-1')) {
          const detail: BillingDocumentDetailResponse = {
            item: PAYMENT_RECEIPT,
            snapshot: { customer: { phone: '9845012345' } },
            payments: [],
            refunds: [],
            auditHistory: [],
          };
          return json(detail);
        }
        return json({}, 404);
      }),
    );

    render(
      <BookingDocumentsPanel
        bookingId="bk-1"
        bookingReference="RE-BK001"
        getToken={async () => 'tok'}
        canViewBilling
        canManageBilling={false}
        canDownloadLeaderReceipts={false}
      />,
    );

    expect(await screen.findByRole('button', { name: 'Issue draft' })).toBeInTheDocument();
    const createBtn = screen.getByRole('button', { name: 'Create receipt' });
    fireEvent.click(createBtn);
    fireEvent.click(createBtn);
    await waitFor(() => expect(receiptCalls).toBe(1));
    resolveReceipt(json(PAYMENT_RECEIPT, 201));
    expect(await screen.findByRole('button', { name: 'Share on WhatsApp' })).toBeInTheDocument();
  });
});

describe('DocumentDrawer sharing', () => {
  it('hides Share on WhatsApp for drafts and opens wa.me with origin + path for issued documents', async () => {
    const mockWin = { opener: {} as unknown, location: { href: '' }, close: vi.fn() };
    vi.spyOn(window, 'open').mockReturnValue(mockWin as unknown as Window);

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/admin/billing/documents/doc-draft-1')) {
          return json({
            item: DRAFT_INVOICE,
            snapshot: { schema_version: 1, options: {} },
            payments: [],
            refunds: [],
            auditHistory: [],
          });
        }
        if (url.endsWith('/api/admin/billing/documents/doc-inv-1')) {
          return json({
            item: ISSUED_INVOICE,
            snapshot: { customer: { phone: '9845012345' } },
            payments: [],
            refunds: [],
            auditHistory: [],
          });
        }
        if (url.endsWith('/api/admin/billing/documents/doc-inv-1/share')) {
          return json({ path: '/document#secret-token-123456', expiresAt: '2027-01-18T00:00:00Z' });
        }
        return json({}, 404);
      }),
    );

    const { rerender } = render(
      <DocumentDrawer
        docId="doc-draft-1"
        getToken={async () => 'tok'}
        meta={META_GST_OFF}
        canManageBilling
        onClose={vi.fn()}
        onChanged={vi.fn()}
      />,
    );

    expect(await screen.findByRole('button', { name: 'Delete draft' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Share on WhatsApp' })).not.toBeInTheDocument();

    rerender(
      <DocumentDrawer
        docId="doc-inv-1"
        getToken={async () => 'tok'}
        meta={META_GST_OFF}
        canManageBilling
        onClose={vi.fn()}
        onChanged={vi.fn()}
      />,
    );

    const waBtn = await screen.findByRole('button', { name: 'Share on WhatsApp' });
    fireEvent.click(waBtn);
    await waitFor(() => expect(mockWin.location.href).toContain('https://wa.me/919845012345'));
    expect(mockWin.opener).toBeNull();
    expect(decodeURIComponent(mockWin.location.href)).toContain('RE-INV-2026-0001');
    expect(decodeURIComponent(mockWin.location.href)).toContain('Netravathi Peak');
    expect(decodeURIComponent(mockWin.location.href)).toContain(
      `${window.location.origin}/document#secret-token-123456`,
    );
  });
});

describe('BusinessTaxSettings', () => {
  it('shows GST off copy, switches to GST on with empty rate, and displays server errors next to save', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/api/admin/billing/meta')) return json(META_GST_OFF);
        if (url.endsWith('/api/admin/billing/settings') && (!init?.method || init.method === 'GET')) {
          return json(BASE_SETTINGS);
        }
        if (url.endsWith('/api/admin/billing/settings') && init?.method === 'PUT') {
          return json(
            { error: { message: 'Checkout does not add tax on top of the price yet. Choose GST inclusive pricing.' } },
            409,
          );
        }
        return json({}, 404);
      }),
    );

    render(<BusinessTaxSettings getToken={async () => 'tok'} />);

    expect(
      await screen.findByText(
        'Your business is not currently GST registered. Invoices and payment receipts are generated without GST.',
      ),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Enable GST on invoices'));
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();

    const rateInput = screen.getByLabelText('Tax rate (%)');
    expect(rateInput).toHaveValue('');

    fireEvent.change(screen.getByLabelText('Legal name'), { target: { value: 'Raw Escape LLP' } });
    fireEvent.change(screen.getByLabelText('GSTIN'), { target: { value: '32ABCDE1234F1Z5' } });
    fireEvent.change(screen.getByLabelText('Registered address'), { target: { value: 'Kochi' } });
    fireEvent.change(screen.getByLabelText('Registration state'), { target: { value: '32' } });
    fireEvent.change(screen.getByLabelText('Effective date'), { target: { value: '2027-01-01' } });
    fireEvent.change(screen.getByLabelText('SAC code'), { target: { value: '998551' } });
    fireEvent.change(rateInput, { target: { value: '5' } });
    fireEvent.click(screen.getByLabelText(/Tax exclusive/i));
    fireEvent.click(screen.getByLabelText('Our accountant has confirmed this tax treatment'));
    fireEvent.change(screen.getByLabelText('Confirmation note (required)'), {
      target: { value: 'Confirmed by CA' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    expect(
      await screen.findByText(
        'Checkout does not add tax on top of the price yet. Choose GST inclusive pricing.',
      ),
    ).toBeInTheDocument();
  });
});

describe('signature and stamp', () => {
  it('uploads privately, previews, and keeps every field when the form is saved', async () => {
    const saved: Record<string, unknown>[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/billing/meta')) return json(META_GST_OFF);
        if (url.endsWith('/billing/images/STAMP')) {
          expect((init?.body as FormData).get('file')).toBeInstanceOf(File);
          return json({ id: 'img-2', kind: 'STAMP', dataUri: 'data:image/png;base64,BB' }, 201);
        }
        if (url.endsWith('/billing/images/img-1')) {
          return json({ id: 'img-1', kind: 'SIGNATURE', dataUri: 'data:image/png;base64,AA' });
        }
        if (url.endsWith('/billing/settings')) {
          if (init?.method === 'PUT') saved.push(JSON.parse(String(init.body)));
          return json({
            ...BASE_SETTINGS,
            signatureImageId: 'img-1',
            stampImageId: null,
            signatoryName: 'Asha Menon',
            signatoryTitle: null,
          });
        }
        return json({}, 404);
      }),
    );
    render(<BusinessTaxSettings getToken={async () => 'tok'} />);
    expect(await screen.findByAltText('Signature')).toHaveAttribute('src', 'data:image/png;base64,AA');
    fireEvent.change(screen.getByLabelText('Upload stamp'), {
      target: { files: [new File(['x'], 'stamp.png', { type: 'image/png' })] },
    });
    expect(await screen.findByAltText('Stamp')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Their position'), { target: { value: 'Owner' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]).toMatchObject({
      signatureImageId: 'img-1',
      stampImageId: 'img-2',
      signatoryName: 'Asha Menon',
      signatoryTitle: 'Owner',
    });
  });
});

describe('AdminFinancePnlPanel GST collected line', () => {
  it('shows GST collected when non-zero (including negative refund month) and hides it when zero', async () => {
    const baseSummary = {
      month: '2026-12',
      collectedPaise: 100000,
      refundedPaise: 0,
      marginPaise: 0,
      expensePaise: 0,
      overheadPaise: 0,
      overheadByCategoryPaise: {},
      netProfitPaise: 100000,
      hasActivity: true,
    };
    const makeResponse = (taxCollectedPaise: number) => ({
      month: '2026-12',
      summary: { ...baseSummary, taxCollectedPaise },
      previous: { ...baseSummary, month: '2026-11', hasActivity: false, taxCollectedPaise: 0 },
      batches: [
        {
          batchId: 'b-1',
          tripId: 't-1',
          tripTitle: 'Netravathi',
          batchCode: 'NET-1',
          startDate: '2026-12-20',
          endDate: '2026-12-21',
          status: 'OPEN',
          bookedSeats: 2,
          totalSeats: 10,
          collectedPaise: 100000,
          refundedPaise: 0,
          marginPaise: 0,
          expensePaise: 0,
          expenseByCategoryPaise: {},
          netProfitPaise: 100000,
          taxCollectedPaise,
        },
      ],
      overheads: [],
    });

    vi.stubGlobal('fetch', vi.fn(async () => json(makeResponse(-5000))));
    const { rerender } = render(<AdminFinancePnlPanel getToken={async () => 'tok'} mode="full" />);
    expect((await screen.findAllByText(/GST collected/)).length).toBeGreaterThan(0);

    vi.stubGlobal('fetch', vi.fn(async () => json(makeResponse(0))));
    rerender(<AdminFinancePnlPanel getToken={async () => 'tok'} mode="full" refreshKey={1} />);
    await waitFor(() => expect(screen.queryByText(/GST collected/)).not.toBeInTheDocument());
  });
});

describe('share links', () => {
  const detail = (item: BillingDocumentItem): BillingDocumentDetailResponse => ({
    item,
    snapshot: null,
    payments: [],
    refunds: [],
    auditHistory: [],
  });

  function setup(item: BillingDocumentItem) {
    let shares = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).endsWith('/share')) {
          shares += 1;
          return json({ path: `/document#token-${shares}`, expiresAt: '2027-01-18T06:00:00Z' });
        }
        return json(detail(item));
      }),
    );
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(
      <DocumentDrawer
        docId={item.id}
        getToken={async () => 'token'}
        meta={META_GST_OFF}
        canManageBilling
        onClose={() => {}}
        onChanged={() => {}}
      />,
    );
    return { writeText, shareCount: () => shares };
  }

  it('reuses the link made in this drawer instead of switching it off', async () => {
    const { writeText, shareCount } = setup(ISSUED_INVOICE);
    const copy = await screen.findByRole('button', { name: 'Copy link' });
    fireEvent.click(copy);
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Copy link' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(2));
    expect(shareCount()).toBe(1);
  });

  it('asks before replacing a link that was already shared', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const { shareCount } = setup({ ...ISSUED_INVOICE, isShared: true });
    fireEvent.click(await screen.findByRole('button', { name: 'Copy link' }));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(shareCount()).toBe(0);
  });
});
