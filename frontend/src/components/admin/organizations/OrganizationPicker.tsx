import { useEffect, useId, useRef, useState } from 'react';
import { ApiError } from '../../../services/apiError';
import {
  createOrganization,
  listOrganizations,
  suggestOrganizations,
  type OrganizationKind,
  type OrganizationSummary,
} from '../../../services/organizationsApi';
import { KIND_LABEL, ORG_INPUT } from '../../../utils/organizationUi';

const BTN =
  'min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-3 text-sm font-semibold text-admin-gray-900 disabled:opacity-50';
const BTN_PRIMARY =
  'min-h-[44px] rounded-xl bg-admin-green-700 px-4 text-sm font-semibold text-white disabled:opacity-50';

interface OrganizationPickerProps {
  getToken: () => Promise<string | null>;
  /** The chosen organization, or null for none. */
  value: OrganizationSummary | null;
  onChange: (org: OrganizationSummary | null) => void;
  /** Starting text for search and for a new organization (for example the lead's own wording). */
  initialName?: string | null;
  initialKind?: OrganizationKind | null;
  /** Staff who may add organizations; others can only pick existing ones. */
  canCreate?: boolean;
  disabled?: boolean;
  label?: string;
}

/**
 * Search the organization directory, or add a new one. Adding warns about likely duplicates
 * first, so the same college is not entered twice under slightly different spellings.
 */
export function OrganizationPicker({
  getToken,
  value,
  onChange,
  initialName,
  initialKind,
  canCreate = true,
  disabled = false,
  label = 'Organization',
}: OrganizationPickerProps) {
  const id = useId();
  const [query, setQuery] = useState(initialName ?? '');
  const [results, setResults] = useState<OrganizationSummary[]>([]);
  const [searching, setSearching] = useState(false);
  const [creating, setCreating] = useState(false);
  const [kind, setKind] = useState<OrganizationKind>(initialKind ?? 'COLLEGE');
  const [city, setCity] = useState('');
  const [duplicates, setDuplicates] = useState<OrganizationSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);

  useEffect(() => {
    if (value || query.trim().length < 2) {
      setResults([]);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void (async () => {
        setSearching(true);
        try {
          const token = await getToken();
          if (!token) return;
          const rows = await listOrganizations(token, { q: query }, controller.signal);
          if (!controller.signal.aborted) setResults(Array.isArray(rows) ? rows.slice(0, 8) : []);
        } catch (err) {
          if (!controller.signal.aborted) {
            setError(err instanceof Error ? err.message : 'Could not search organizations.');
          }
        } finally {
          if (!controller.signal.aborted) setSearching(false);
        }
      })();
    }, 250);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [query, value, getToken]);

  const create = async (confirmNew: boolean) => {
    if (inFlight.current) return;
    const name = query.trim();
    if (name.length < 2) {
      setError('Enter the organization’s name.');
      return;
    }
    inFlight.current = true;
    setSaving(true);
    setError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Your session has ended. Sign in again.');
      if (!confirmNew) {
        const similar = await suggestOrganizations(token, name, kind, city);
        if (Array.isArray(similar) && similar.length > 0) {
          setDuplicates(similar);
          return;
        }
      }
      const org = await createOrganization(token, {
        name,
        kind,
        city: city.trim() || null,
        confirmNew,
      });
      setDuplicates(null);
      setCreating(false);
      onChange(org);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'organization_duplicate') {
        const token = await getToken();
        if (token) setDuplicates(await suggestOrganizations(token, name, kind, city));
      } else {
        setError(err instanceof Error ? err.message : 'Could not create the organization.');
      }
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  };

  if (value) {
    return (
      <div className="space-y-1">
        <span className="text-xs font-medium text-admin-gray-700">{label}</span>
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-admin-gray-200 bg-white p-3">
          <span className="text-sm font-medium text-admin-gray-900">
            {value.name}
            <span className="ml-2 text-xs text-admin-gray-600">
              {KIND_LABEL[value.kind]}
              {value.city ? ` · ${value.city}` : ''}
            </span>
          </span>
          {!disabled && (
            <button type="button" className={BTN} onClick={() => onChange(null)}>
              Change
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <label className="block space-y-1" htmlFor={`${id}-q`}>
        <span className="text-xs font-medium text-admin-gray-700">{label}</span>
        <input
          id={`${id}-q`}
          type="search"
          value={query}
          disabled={disabled}
          onChange={(e) => {
            setQuery(e.target.value);
            setDuplicates(null);
            setError(null);
          }}
          placeholder="Search colleges and companies"
          className={ORG_INPUT}
          autoComplete="off"
        />
      </label>
      {searching && <p className="text-xs text-admin-gray-600">Searching…</p>}
      {results.length > 0 && (
        <ul aria-label="Matching organizations" className="space-y-1">
          {results.map((org) => (
            <li key={org.id}>
              <button
                type="button"
                className="min-h-[44px] w-full rounded-xl border border-admin-gray-200 bg-white px-3 text-left text-sm text-admin-gray-900 hover:bg-admin-gray-50"
                onClick={() => onChange(org)}
              >
                <span className="font-medium">{org.name}</span>
                <span className="ml-2 text-xs text-admin-gray-600">
                  {KIND_LABEL[org.kind]}
                  {org.city ? ` · ${org.city}` : ''} · {org.bookingCount} booking
                  {org.bookingCount === 1 ? '' : 's'}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {canCreate && !disabled && !creating && (
        <button type="button" className={BTN} onClick={() => setCreating(true)}>
          Add a new organization
        </button>
      )}
      {creating && (
        <div className="space-y-2 rounded-xl border border-admin-gray-200 p-3">
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="text-xs font-medium text-admin-gray-700">Type</span>
              <select
                value={kind}
                onChange={(e) => {
                  setKind(e.target.value as OrganizationKind);
                  setDuplicates(null);
                }}
                className={ORG_INPUT}
              >
                <option value="COLLEGE">College</option>
                <option value="COMPANY">Company</option>
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-admin-gray-700">City (optional)</span>
              <input
                value={city}
                maxLength={80}
                onChange={(e) => {
                  setCity(e.target.value);
                  setDuplicates(null);
                }}
                className={ORG_INPUT}
              />
            </label>
          </div>
          {duplicates && duplicates.length > 0 && (
            <div role="alert" className="space-y-2 rounded-xl bg-amber-50 p-3">
              <p className="text-sm text-amber-900">
                This looks like an organization you already have. Use it, or confirm it is a
                different one.
              </p>
              <ul className="space-y-1">
                {duplicates.map((org) => (
                  <li key={org.id}>
                    <button type="button" className={BTN} onClick={() => onChange(org)}>
                      Use {org.name}
                      {org.city ? ` (${org.city})` : ''}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={BTN_PRIMARY}
              disabled={saving}
              onClick={() => void create(Boolean(duplicates && duplicates.length > 0))}
            >
              {duplicates && duplicates.length > 0 ? 'Create anyway' : `Create “${query.trim()}”`}
            </button>
            <button
              type="button"
              className={BTN}
              onClick={() => {
                setCreating(false);
                setDuplicates(null);
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-rose-800">
          {error}
        </p>
      )}
    </div>
  );
}
