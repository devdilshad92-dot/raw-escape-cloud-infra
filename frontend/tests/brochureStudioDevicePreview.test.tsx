import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BrochureStudioModal } from '../src/components/admin/BrochureStudioModal';
import type { AdminTrip } from '../src/types/admin';

const api = vi.hoisted(() => ({
  fetchAdminBrochurePreview: vi.fn(),
  checkAdminBrochure: vi.fn(),
  downloadAdminBrochure: vi.fn(),
}));

vi.mock('../src/services/brochureApi', () => api);
// These bars load their own saved lists; they are not under test here.
vi.mock('../src/components/admin/brochure/BrochureDraftsBar', () => ({
  BrochureDraftsBar: () => null,
}));
vi.mock('../src/components/admin/BrochurePresetsBar', () => ({
  BrochurePresetsBar: () => null,
}));
vi.mock('../src/components/admin/brochure/PrintPreview', () => ({
  PrintPreview: () => null,
}));

const trip = {
  id: 'trip-1',
  title: 'Netravathi Peak',
  isPublished: true,
  basePriceInr: 2499,
  coverImageUrl: '',
  brochureTagline: '',
  routeLabel: '',
  locationSummary: 'Kudremukh',
  brochureTheme: null,
  brochureSections: null,
  brochureCoverLayout: null,
} as unknown as AdminTrip;

function renderStudio() {
  return render(
    <BrochureStudioModal trip={trip} getToken={async () => 'token'} onClose={() => {}} />,
  );
}

describe('Brochure Studio device preview', () => {
  beforeEach(() => {
    api.fetchAdminBrochurePreview.mockReset().mockResolvedValue('<html><body>Brochure</body></html>');
    api.checkAdminBrochure.mockReset().mockResolvedValue({ canExport: true, issues: [], images: [] });
    api.downloadAdminBrochure.mockReset();
  });

  it('starts on desktop and switches to a framed phone screen', async () => {
    renderStudio();

    const group = screen.getByRole('group', { name: 'Preview device' });
    const desktop = within(group).getByRole('button', { name: 'Desktop' });
    const phone = within(group).getByRole('button', { name: 'Phone' });
    expect(desktop).toHaveAttribute('aria-pressed', 'true');
    expect(phone).toHaveAttribute('aria-pressed', 'false');

    expect(await screen.findByTitle('Brochure preview', {}, { timeout: 2000 })).toBeInTheDocument();
    expect(screen.queryByTestId('phone-preview-frame')).not.toBeInTheDocument();

    fireEvent.click(phone);

    expect(phone).toHaveAttribute('aria-pressed', 'true');
    expect(desktop).toHaveAttribute('aria-pressed', 'false');
    const frame = screen.getByTestId('phone-preview-frame');
    expect(within(frame).getByTitle('Brochure preview on a phone screen')).toBeInTheDocument();
    expect(screen.getByText(/Phone screen, 390 pixels wide/)).toBeInTheDocument();
    // Switching device only rescales the page; it does not render it again.
    expect(api.fetchAdminBrochurePreview).toHaveBeenCalledTimes(1);

    fireEvent.click(desktop);
    expect(screen.queryByTestId('phone-preview-frame')).not.toBeInTheDocument();
  });

  it('keeps the chosen device after visiting print preview', async () => {
    renderStudio();
    await waitFor(() => expect(api.fetchAdminBrochurePreview).toHaveBeenCalled(), {
      timeout: 2000,
    });

    fireEvent.click(screen.getByRole('button', { name: 'Phone' }));
    fireEvent.click(screen.getByRole('button', { name: 'Print preview' }));
    expect(screen.queryByRole('group', { name: 'Preview device' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Live preview' }));
    expect(screen.getByRole('button', { name: 'Phone' })).toHaveAttribute('aria-pressed', 'true');
  });
});
