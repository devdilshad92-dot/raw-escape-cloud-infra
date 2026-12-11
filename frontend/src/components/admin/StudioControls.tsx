import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import type { StudioPane } from '../../utils/studioPane';

interface StudioPaneSwitchProps {
  value: StudioPane;
  onChange: (pane: StudioPane) => void;
  /** Breakpoint class that hides the switch once both panes fit side by side. */
  hideFrom?: 'lg' | 'xl';
  className?: string;
}

/**
 * Sticky segmented pill for narrow screens: one tap swaps between the editor and its live
 * preview. From `hideFrom` up both panes are visible, so the switch disappears.
 */
export function StudioPaneSwitch({
  value,
  onChange,
  hideFrom = 'xl',
  className = '',
}: StudioPaneSwitchProps) {
  const hidden = hideFrom === 'lg' ? 'lg:hidden' : 'xl:hidden';
  return (
    <div
      role="group"
      aria-label="Editor or live preview"
      className={`${hidden} sticky top-[60px] z-20 flex justify-center py-2 bg-admin-gray-50/85 backdrop-blur-md ${className}`.trim()}
    >
      <div className="inline-flex w-full max-w-sm rounded-xl border border-admin-gray-200 bg-white p-1 shadow-sm">
        {(
          [
            ['editor', 'Editor'],
            ['preview', 'Live Preview'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            aria-pressed={value === key}
            onClick={() => onChange(key)}
            className={`flex-1 min-h-[44px] md:min-h-[40px] rounded-lg px-4 font-label text-label-sm transition-colors ${
              value === key ? 'bg-admin-green-700 text-white' : 'text-admin-gray-800 hover:bg-admin-gray-100'
            }`}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}

export interface SubTab<K extends string> {
  key: K;
  label: string;
}

interface StudioSubTabsProps<K extends string> {
  label: string;
  tabs: SubTab<K>[];
  value: K;
  onChange: (key: K) => void;
  /** Prefix for tab/panel ids (`${idBase}-tab-${key}` / `${idBase}-panel-${key}`). */
  idBase: string;
}

/**
 * Dense, horizontally scrollable sub-tab bar (WAI-ARIA tabs, arrow keys move between tabs).
 * Panels stay mounted (see `StudioTabPanel`) so unsaved edits survive tab switches.
 */
export function StudioSubTabs<K extends string>({
  label,
  tabs,
  value,
  onChange,
  idBase,
}: StudioSubTabsProps<K>) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = (index + step + tabs.length) % tabs.length;
    onChange(tabs[next].key);
    refs.current[next]?.focus();
  };
  return (
    <div
      role="tablist"
      aria-label={label}
      className="flex gap-1 overflow-x-auto scrollbar-none snap-x rounded-xl border border-admin-gray-200 bg-white p-1"
    >
      {tabs.map((tab, index) => {
        const selected = tab.key === value;
        return (
          <button
            key={tab.key}
            ref={(node) => {
              refs.current[index] = node;
            }}
            id={`${idBase}-tab-${tab.key}`}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-controls={`${idBase}-panel-${tab.key}`}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(tab.key)}
            onKeyDown={(event) => onKeyDown(event, index)}
            className={`snap-start shrink-0 min-h-[44px] md:min-h-[40px] rounded-lg px-3.5 font-label text-label-sm whitespace-nowrap transition-colors ${
              selected
                ? 'bg-admin-green-700 text-white shadow-sm'
                : 'text-admin-gray-700 hover:bg-admin-gray-100 hover:text-admin-gray-900'
            }`}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}

interface StudioTabPanelProps {
  idBase: string;
  tabKey: string;
  active: boolean;
  children: ReactNode;
  className?: string;
}

/** Tab panel that stays mounted while inactive (CSS-hidden) so drafts and uploads persist. */
export function StudioTabPanel({ idBase, tabKey, active, children, className = '' }: StudioTabPanelProps) {
  return (
    <div
      id={`${idBase}-panel-${tabKey}`}
      role="tabpanel"
      aria-labelledby={`${idBase}-tab-${tabKey}`}
      data-active={active}
      className={`${active ? 'flex' : 'hidden'} flex-col space-y-6 ${className}`.trim()}
    >
      {children}
    </div>
  );
}

interface StickySaveBarProps {
  children: ReactNode;
  className?: string;
}

/**
 * Thumb-friendly save bar: fixed above the admin thumb-bar on phones and tablets (offset by
 * `--admin-thumbbar-h`; page content keeps `pb-40 lg:pb-24` clearance), sticky at the bottom
 * of the editor pane on desktop.
 */
export function StickySaveBar({ children, className = '' }: StickySaveBarProps) {
  return (
    <div
      data-testid="sticky-save-bar"
      className={`fixed xl:sticky inset-x-0 bottom-[var(--admin-thumbbar-h,0px)] xl:bottom-0 z-30 xl:z-10 xl:-mx-7 xl:rounded-b-3xl border-t border-admin-gray-200 bg-white/95 backdrop-blur-md shadow-[0_-8px_20px_-12px_rgba(11,31,23,0.18)] px-3.5 sm:px-8 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] flex flex-wrap items-center justify-end gap-gutter-sm ${className}`.trim()}
    >
      {children}
    </div>
  );
}
