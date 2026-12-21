import { useCallback, useEffect, useMemo, useState } from 'react';
import { fetchAdminSettings, updateAdminSettings } from '../../../services/adminCmsApi';
import type { AdminSettingsPayload, AdminSettingsRecord } from '../../../types/admin';
import { toDraftPayload } from '../../../utils/adminSettingsDraft';
import { brochureBrandingPayload } from '../../../utils/brochureBranding';

interface UseBrochureSettingsDraftOptions {
  settings: AdminSettingsRecord | null;
  getToken: () => Promise<string | null>;
  onSaved: (updated: AdminSettingsRecord) => void;
}

/**
 * Shared draft state for Brochure Studio settings tabs. Saves merge only brochure
 * fields onto a freshly fetched settings record so edits made in Site CMS are kept.
 */
export function useBrochureSettingsDraft({
  settings,
  getToken,
  onSaved,
}: UseBrochureSettingsDraftOptions) {
  const [draft, setDraft] = useState<AdminSettingsPayload>(() => toDraftPayload(settings));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const savedSnapshot = useMemo(() => JSON.stringify(toDraftPayload(settings)), [settings]);
  const dirty = JSON.stringify(draft) !== savedSnapshot;

  useEffect(() => {
    setDraft(toDraftPayload(settings));
  }, [settings]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const update = useCallback((patch: Partial<AdminSettingsPayload>) => {
    setStatus(null);
    setDraft((prev) => ({ ...prev, ...patch }));
  }, []);

  const reset = useCallback(() => {
    setDraft(toDraftPayload(settings));
    setError(null);
    setStatus(null);
  }, [settings]);

  const save = useCallback(async () => {
    setError(null);
    setStatus(null);
    const branding = brochureBrandingPayload(draft);
    if (!branding.ok) {
      setError(branding.error);
      return;
    }

    setSaving(true);
    try {
      const token = await getToken();
      if (!token) {
        throw new Error('Administrator session expired. Please sign in again.');
      }
      const fresh = await fetchAdminSettings(token);
      const payload: AdminSettingsPayload = {
        ...toDraftPayload(fresh),
        ...branding.value,
      };
      const saved = await updateAdminSettings(token, payload);
      setDraft(toDraftPayload(saved));
      setStatus('Brochure settings saved.');
      onSaved(saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save brochure settings.');
    } finally {
      setSaving(false);
    }
  }, [draft, getToken, onSaved]);

  return { draft, update, dirty, saving, error, status, reset, save };
}
