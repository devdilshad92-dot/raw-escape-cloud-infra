import type { PostBookingAddons } from '../../types/landing';
import { ADDON_TEXT_FIELDS } from '../../utils/postBookingAddonsDraft';

interface PostBookingAddonsEditorProps {
  value: PostBookingAddons | null | undefined;
  onChange: (next: PostBookingAddons) => void;
}

/** Booking-pass "add gear" panel: on/off switch and its text. */
export function PostBookingAddonsEditor({ value, onChange }: PostBookingAddonsEditorProps) {
  if (!value) {
    return (
      <p className="font-body text-body-sm text-on-surface-variant">
        The default settings are in use (switched off). Publish these settings once to start
        editing them.
      </p>
    );
  }
  const set = (patch: Partial<PostBookingAddons>) => onChange({ ...value, ...patch });

  return (
    <div className="flex flex-col gap-gutter-md">
      <label className="inline-flex items-center gap-gutter-xs font-body text-body-sm">
        <input
          type="checkbox"
          checked={value.enabled}
          onChange={(e) => set({ enabled: e.target.checked })}
        />
        Let travellers pay for gear after booking (confirmed bookings, before the trek starts)
      </label>
      <p className="font-body text-body-sm text-on-surface-variant">
        Uses each trip&rsquo;s gear rate card. Each purchase is a separate Razorpay payment.
      </p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
        {ADDON_TEXT_FIELDS.map(([field, description, max]) => (
          <label key={field} className="flex flex-col gap-1">
            <span className="font-label text-label-sm text-on-surface-variant">{description}</span>
            {field === 'description' ? (
              <textarea
                rows={2}
                maxLength={max}
                value={value[field]}
                onChange={(e) => set({ [field]: e.target.value })}
                className="rounded-md border border-outline-variant bg-surface p-2 font-body text-body-sm"
              />
            ) : (
              <input
                type="text"
                maxLength={max}
                value={value[field]}
                onChange={(e) => set({ [field]: e.target.value })}
                className="min-h-[40px] rounded-md border border-outline-variant bg-surface px-2 font-body text-body-sm"
              />
            )}
          </label>
        ))}
      </div>
    </div>
  );
}
