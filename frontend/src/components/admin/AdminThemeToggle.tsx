import { Monitor, Moon, Sun } from 'lucide-react';
import type { AdminThemePreference } from '../../utils/adminTheme';

interface AdminThemeToggleProps {
  value: AdminThemePreference;
  onChange: (next: AdminThemePreference) => void;
  compact?: boolean;
}

const OPTIONS: Array<{
  value: AdminThemePreference;
  label: string;
  Icon: typeof Sun;
}> = [
  { value: 'light', label: 'Light', Icon: Sun },
  { value: 'dark', label: 'Dark', Icon: Moon },
  { value: 'system', label: 'System', Icon: Monitor },
];

/**
 * Admin-only Light / Dark / System theme selector.
 * Never affects the public storefront.
 */
export function AdminThemeToggle({ value, onChange, compact = false }: AdminThemeToggleProps) {
  return (
    <div
      role="group"
      aria-label="Admin theme"
      className="inline-flex w-full items-center gap-1 rounded-xl border border-admin-gray-200 bg-admin-gray-50 p-1"
    >
      {OPTIONS.map(({ value: opt, label, Icon }) => {
        const selected = value === opt;
        return (
          <button
            key={opt}
            type="button"
            aria-pressed={selected}
            aria-label={`${label} theme`}
            onClick={() => onChange(opt)}
            className={`flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg px-2 font-label text-[12px] font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-admin-green-600 ${
              compact ? 'min-h-[44px] sm:min-h-[34px]' : 'min-h-[44px] md:min-h-[36px]'
            } ${
              selected
                ? 'bg-admin-green-700 text-white shadow-sm'
                : 'text-admin-gray-600 hover:bg-admin-gray-100 hover:text-admin-gray-900'
            }`}
          >
            <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{label}</span>
          </button>
        );
      })}
    </div>
  );
}
