import { fireEvent, render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import { AdminBrochureStudioSection } from '../src/components/admin/AdminBrochureStudioSection';
import type { AdminTrip } from '../src/types/admin';
import { getAllowedTabs } from '../src/utils/adminRoles';

const TRIP = {
  id: 't1',
  slug: 'kedarkantha',
  title: 'Kedarkantha Trek',
  locationSummary: 'Sankri',
  durationLabel: '5D/4N',
} as AdminTrip;

describe('Brochure Studio tab', () => {
  afterEach(() => vi.restoreAllMocks());

  it('is offered to roles that can generate brochures', () => {
    expect(getAllowedTabs('operations_manager')).toContain('brochures');
    expect(getAllowedTabs('content_manager')).toContain('brochures');
    expect(getAllowedTabs('finance_manager')).not.toContain('brochures');
  });

  it('lists destinations and opens the studio for one', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) =>
      new Response(/brochure-(presets|drafts)/.test(String(input)) ? '[]' : '{}', { status: 200 }),
    );
    render(<AdminBrochureStudioSection trips={[TRIP]} getToken={async () => 'tok'} />);
    expect(screen.getByText('Sankri • 5D/4N')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open brochure studio for Kedarkantha Trek' }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });

  it('shows an empty state without destinations', () => {
    render(<AdminBrochureStudioSection trips={[]} getToken={async () => 'tok'} />);
    expect(screen.getByText(/No destinations yet/)).toBeInTheDocument();
  });
});
