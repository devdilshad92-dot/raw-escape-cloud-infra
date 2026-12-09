import type { AdminSettingsPayload } from "../../types/admin";
import type {
  AltitudeScaleConfig,
  WhatsAppTemplatesConfig,
} from "../../types/landing";

interface AdminExpeditionWaveFieldsetProps {
  draft: AdminSettingsPayload;
  onChange: (patch: Partial<AdminSettingsPayload>) => void;
}

const MAX_LANDMARKS = 8;
const MIN_LANDMARKS = 2;

/**
 * Altitude landmark scale, squad referral rewards and WhatsApp quick-message templates.
 * The API always returns these blocks (defaults included), so `null` only means "not loaded".
 */
export function AdminExpeditionWaveFieldset({
  draft,
  onChange,
}: AdminExpeditionWaveFieldsetProps) {
  const altitude = draft.altitudeScale;
  const waTemplates = draft.whatsappTemplates;

  const updateWaTemplate = (
    field: keyof WhatsAppTemplatesConfig,
    value: string,
  ) => {
    if (waTemplates)
      onChange({ whatsappTemplates: { ...waTemplates, [field]: value } });
  };

  const updateAltitude = (patch: Partial<AltitudeScaleConfig>) => {
    if (altitude) onChange({ altitudeScale: { ...altitude, ...patch } });
  };

  return (
    <div className="flex flex-col gap-gutter-lg pt-gutter-md border-t border-outline-variant">
      <fieldset className="flex flex-col gap-gutter-sm pt-gutter-md border-t border-outline-variant">
        <legend className="font-label text-label-lg text-on-surface">
          Elevation Benchmark Scale (Altitude Landmarks)
        </legend>
        {!altitude ? (
          <p className="font-body text-body-md text-on-surface-variant">
            The default landmark scale is in use. Publish these settings once to
            start editing it.
          </p>
        ) : (
          <>
            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={altitude.enabled}
                onChange={(e) => updateAltitude({ enabled: e.target.checked })}
              />
              <span className="font-body text-body-md text-on-surface">
                Render visual altitude benchmark scale when trip max altitude is
                set
              </span>
            </label>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-sm">
              <label className="flex flex-col gap-1">
                <span className="font-label text-label-sm text-on-surface-variant">
                  Scale Heading
                </span>
                <input
                  type="text"
                  maxLength={60}
                  value={altitude.heading}
                  onChange={(e) => updateAltitude({ heading: e.target.value })}
                  className="min-h-[40px] rounded-md border border-outline-variant bg-surface px-2 text-body-md"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="font-label text-label-sm text-on-surface-variant">
                  Scale Subtitle
                </span>
                <input
                  type="text"
                  maxLength={200}
                  value={altitude.subtitle}
                  onChange={(e) => updateAltitude({ subtitle: e.target.value })}
                  className="min-h-[40px] rounded-md border border-outline-variant bg-surface px-2 text-body-md"
                />
              </label>
            </div>

            <div className="flex flex-col gap-gutter-xs">
              {altitude.landmarks.map((lm, idx) => (
                <div
                  key={idx}
                  className="grid grid-cols-1 sm:grid-cols-12 gap-gutter-xs items-center"
                >
                  <input
                    type="text"
                    placeholder="Landmark name"
                    aria-label={`Landmark ${idx + 1} name`}
                    maxLength={60}
                    value={lm.name}
                    onChange={(e) =>
                      updateAltitude({
                        landmarks: altitude.landmarks.map((item, i) =>
                          i === idx ? { ...item, name: e.target.value } : item,
                        ),
                      })
                    }
                    className="sm:col-span-7 min-h-[38px] rounded-md border border-outline-variant bg-surface px-2 text-body-md"
                  />
                  <input
                    type="number"
                    min={0}
                    max={9000}
                    placeholder="Metres"
                    aria-label={`Landmark ${idx + 1} altitude (m)`}
                    value={lm.altitudeM}
                    onChange={(e) =>
                      updateAltitude({
                        landmarks: altitude.landmarks.map((item, i) =>
                          i === idx
                            ? {
                                ...item,
                                altitudeM: Math.max(
                                  0,
                                  Number.parseInt(e.target.value || "0", 10),
                                ),
                              }
                            : item,
                        ),
                      })
                    }
                    className="sm:col-span-3 min-h-[38px] rounded-md border border-outline-variant bg-surface px-2 font-mono text-mono-sm"
                  />
                  <button
                    type="button"
                    disabled={altitude.landmarks.length <= MIN_LANDMARKS}
                    onClick={() =>
                      updateAltitude({
                        landmarks: altitude.landmarks.filter(
                          (_, i) => i !== idx,
                        ),
                      })
                    }
                    className="sm:col-span-2 min-h-[38px] font-mono text-mono-sm text-error disabled:opacity-40"
                  >
                    Remove
                  </button>
                </div>
              ))}
              <div>
                <button
                  type="button"
                  disabled={altitude.landmarks.length >= MAX_LANDMARKS}
                  onClick={() =>
                    updateAltitude({
                      landmarks: [
                        ...altitude.landmarks,
                        { name: "", altitudeM: 0 },
                      ],
                    })
                  }
                  className="min-h-[36px] px-gutter-md rounded-md border border-outline bg-surface font-label text-label-sm disabled:opacity-50"
                >
                  + Add Landmark
                </button>
              </div>
            </div>
          </>
        )}
      </fieldset>

      <fieldset className="flex flex-col gap-gutter-sm pt-gutter-md border-t border-outline-variant">
        <legend className="font-label text-label-lg text-on-surface">
          Bring Your Squad Auto-Referral Codes
        </legend>
        <div className="flex flex-wrap items-center gap-gutter-lg">
          <label className="inline-flex items-center gap-2">
            <input
              type="checkbox"
              checked={draft.enableSquadReferrals ?? false}
              onChange={(e) =>
                onChange({ enableSquadReferrals: e.target.checked })
              }
            />
            <span className="font-body text-body-md text-on-surface">
              Generate personal referral codes for confirmed bookings
            </span>
          </label>
          <label className="flex items-center gap-2">
            <span className="font-label text-label-sm text-on-surface-variant">
              Referral Discount (INR)
            </span>
            <input
              type="number"
              min={0}
              max={50000}
              value={draft.referralDiscountInr ?? 0}
              onChange={(e) =>
                onChange({
                  referralDiscountInr: Math.max(
                    0,
                    Number.parseInt(e.target.value || "0", 10),
                  ),
                })
              }
              className="w-28 min-h-[38px] rounded-md border border-outline-variant bg-surface px-2 font-mono text-mono-sm"
            />
          </label>
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-gutter-sm pt-gutter-md border-t border-outline-variant">
        <legend className="font-label text-label-lg text-on-surface">
          Quick-WhatsApp Booking Templates
        </legend>
        <p className="font-body text-body-md text-on-surface-variant">
          Placeholders: {"{name}"}, {"{trip}"}, {"{date}"}, {"{balance}"},{" "}
          {"{passUrl}"}.
        </p>
        {waTemplates && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-sm">
            {(
              [
                ["bookingConfirmed", "Booking Confirmed"],
                ["balanceReminder", "Balance Reminder"],
                ["pickupDetails", "Pickup Details"],
                ["certificateReady", "Certificate Ready"],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="flex flex-col gap-1">
                <span className="font-label text-label-sm text-on-surface-variant">
                  {label}
                </span>
                <textarea
                  rows={2}
                  maxLength={600}
                  value={waTemplates[key]}
                  onChange={(e) => updateWaTemplate(key, e.target.value)}
                  className="rounded-md border border-outline-variant bg-surface p-2 text-body-md"
                />
              </label>
            ))}
          </div>
        )}
      </fieldset>
    </div>
  );
}
