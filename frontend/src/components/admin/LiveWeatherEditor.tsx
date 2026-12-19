import type { LiveWeather } from '../../types/landing';
import {
  LIVE_WEATHER_TEXT_FIELDS,
  MAX_CONDITION_LABEL_LENGTH,
  TRAIL_CONDITIONS,
} from '../../utils/liveWeatherDraft';

interface LiveWeatherEditorProps {
  value: LiveWeather | null | undefined;
  onChange: (next: LiveWeather) => void;
}

const INPUT =
  'min-h-[40px] rounded-md border border-admin-gray-200 bg-white px-2 font-body text-body-md';
const FIELD_LABEL = 'font-label text-label-sm text-admin-gray-500';

/** Trek-page weather card: live forecast switch, labels and trail condition badge text. */
export function LiveWeatherEditor({ value, onChange }: LiveWeatherEditorProps) {
  if (!value) {
    return (
      <p className="font-body text-body-md text-admin-gray-500">
        The default weather card settings are in use. Publish these settings once to start
        editing them.
      </p>
    );
  }
  const set = (patch: Partial<LiveWeather>) => onChange({ ...value, ...patch });

  return (
    <div className="flex flex-col gap-gutter-md">
      <label className="inline-flex items-center gap-gutter-xs font-body text-body-md">
        <input
          type="checkbox"
          checked={value.enabled}
          onChange={(e) => set({ enabled: e.target.checked })}
        />
        Show the live base-camp forecast (trips with coordinates only)
      </label>
      <p className="font-body text-body-md text-admin-gray-500">
        Forecasts come from MET Norway and are refreshed about every 3 hours. Requires the{' '}
        <code className="font-mono text-mono-sm">WEATHER_CONTACT</code> setting. Trail condition
        badges show even when the forecast is off.
      </p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
        {LIVE_WEATHER_TEXT_FIELDS.map(([field, description, max]) => (
          <label
            key={field}
            className={`flex flex-col gap-1 ${field === 'unavailableMessage' ? 'sm:col-span-2' : ''}`}
          >
            <span className={FIELD_LABEL}>{description}</span>
            <input
              type="text"
              maxLength={max}
              value={value[field]}
              onChange={(e) => set({ [field]: e.target.value })}
              className={INPUT}
            />
          </label>
        ))}
      </div>
      <div className="flex flex-col gap-gutter-sm">
        <h3 className="font-label text-label-lg text-admin-gray-900">Trail condition badges</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
          {TRAIL_CONDITIONS.map(([condition, description]) => (
            <label key={condition} className="flex flex-col gap-1">
              <span className={FIELD_LABEL}>{description} badge text</span>
              <input
                type="text"
                maxLength={MAX_CONDITION_LABEL_LENGTH}
                value={value.conditionLabels[condition]}
                onChange={(e) =>
                  set({
                    conditionLabels: { ...value.conditionLabels, [condition]: e.target.value },
                  })
                }
                className={INPUT}
              />
            </label>
          ))}
        </div>
      </div>
    </div>
  );
}
