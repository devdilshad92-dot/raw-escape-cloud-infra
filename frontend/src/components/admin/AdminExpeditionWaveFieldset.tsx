import type {
  AdminSettingsPayload,
} from '../../types/admin';
import type {
  AltitudeScaleConfig,
  CostSplitterConfig,
  DepartureHubConfig,
  LiveWeatherConfig,
  TrailCondition,
  WhatsAppTemplatesConfig,
} from '../../types/landing';

interface AdminExpeditionWaveFieldsetProps {
  draft: AdminSettingsPayload;
  onChange: (patch: Partial<AdminSettingsPayload>) => void;
}

const DEFAULT_WEATHER: LiveWeatherConfig = {
  enabled: true,
  heading: 'Trail Conditions & Mountain Weather',
  currentLabel: 'Now at base camp',
  forecastLabel: '5-day forecast',
  trailLabel: 'Trail status',
  unavailableMessage: 'Live weather is unavailable right now. Message us for the latest conditions.',
  conditionLabels: {
    CLEAR: 'Clear trail',
    SNOW_COVERED: 'Snow on the trail',
    MONSOON_LUSH: 'Monsoon green',
    PERMIT_LIMITED: 'Limited permits',
  },
};

const DEFAULT_SPLITTER: CostSplitterConfig = {
  enabled: true,
  openLabel: 'Split Cost with Friends',
  heading: 'Split the cost with friends',
  intro: 'Pick your group size, package and gear to see what each person pays.',
  perPersonLabel: 'Each person pays',
  copyLabel: 'Copy quote link',
  copiedMessage: 'Link copied. Paste it in your group chat.',
  whatsappLabel: 'Share on WhatsApp',
  shareIntro: "Here's our trek plan:",
  bookLabel: 'Book for the group',
  note: 'Live prices from our booking system. Seats are only held once you book.',
};

const DEFAULT_HUB: DepartureHubConfig = {
  enabled: true,
  countdownHeading: 'Countdown to departure',
  departedMessage: 'Your trek has begun. Have a great climb!',
  readinessHeading: 'Your trek readiness',
  paymentStepLabel: 'Payment complete',
  contactsStepLabel: 'Emergency contacts added',
  packingStepLabel: 'Packing list ticked off',
  calendarHeading: 'Add to your calendar',
  googleCalendarLabel: 'Google Calendar',
  icsLabel: 'Download calendar invite',
  contactsHeading: 'Emergency contacts',
  contactsIntro: 'Add someone we can call for each traveller. Only our trek team sees these.',
  contactsSaveLabel: 'Save contacts',
  contactsSavedMessage: 'Emergency contacts saved.',
};

const DEFAULT_ALTITUDE_SCALE: AltitudeScaleConfig = {
  enabled: true,
  heading: 'Elevation Benchmark Scale',
  subtitle: "Compare this trek's highest point against famous peaks.",
  landmarks: [
    { name: 'Sea Level', altitudeM: 0 },
    { name: 'Munnar / Anamudi', altitudeM: 2695 },
    { name: 'Kedarkantha Summit', altitudeM: 3810 },
    { name: 'Everest Base Camp', altitudeM: 5364 },
  ],
};

const DEFAULT_WHATSAPP_TEMPLATES: WhatsAppTemplatesConfig = {
  bookingConfirmed:
    'Hi {name}, your seat for {trip} ({date}) is confirmed! View your pass & checklist here: {passUrl}',
  balanceReminder:
    'Hi {name}, gentle reminder: ₹{balance} balance is pending for {trip} ({date}). View your pass: {passUrl}',
  pickupDetails:
    'Hi {name}, here are your boarding details for {trip} ({date}). Check pickup coordinates on your pass: {passUrl}',
  certificateReady:
    'Congrats {name}! Your completion certificate for {trip} is ready on your pass: {passUrl}',
};

const CONDITION_KEYS: TrailCondition[] = [
  'CLEAR',
  'SNOW_COVERED',
  'MONSOON_LUSH',
  'PERMIT_LIMITED',
];

/**
 * Editable CMS controls for Live Weather, Cost Splitter, Departure Hub, Altitude Scale landmarks,
 * and Squad Referral rewards inside Global Site Settings.
 */
export function AdminExpeditionWaveFieldset({
  draft,
  onChange,
}: AdminExpeditionWaveFieldsetProps) {
  const weather = draft.liveWeather ?? DEFAULT_WEATHER;
  const splitter = draft.costSplitter ?? DEFAULT_SPLITTER;
  const hub = draft.departureHub ?? DEFAULT_HUB;
  const altitude = draft.altitudeScale ?? DEFAULT_ALTITUDE_SCALE;
  const waTemplates = draft.whatsappTemplates ?? DEFAULT_WHATSAPP_TEMPLATES;

  const updateWaTemplate = (field: keyof WhatsAppTemplatesConfig, value: string) => {
    onChange({ whatsappTemplates: { ...waTemplates, [field]: value } });
  };

  const updateWeather = (patch: Partial<LiveWeatherConfig>) => {
    onChange({ liveWeather: { ...weather, ...patch } });
  };

  const updateSplitter = (patch: Partial<CostSplitterConfig>) => {
    onChange({ costSplitter: { ...splitter, ...patch } });
  };

  const updateHub = (patch: Partial<DepartureHubConfig>) => {
    onChange({ departureHub: { ...hub, ...patch } });
  };

  const updateAltitude = (patch: Partial<AltitudeScaleConfig>) => {
    onChange({ altitudeScale: { ...altitude, ...patch } });
  };

  return (
    <div className="flex flex-col gap-gutter-lg pt-gutter-md border-t border-outline-variant">
      <fieldset className="flex flex-col gap-gutter-sm">
        <legend className="font-label text-label-lg text-on-surface">
          Live Base-Camp Weather &amp; Trail Board
        </legend>
        <label className="inline-flex items-center gap-2">
          <input
            type="checkbox"
            checked={weather.enabled}
            onChange={(e) => updateWeather({ enabled: e.target.checked })}
          />
          <span className="font-body text-body-md text-on-surface">
            Enable live Open-Meteo base-camp weather on trip pages
          </span>
        </label>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-sm">
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-sm text-on-surface-variant">Card Heading</span>
            <input
              type="text"
              maxLength={60}
              value={weather.heading}
              onChange={(e) => updateWeather({ heading: e.target.value })}
              className="min-h-[40px] rounded-md border border-outline-variant bg-surface px-2 text-body-sm"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-sm text-on-surface-variant">
              Offline Fallback Message
            </span>
            <input
              type="text"
              maxLength={200}
              value={weather.unavailableMessage}
              onChange={(e) => updateWeather({ unavailableMessage: e.target.value })}
              className="min-h-[40px] rounded-md border border-outline-variant bg-surface px-2 text-body-sm"
            />
          </label>
          {CONDITION_KEYS.map((key) => (
            <label key={key} className="flex flex-col gap-1">
              <span className="font-mono text-mono-sm text-on-surface-variant">
                Badge Label: {key}
              </span>
              <input
                type="text"
                maxLength={40}
                value={weather.conditionLabels[key]}
                onChange={(e) =>
                  updateWeather({
                    conditionLabels: { ...weather.conditionLabels, [key]: e.target.value },
                  })
                }
                className="min-h-[40px] rounded-md border border-outline-variant bg-surface px-2 text-body-sm"
              />
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-gutter-sm pt-gutter-md border-t border-outline-variant">
        <legend className="font-label text-label-lg text-on-surface">
          Group Trip Cost Splitter Drawer
        </legend>
        <label className="inline-flex items-center gap-2">
          <input
            type="checkbox"
            checked={splitter.enabled}
            onChange={(e) => updateSplitter({ enabled: e.target.checked })}
          />
          <span className="font-body text-body-md text-on-surface">
            Show &ldquo;Split Cost with Friends&rdquo; calculator on trip pages
          </span>
        </label>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-sm">
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-sm text-on-surface-variant">Button Label</span>
            <input
              type="text"
              maxLength={40}
              value={splitter.openLabel}
              onChange={(e) => updateSplitter({ openLabel: e.target.value })}
              className="min-h-[40px] rounded-md border border-outline-variant bg-surface px-2 text-body-sm"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-sm text-on-surface-variant">Modal Heading</span>
            <input
              type="text"
              maxLength={60}
              value={splitter.heading}
              onChange={(e) => updateSplitter({ heading: e.target.value })}
              className="min-h-[40px] rounded-md border border-outline-variant bg-surface px-2 text-body-sm"
            />
          </label>
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-gutter-sm pt-gutter-md border-t border-outline-variant">
        <legend className="font-label text-label-lg text-on-surface">
          Booking-Pass Departure Hub
        </legend>
        <label className="inline-flex items-center gap-2">
          <input
            type="checkbox"
            checked={hub.enabled}
            onChange={(e) => updateHub({ enabled: e.target.checked })}
          />
          <span className="font-body text-body-md text-on-surface">
            Enable departure countdown, readiness progress, and emergency contact editor
          </span>
        </label>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-sm">
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-sm text-on-surface-variant">
              Countdown Heading
            </span>
            <input
              type="text"
              maxLength={60}
              value={hub.countdownHeading}
              onChange={(e) => updateHub({ countdownHeading: e.target.value })}
              className="min-h-[40px] rounded-md border border-outline-variant bg-surface px-2 text-body-sm"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-sm text-on-surface-variant">
              Readiness Heading
            </span>
            <input
              type="text"
              maxLength={60}
              value={hub.readinessHeading}
              onChange={(e) => updateHub({ readinessHeading: e.target.value })}
              className="min-h-[40px] rounded-md border border-outline-variant bg-surface px-2 text-body-sm"
            />
          </label>
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-gutter-sm pt-gutter-md border-t border-outline-variant">
        <legend className="font-label text-label-lg text-on-surface">
          Elevation Benchmark Scale (Altitude Landmarks)
        </legend>
        <label className="inline-flex items-center gap-2">
          <input
            type="checkbox"
            checked={altitude.enabled}
            onChange={(e) => updateAltitude({ enabled: e.target.checked })}
          />
          <span className="font-body text-body-md text-on-surface">
            Render visual altitude benchmark scale when trip max altitude is set
          </span>
        </label>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-sm">
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-sm text-on-surface-variant">Scale Heading</span>
            <input
              type="text"
              maxLength={60}
              value={altitude.heading}
              onChange={(e) => updateAltitude({ heading: e.target.value })}
              className="min-h-[40px] rounded-md border border-outline-variant bg-surface px-2 text-body-sm"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-sm text-on-surface-variant">Scale Subtitle</span>
            <input
              type="text"
              maxLength={200}
              value={altitude.subtitle}
              onChange={(e) => updateAltitude({ subtitle: e.target.value })}
              className="min-h-[40px] rounded-md border border-outline-variant bg-surface px-2 text-body-sm"
            />
          </label>
        </div>

        <div className="flex flex-col gap-gutter-xs">
          {altitude.landmarks.map((lm, idx) => (
            <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-gutter-xs items-center">
              <input
                type="text"
                placeholder="Landmark name"
                maxLength={60}
                value={lm.name}
                onChange={(e) =>
                  updateAltitude({
                    landmarks: altitude.landmarks.map((item, i) =>
                      i === idx ? { ...item, name: e.target.value } : item,
                    ),
                  })
                }
                className="sm:col-span-7 min-h-[38px] rounded-md border border-outline-variant bg-surface px-2 text-body-sm"
              />
              <input
                type="number"
                min={0}
                max={9000}
                placeholder="Metres"
                value={lm.altitudeM}
                onChange={(e) =>
                  updateAltitude({
                    landmarks: altitude.landmarks.map((item, i) =>
                      i === idx
                        ? { ...item, altitudeM: Math.max(0, Number.parseInt(e.target.value || '0', 10)) }
                        : item,
                    ),
                  })
                }
                className="sm:col-span-3 min-h-[38px] rounded-md border border-outline-variant bg-surface px-2 font-mono text-mono-sm"
              />
              <button
                type="button"
                disabled={altitude.landmarks.length <= 2}
                onClick={() =>
                  updateAltitude({
                    landmarks: altitude.landmarks.filter((_, i) => i !== idx),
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
              disabled={altitude.landmarks.length >= 8}
              onClick={() =>
                updateAltitude({
                  landmarks: [...altitude.landmarks, { name: 'New Benchmark', altitudeM: 3000 }],
                })
              }
              className="min-h-[36px] px-gutter-md rounded-md border border-outline bg-surface font-label text-label-sm disabled:opacity-50"
            >
              + Add Landmark
            </button>
          </div>
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-gutter-sm pt-gutter-md border-t border-outline-variant">
        <legend className="font-label text-label-lg text-on-surface">
          Bring Your Squad Auto-Referral Codes
        </legend>
        <div className="flex flex-wrap items-center gap-gutter-lg">
          <label className="inline-flex items-center gap-2">
            <input
              type="checkbox"
              checked={draft.enableSquadReferrals ?? true}
              onChange={(e) => onChange({ enableSquadReferrals: e.target.checked })}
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
              value={draft.referralDiscountInr ?? 250}
              onChange={(e) =>
                onChange({
                  referralDiscountInr: Math.max(0, Number.parseInt(e.target.value || '0', 10)),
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
        <p className="font-body text-body-sm text-on-surface-variant">
          Placeholders: {'{name}'}, {'{trip}'}, {'{date}'}, {'{balance}'}, {'{passUrl}'}.
        </p>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-sm">
          {(
            [
              ['bookingConfirmed', 'Booking Confirmed'],
              ['balanceReminder', 'Balance Reminder'],
              ['pickupDetails', 'Pickup Details'],
              ['certificateReady', 'Certificate Ready'],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className="flex flex-col gap-1">
              <span className="font-label text-label-sm text-on-surface-variant">{label}</span>
              <textarea
                rows={2}
                maxLength={600}
                value={waTemplates[key]}
                onChange={(e) => updateWaTemplate(key, e.target.value)}
                className="rounded-md border border-outline-variant bg-surface p-2 text-body-sm"
              />
            </label>
          ))}
        </div>
      </fieldset>
    </div>
  );
}

