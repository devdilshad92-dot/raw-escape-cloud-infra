import { Plus, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useId, useState, type FormEvent } from 'react';
import { fetchLoyaltySettings, updateLoyaltySettings } from '../../../services/loyaltyMessagingApi';
import type { LoyaltyConfig, LoyaltyTierConfig } from '../../../types/loyaltyMessaging';

interface LoyaltySettingsPanelProps {
  getToken: () => Promise<string | null>;
}

const INPUT =
  'min-h-[44px] w-full rounded-xl border border-admin-gray-200 bg-white px-3 text-base text-admin-gray-900 focus:border-admin-green-700 focus:outline-none focus:ring-2 focus:ring-admin-green-600/30';
const LABEL = 'flex flex-col gap-1 font-label text-label-sm font-semibold text-admin-gray-800';

const SAMPLE_TRIP_INR = 5000;

/**
 * Super-admin loyalty programme settings with a live worked example.
 * Everything starts off by default until explicitly enabled here.
 */
export function LoyaltySettingsPanel({ getToken }: LoyaltySettingsPanelProps) {
  const headingId = useId();
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);

  const [enabled, setEnabled] = useState(false);
  const [pointsPer1000, setPointsPer1000] = useState('0');
  const [inrPerPoint, setInrPerPoint] = useState('0');
  const [minRedeem, setMinRedeem] = useState('0');
  const [maxRedeemPct, setMaxRedeemPct] = useState('0');
  const [expiryMonths, setExpiryMonths] = useState('');
  const [tiers, setTiers] = useState<Array<{ name: string; minCompletedTrips: string }>>([]);

  const hydrate = (cfg: LoyaltyConfig) => {
    setEnabled(cfg.enabled);
    setPointsPer1000(String(cfg.pointsPer1000Inr));
    setInrPerPoint(String(cfg.inrPerPoint));
    setMinRedeem(String(cfg.minRedeemPoints));
    setMaxRedeemPct(String(cfg.maxRedeemPercent));
    setExpiryMonths(cfg.expiryMonths === null ? '' : String(cfg.expiryMonths));
    setTiers(
      cfg.tiers.map((t) => ({ name: t.name, minCompletedTrips: String(t.minCompletedTrips) })),
    );
  };

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setIsLoading(true);
      setLoadError(null);
      try {
        const token = await getToken();
        if (!token) throw new Error('Administrator session expired. Please sign in again.');
        const cfg = await fetchLoyaltySettings(token, signal);
        if (signal?.aborted) return;
        hydrate(cfg);
      } catch (err) {
        if (signal?.aborted) return;
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setLoadError(err instanceof Error ? err.message : 'Unable to load loyalty settings.');
      } finally {
        if (!signal?.aborted) setIsLoading(false);
      }
    },
    [getToken],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const parsedPoints = Math.max(0, Math.floor(Number(pointsPer1000) || 0));
  const parsedInrPerPt = Math.max(0, Number(inrPerPoint) || 0);
  const parsedMinRedeem = Math.max(0, Math.floor(Number(minRedeem) || 0));
  const parsedMaxPct = Math.min(100, Math.max(0, Math.floor(Number(maxRedeemPct) || 0)));

  const exampleEarned = Math.floor((SAMPLE_TRIP_INR * parsedPoints) / 1000);
  const exampleValueInr = Math.floor(exampleEarned * parsedInrPerPt);
  const exampleCapInr = Math.floor((SAMPLE_TRIP_INR * parsedMaxPct) / 100);

  const handleAddTier = () => {
    setTiers((prev) => [...prev, { name: '', minCompletedTrips: String(prev.length + 1) }]);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (isSaving) return;
    setSaveError(null);
    setSaveMessage(null);

    const parsedExpiry = expiryMonths.trim() === '' ? null : Math.floor(Number(expiryMonths));
    if (parsedExpiry !== null && (!Number.isFinite(parsedExpiry) || parsedExpiry < 1 || parsedExpiry > 120)) {
      setSaveError('Expiry months must be between 1 and 120, or blank for no expiry.');
      return;
    }

    if (enabled && parsedInrPerPt > 0 && parsedMaxPct < 1) {
      setSaveError('Set the maximum share of the fare points can pay for (1 to 100%).');
      return;
    }

    const cleanTiers: LoyaltyTierConfig[] = [];
    for (const tier of tiers) {
      const name = tier.name.trim();
      if (!name) {
        setSaveError('Give every tier a name, or remove the empty one.');
        return;
      }
      const minTrips = Math.max(0, Math.floor(Number(tier.minCompletedTrips) || 0));
      cleanTiers.push({ name, minCompletedTrips: minTrips });
    }

    setIsSaving(true);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      const saved = await updateLoyaltySettings(token, {
        enabled,
        pointsPer1000Inr: parsedPoints,
        inrPerPoint: parsedInrPerPt,
        minRedeemPoints: parsedMinRedeem,
        maxRedeemPercent: parsedMaxPct,
        expiryMonths: parsedExpiry,
        tiers: cleanTiers,
      });
      hydrate(saved);
      setSaveMessage('Loyalty settings saved.');
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Unable to save loyalty settings.');
    } finally {
      setIsSaving(false);
    }
  };

  if (isLoading) {
    return (
      <div
        aria-busy="true"
        aria-label="Loading loyalty settings"
        className="studio-card h-48 animate-pulse bg-admin-gray-50"
      />
    );
  }

  if (loadError) {
    return (
      <div role="alert" className="studio-card flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-error">{loadError}</p>
        <button
          type="button"
          onClick={() => void load()}
          className="min-h-[44px] rounded-xl bg-admin-green-700 px-4 text-sm font-semibold text-white"
        >
          Retry
        </button>
      </div>
    );
  }

  return (
    <section aria-labelledby={headingId} className="studio-card flex flex-col gap-5 p-4 sm:p-6">
      <div className="flex flex-col gap-1">
        <h2 id={headingId} className="font-admin-display text-lg font-semibold text-admin-gray-900">
          Loyalty Programme Settings
        </h2>
        <p className="text-sm text-admin-gray-600">
          Customers earn points when a booking is marked completed. Staff redeem them at the desk.
        </p>
      </div>

      <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-5">
        <label className="studio-raw flex min-h-[44px] items-center gap-3 rounded-xl border border-admin-gray-200 bg-admin-gray-50 px-3 text-base font-medium text-admin-gray-900">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => setEnabled(e.target.checked)}
            className="h-5 w-5 accent-admin-green-700"
          />
          Enable loyalty programme
        </label>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <label className={LABEL}>
            Points earned per ₹1,000
            <input
              type="number"
              inputMode="numeric"
              min="0"
              max="10000"
              value={pointsPer1000}
              onChange={(e) => setPointsPer1000(e.target.value)}
              className={INPUT}
            />
          </label>
          <label className={LABEL}>
            Rupee value per point (₹)
            <input
              type="number"
              inputMode="decimal"
              min="0"
              max="10000"
              step="0.01"
              value={inrPerPoint}
              onChange={(e) => setInrPerPoint(e.target.value)}
              className={INPUT}
            />
          </label>
          <label className={LABEL}>
            Minimum points to redeem
            <input
              type="number"
              inputMode="numeric"
              min="0"
              max="1000000"
              value={minRedeem}
              onChange={(e) => setMinRedeem(e.target.value)}
              className={INPUT}
            />
          </label>
          <label className={LABEL}>
            Max redeem % of trip fare
            <input
              type="number"
              inputMode="numeric"
              min="0"
              max="100"
              value={maxRedeemPct}
              onChange={(e) => setMaxRedeemPct(e.target.value)}
              className={INPUT}
            />
          </label>
          <label className={LABEL}>
            Expiry months (optional)
            <input
              type="number"
              inputMode="numeric"
              min="1"
              max="120"
              placeholder="Never expires"
              value={expiryMonths}
              onChange={(e) => setExpiryMonths(e.target.value)}
              className={INPUT}
            />
            <span className="text-xs font-normal text-admin-gray-600">
              Unused points expire this long after they were earned. The oldest are used first.
            </span>
          </label>
        </div>

        {/* Live worked example */}
        <div
          aria-live="polite"
          className="rounded-xl border border-admin-gold-300/60 bg-admin-gold-50/60 p-4 text-sm text-admin-gray-800"
        >
          <p className="font-semibold text-admin-gold-900">
            Worked example (for a ₹{SAMPLE_TRIP_INR.toLocaleString('en-IN')} completed booking)
          </p>
          <ul className="mt-2 list-disc space-y-1 pl-5 tabular-nums">
            <li>
              Traveller earns <strong>{exampleEarned.toLocaleString('en-IN')} pts</strong> (
              ₹{exampleValueInr.toLocaleString('en-IN')} value).
            </li>
            <li>
              Maximum discount allowed per desk booking:{' '}
              <strong>₹{exampleCapInr.toLocaleString('en-IN')}</strong> ({parsedMaxPct}% cap).
            </li>
            <li>
              Each redemption must use at least{' '}
              <strong>{parsedMinRedeem.toLocaleString('en-IN')} pts</strong>.
            </li>
          </ul>
        </div>

        {/* Tiers */}
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-label text-label-sm font-semibold text-admin-gray-800">
              Membership tiers
            </h3>
            <button
              type="button"
              onClick={handleAddTier}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-admin-gray-200 bg-white px-3 text-sm font-semibold text-admin-gray-800 hover:bg-admin-gray-50"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add tier
            </button>
          </div>
          {tiers.length === 0 ? (
            <p className="text-sm text-admin-gray-500">No tiers configured yet.</p>
          ) : (
            <div className="flex flex-col gap-2">
              {tiers.map((tier, idx) => (
                <div key={idx} className="grid grid-cols-[1fr_96px_44px] gap-2 sm:grid-cols-[1fr_140px_44px]">
                  <input
                    type="text"
                    maxLength={60}
                    aria-label={`Tier ${idx + 1} name`}
                    placeholder="Tier name (e.g. Explorer)"
                    value={tier.name}
                    onChange={(e) =>
                      setTiers((prev) =>
                        prev.map((row, i) => (i === idx ? { ...row, name: e.target.value } : row)),
                      )
                    }
                    className={INPUT}
                  />
                  <input
                    type="number"
                    inputMode="numeric"
                    min="0"
                    max="1000"
                    aria-label={`Tier ${idx + 1} minimum completed trips`}
                    placeholder="Min trips"
                    value={tier.minCompletedTrips}
                    onChange={(e) =>
                      setTiers((prev) =>
                        prev.map((row, i) =>
                          i === idx ? { ...row, minCompletedTrips: e.target.value } : row,
                        ),
                      )
                    }
                    className={INPUT}
                  />
                  <button
                    type="button"
                    aria-label={`Remove tier ${idx + 1}`}
                    onClick={() => setTiers((prev) => prev.filter((_, i) => i !== idx))}
                    className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-admin-gray-200 text-admin-gray-600 hover:bg-error-container/30 hover:text-error"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="sticky bottom-0 z-10 flex flex-col gap-2 border-t border-admin-gray-200 bg-white pt-3 pb-[env(safe-area-inset-bottom)] sm:flex-row sm:items-center sm:justify-between">
          <div className="text-sm">
            {saveError && (
              <p role="alert" className="font-medium text-error">
                {saveError}
              </p>
            )}
            {saveMessage && !saveError && (
              <p role="status" className="font-medium text-admin-green-700">
                {saveMessage}
              </p>
            )}
          </div>
          <button
            type="submit"
            disabled={isSaving}
            className="min-h-[44px] rounded-xl bg-admin-green-700 px-5 text-sm font-semibold text-white hover:bg-admin-green-800 disabled:opacity-60"
          >
            {isSaving ? 'Saving…' : 'Save loyalty settings'}
          </button>
        </div>
      </form>
    </section>
  );
}
