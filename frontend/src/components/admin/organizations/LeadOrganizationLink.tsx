import { useRef, useState } from 'react';
import { linkLeadOrganization, type OrganizationSummary } from '../../../services/organizationsApi';
import type { AdminLead } from '../../../types/admin';
import { OrganizationPicker } from './OrganizationPicker';

interface LeadOrganizationLinkProps {
  lead: AdminLead;
  getToken: () => Promise<string | null>;
  onLinked: (organizationId: string | null) => void;
}

/**
 * Link an enquiry to a directory organization. Quotations made from the lead, and desk
 * bookings from those, then carry the organization along.
 */
export function LeadOrganizationLink({ lead, getToken, onLinked }: LeadOrganizationLinkProps) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);

  const link = async (org: OrganizationSummary | null) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Your session has ended. Sign in again.');
      await linkLeadOrganization(token, lead.id, org?.id ?? null);
      onLinked(org?.id ?? null);
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not link the lead.');
    } finally {
      inFlight.current = false;
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {lead.organizationId ? (
          <span className="rounded-full bg-admin-green-50 px-2 py-0.5 text-[11px] font-semibold text-admin-green-800">
            In organization directory
          </span>
        ) : null}
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className="min-h-[44px] rounded-lg border border-admin-gray-300 bg-white px-3 text-xs font-semibold text-admin-gray-900 md:min-h-[36px]"
        >
          {lead.organizationId ? 'Change organization' : 'Link organization'}
        </button>
        {lead.organizationId && (
          <button
            type="button"
            onClick={() => void link(null)}
            className="min-h-[44px] rounded-lg px-2 text-xs font-semibold text-admin-gray-700 underline md:min-h-[36px]"
          >
            Unlink
          </button>
        )}
      </div>
      {open && (
        <div className="rounded-xl border border-admin-gray-200 bg-white p-3">
          <OrganizationPicker
            getToken={getToken}
            value={null}
            initialName={lead.organization ?? ''}
            initialKind={lead.organizationType ?? null}
            label={`Organization for ${lead.fullName}`}
            onChange={(org) => {
              if (org) void link(org);
            }}
          />
        </div>
      )}
      {error && (
        <p role="alert" className="text-xs text-rose-800">
          {error}
        </p>
      )}
    </div>
  );
}
