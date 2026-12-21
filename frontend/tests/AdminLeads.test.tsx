import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminLeadsSection } from '../src/components/admin/AdminLeadsSection';
import { exportAdminLeads, fetchAdminLeads, saveDeskEnquiry, updateAdminLead } from '../src/services/adminCmsApi';
import type { AdminLead } from '../src/types/admin';
import { getAllowedTabs } from '../src/utils/adminRoles';
import { saveBlob } from '../src/utils/download';

vi.mock('../src/services/adminCmsApi', () => ({
  fetchAdminLeads: vi.fn(),
  saveDeskEnquiry: vi.fn(),
  updateAdminLead: vi.fn(),
  exportAdminLeads: vi.fn(),
}));
vi.mock('../src/utils/download', () => ({ saveBlob: vi.fn() }));

const LEAD: AdminLead = {
  id: 'lead-1',
  fullName: 'Asha Menon',
  phone: '+919845012345',
  interestedTripSlug: 'kedarkantha',
  preferredMonth: 1,
  groupSize: '4-6',
  sourceChannel: 'ENQUIRE_LINK',
  sourcePage: '/enquire?source=instagram',
  leadScore: 'HOT',
  status: 'NEW',
  agentNotes: null,
  googleSheetSyncedAt: null,
  createdAt: '2026-12-10T06:00:00Z',
  updatedAt: '2026-12-10T06:00:00Z',
};

const getToken = () => Promise.resolve('tok');

beforeEach(() => {
  vi.mocked(fetchAdminLeads).mockResolvedValue([LEAD]);
  vi.mocked(updateAdminLead).mockImplementation(async (_t, _id, patch) => ({
    ...LEAD,
    ...patch,
    agentNotes: patch.agentNotes ?? LEAD.agentNotes,
  }));
});
afterEach(() => vi.clearAllMocks());

describe('Admin Leads tab', () => {
  it('is visible to operations and super admins only', () => {
    expect(getAllowedTabs('operations_manager')).toContain('leads');
    expect(getAllowedTabs('super_admin')).toContain('leads');
    expect(getAllowedTabs('content_manager')).not.toContain('leads');
    expect(getAllowedTabs('finance_manager')).not.toContain('leads');
  });

  it('combines source with priority and finds a saved DM even outside those filters', async () => {
    vi.mocked(saveDeskEnquiry).mockResolvedValue(LEAD);
    render(<AdminLeadsSection getToken={getToken} />);
    await screen.findByTestId('lead-row');
    fireEvent.change(screen.getByLabelText('Lead source'), { target: { value: 'INSTAGRAM' } });
    await waitFor(() => expect(fetchAdminLeads).toHaveBeenLastCalledWith('tok', {
      score: 'HOT', sourceChannel: 'INSTAGRAM',
    }));
    fireEvent.click(screen.getByText(/Log a DM/));
    const link = screen.getByLabelText('Enquiry link') as HTMLInputElement;
    expect(link.value).toContain('source=instagram');
    fireEvent.click(screen.getByRole('button', { name: 'WhatsApp' }));
    expect(link.value).toContain('source=whatsapp');
    fireEvent.change(screen.getByLabelText('Traveller name'), { target: { value: LEAD.fullName } });
    fireEvent.change(screen.getByLabelText('Contact number'), { target: { value: LEAD.phone } });
    fireEvent.click(screen.getByRole('button', { name: 'Save enquiry' }));
    await waitFor(() => expect(saveDeskEnquiry).toHaveBeenCalledWith('tok', expect.objectContaining({
      sourceChannel: 'WHATSAPP', fullName: LEAD.fullName, phone: LEAD.phone,
    })));
    await waitFor(() => expect(fetchAdminLeads).toHaveBeenLastCalledWith('tok', { search: LEAD.phone }));
    expect(link.value).not.toContain(LEAD.phone);
  });

  it('opens on hot leads and refetches with each filter and search', async () => {
    render(<AdminLeadsSection getToken={getToken} />);
    const row = await screen.findByTestId('lead-row');
    expect(row).toHaveTextContent('Asha Menon');
    expect(row).toHaveTextContent('January');
    expect(row).toHaveTextContent('/enquire link');
    expect(fetchAdminLeads).toHaveBeenLastCalledWith('tok', { score: 'HOT' });

    fireEvent.click(screen.getByRole('button', { name: 'Contacted' }));
    await waitFor(() =>
      expect(fetchAdminLeads).toHaveBeenLastCalledWith('tok', { status: 'CONTACTED' }),
    );

    fireEvent.change(screen.getByLabelText('Search leads by name or phone'), {
      target: { value: ' 98450 ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() =>
      expect(fetchAdminLeads).toHaveBeenLastCalledWith('tok', { status: 'CONTACTED', search: '98450' }),
    );
  });

  it('updates status and notes inline and links a WhatsApp follow-up', async () => {
    render(<AdminLeadsSection getToken={getToken} />);
    const row = await screen.findByTestId('lead-row');

    expect(within(row).getByRole('link', { name: 'WhatsApp Asha Menon' })).toHaveAttribute(
      'href',
      'https://wa.me/919845012345?text=Hi%20Asha%2C%20',
    );

    await act(async () => {
      fireEvent.change(within(row).getByLabelText('Status for Asha Menon'), {
        target: { value: 'CONTACTED' },
      });
    });
    expect(updateAdminLead).toHaveBeenCalledWith('tok', 'lead-1', { status: 'CONTACTED' });

    fireEvent.change(within(row).getByLabelText('Notes for Asha Menon'), {
      target: { value: ' Wants the Jan batch ' },
    });
    await act(async () => {
      fireEvent.click(within(row).getByRole('button', { name: 'Save notes' }));
    });
    expect(updateAdminLead).toHaveBeenLastCalledWith('tok', 'lead-1', {
      agentNotes: 'Wants the Jan batch',
    });
    expect(within(row).queryByRole('button', { name: 'Save notes' })).not.toBeInTheDocument();
  });

  it('exports the current filter as an Excel file', async () => {
    vi.mocked(exportAdminLeads).mockResolvedValue(new Blob(['xlsx']));
    render(<AdminLeadsSection getToken={getToken} />);
    await screen.findByTestId('lead-row');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Export Leads (.xlsx)' }));
    });
    expect(exportAdminLeads).toHaveBeenCalledWith('tok', { score: 'HOT' });
    expect(saveBlob).toHaveBeenCalledWith(expect.any(Blob), 'raw-escape-leads.xlsx');
  });

  it('shows institutional organization badge, exact headcount, and conflict warning', async () => {
    vi.mocked(fetchAdminLeads).mockResolvedValue([
      {
        ...LEAD,
        organization: "St. Joseph's College",
        organizationType: 'COLLEGE',
        headcount: 220,
        agentNotes:
          'Repeat enquiry (WHATSAPP) asked for 250 people; first enquiry said 220. Confirm the headcount.',
      },
    ]);
    render(<AdminLeadsSection getToken={getToken} />);
    const row = await screen.findByTestId('lead-row');
    expect(row).toHaveTextContent("St. Joseph's College");
    expect(row).toHaveTextContent('College');
    expect(row).toHaveTextContent('220 people');
    expect(row).toHaveTextContent('Headcount conflict');
    expect(within(row).getByText('Headcount conflict')).toHaveAttribute(
      'title',
      'Repeat enquiry (WHATSAPP) asked for 250 people; first enquiry said 220. Confirm the headcount.',
    );
  });

  it('shows the empty state', async () => {
    vi.mocked(fetchAdminLeads).mockResolvedValue([]);
    render(<AdminLeadsSection getToken={getToken} />);
    expect(await screen.findByText('No leads match this filter yet.')).toBeInTheDocument();
  });
});
