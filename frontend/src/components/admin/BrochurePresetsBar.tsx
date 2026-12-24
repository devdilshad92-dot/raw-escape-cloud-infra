import { BookmarkPlus, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  createBrochurePreset,
  deleteBrochurePreset,
  fetchBrochurePresets,
} from '../../services/cmsDepthApi';
import type { AdminBrochureRequest, BrochureSectionToggle } from '../../types/brochure';
import type { BrochurePreset } from '../../types/cmsDepth';
import { completeSectionOrder, type BrochureFormState } from '../../utils/brochureForm';

interface BrochurePresetsBarProps {
  form: BrochureFormState;
  getToken: () => Promise<string | null>;
  onApply: (next: BrochureFormState) => void;
}

/**
 * A preset is reused on any trip, so it keeps only layout, colours and section toggles:
 * never customer quote details, nor this trip's cover photo, tagline or route.
 */
function styleOnlyConfig(form: BrochureFormState): AdminBrochureRequest {
  return {
    template: form.template,
    coverLayout: form.coverLayout,
    audience: form.audience,
    showWatermark: form.showWatermark,
    watermarkOpacity: form.watermarkOpacity ?? undefined,
    accentColorHex: form.accentColorHex.trim() || undefined,
    itineraryDensity: form.itineraryDensity === 'auto' ? undefined : form.itineraryDensity,
    showHighlights: form.toggles.showHighlights,
    showHotels: form.toggles.showHotels,
    showPricing: form.toggles.showPricing,
    showTerms: form.toggles.showTerms,
    showItinerary: form.toggles.showItinerary,
    showInclusions: form.toggles.showInclusions,
    showPickupPoints: form.toggles.showPickupPoints,
    showPackingList: form.toggles.showPackingList,
    showBatches: form.toggles.showBatches,
    showReviews: form.toggles.showReviews,
    showTrustBadges: form.toggles.showTrustBadges,
    showBookingQr: form.toggles.showBookingQr,
    sectionOrder: form.sectionOrder,
  };
}

/** Apply a saved preset; everything typed for this trip or customer stays. */
function applyPreset(current: BrochureFormState, config: AdminBrochureRequest): BrochureFormState {
  const nextToggles = { ...current.toggles };
  const toggleKeys: BrochureSectionToggle[] = [
    'showHighlights',
    'showHotels',
    'showPricing',
    'showTerms',
    'showItinerary',
    'showInclusions',
    'showPickupPoints',
    'showPackingList',
    'showBatches',
    'showReviews',
    'showTrustBadges',
    'showBookingQr',
  ];
  for (const k of toggleKeys) {
    if (typeof config[k] === 'boolean') nextToggles[k] = config[k] as boolean;
  }

  return {
    ...current,
    template: config.template ?? current.template,
    coverLayout: config.coverLayout ?? current.coverLayout,
    audience: config.audience ?? current.audience,
    showWatermark: config.showWatermark ?? current.showWatermark,
    // Left out of a preset means "use the default", not "keep whatever was set before".
    watermarkOpacity: config.watermarkOpacity ?? null,
    accentColorHex: config.accentColorHex ?? '',
    itineraryDensity: config.itineraryDensity ?? 'auto',
    toggles: nextToggles,
    sectionOrder: completeSectionOrder(config.sectionOrder),
  };
}

export function BrochurePresetsBar({ form, getToken, onApply }: BrochurePresetsBarProps) {
  const [presets, setPresets] = useState<BrochurePreset[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [newName, setNewName] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [isBusy, setIsBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadPresets = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const token = await getToken();
      if (!token) return;
      const list = await fetchBrochurePresets(token);
      setPresets(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load presets.');
    } finally {
      setIsLoading(false);
    }
  }, [getToken]);

  useEffect(() => {
    void loadPresets();
  }, [loadPresets]);

  const handleSave = async () => {
    const trimmed = newName.trim();
    if (trimmed.length < 2) {
      setError('Enter a preset name (at least 2 characters).');
      return;
    }
    setIsBusy(true);
    setError(null);
    setMessage(null);
    try {
      const token = await getToken();
      if (!token) return;
      const created = await createBrochurePreset(token, {
        name: trimmed,
        config: styleOnlyConfig(form),
      });
      setPresets((prev) => [created, ...prev]);
      setSelectedId(created.id);
      setNewName('');
      setMessage(`Saved preset "${created.name}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save preset.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleApply = () => {
    const target = presets.find((p) => p.id === selectedId);
    if (!target) return;
    onApply(applyPreset(form, target.config));
    setMessage(`Applied "${target.name}". Quote details were kept.`);
    setError(null);
  };

  const handleDelete = async () => {
    const target = presets.find((p) => p.id === selectedId);
    if (!target) return;
    if (!window.confirm(`Delete preset "${target.name}"?`)) return;
    setIsBusy(true);
    setError(null);
    setMessage(null);
    try {
      const token = await getToken();
      if (!token) return;
      await deleteBrochurePreset(token, target.id);
      setPresets((prev) => prev.filter((p) => p.id !== target.id));
      setSelectedId('');
      setMessage(`Deleted preset "${target.name}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete preset.');
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <fieldset className="flex flex-col gap-2.5 rounded-xl border border-admin-gray-200 bg-admin-gray-50/70 p-3">
      <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-admin-gray-700">
        Saved style presets
      </legend>
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="Select brochure preset"
          value={selectedId}
          disabled={isLoading || presets.length === 0}
          onChange={(e) => setSelectedId(e.target.value)}
          className="min-h-[44px] flex-1 min-w-[140px] rounded-lg border border-admin-gray-200 bg-white px-3 text-base text-admin-gray-900"
        >
          <option value="">
            {isLoading ? 'Loading presets...' : presets.length === 0 ? 'No presets saved' : 'Choose a preset...'}
          </option>
          {presets.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={!selectedId || isBusy}
          onClick={handleApply}
          className="min-h-[44px] rounded-lg border border-admin-gray-300 bg-white px-3 text-sm font-medium text-admin-gray-900 hover:bg-admin-gray-100 disabled:opacity-50"
        >
          Apply
        </button>
        <button
          type="button"
          disabled={!selectedId || isBusy}
          onClick={() => void handleDelete()}
          aria-label="Delete selected preset"
          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-red-200 bg-red-50 text-red-700 hover:bg-red-100 disabled:opacity-50"
        >
          <Trash2 className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <input
          type="text"
          maxLength={80}
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder="New preset name (style only)"
          aria-label="New preset name"
          className="min-h-[44px] flex-1 min-w-[150px] rounded-lg border border-admin-gray-200 bg-white px-3 text-base text-admin-gray-900"
        />
        <button
          type="button"
          disabled={isBusy}
          onClick={() => void handleSave()}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-admin-green-800 px-3.5 text-sm font-medium text-white hover:bg-admin-green-900 disabled:opacity-50"
        >
          <BookmarkPlus className="h-4 w-4" aria-hidden="true" />
          Save preset
        </button>
      </div>

      <p className="text-[11px] text-admin-gray-500">
        Presets save layout, colours and section choices only. Cover photo, route and quote details stay as typed.
      </p>

      {error && (
        <p role="alert" className="text-xs text-red-700">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="text-xs text-admin-green-800">
          {message}
        </p>
      )}
    </fieldset>
  );
}
