import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AdminOverviewSection } from '../src/components/admin/AdminOverviewSection';

// Only the platform admin (canViewDevops) may open DevOps telemetry from the overview.
function renderOverview(canViewDevops: boolean) {
  return render(
    <AdminOverviewSection
      trips={[]}
      batches={[]}
      bookings={[]}
      telemetry={null}
      canViewDevops={canViewDevops}
      onOpenTelemetry={vi.fn()}
    />,
  );
}

describe('AdminOverviewSection DevOps gating', () => {
  it('hides the DevOps telemetry button without the flag', () => {
    renderOverview(false);
    expect(screen.queryByRole('button', { name: 'Open DevOps Telemetry' })).not.toBeInTheDocument();
  });

  it('shows the DevOps telemetry button for the platform admin', () => {
    renderOverview(true);
    expect(screen.getByRole('button', { name: 'Open DevOps Telemetry' })).toBeInTheDocument();
  });
});
