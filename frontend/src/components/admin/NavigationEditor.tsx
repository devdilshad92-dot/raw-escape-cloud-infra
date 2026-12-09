import type { NavCta, NavLink, NavLinkKey, NavigationConfig } from '../../types/landing';
import { MAX_NAV_LABEL_LENGTH, moveNavRow, toNavigationRows } from '../../utils/navigationDraft';

interface NavigationEditorProps {
  value: NavigationConfig | null | undefined;
  onChange: (next: NavigationConfig) => void;
}

/** Admin-facing description of where each menu key points (interface text, not content). */
const DESTINATIONS: Record<NavLinkKey, string> = {
  home: 'Homepage',
  upcoming_treks: 'Homepage → Upcoming batches',
  destinations: 'Explore Destinations page',
  beginner_guide: 'Homepage → New to trekking guide',
  traveller_stories: 'Homepage → Traveller reviews',
  faqs: 'Homepage → FAQs',
  verify_certificate: 'Verify Certificate page',
};

const INPUT_CLASS =
  'w-full min-h-[44px] rounded-md border border-outline-variant bg-surface px-gutter-md font-body text-body-md text-on-surface';

/**
 * Edit the header menu: label, order and placement of each link, plus the desktop and
 * mobile WhatsApp buttons. Links pointing at hidden homepage sections hide themselves.
 */
export function NavigationEditor({ value, onChange }: NavigationEditorProps) {
  if (!value) {
    return (
      <p className="font-body text-body-sm text-on-surface-variant">
        The default menu is in use. Publish these settings once to start editing it.
      </p>
    );
  }
  const rows = toNavigationRows(value);
  const setRows = (next: NavLink[]) => onChange({ ...value, links: next });
  const updateRow = (index: number, patch: Partial<NavLink>) =>
    setRows(rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  const updateCta = (field: 'desktopCta' | 'whatsappCta', patch: Partial<NavCta>) =>
    onChange({ ...value, [field]: { ...value[field], ...patch } });

  return (
    <div className="flex flex-col gap-gutter-md">
      <p className="font-body text-body-sm text-on-surface-variant">
        Rename, reorder and choose where each link shows. Untick both boxes to hide a link.
        Links to homepage sections also hide while that section is switched off above.
      </p>
      <ol className="flex flex-col gap-gutter-sm">
        {rows.map((row, index) => (
          <li
            key={row.key}
            data-testid={`nav-row-${row.key}`}
            className="flex flex-col gap-gutter-xs p-gutter-md rounded-md border border-outline-variant bg-surface"
          >
            <span className="font-label text-label-sm text-on-surface-variant">
              {DESTINATIONS[row.key]}
            </span>
            <div className="flex flex-wrap items-center gap-gutter-sm">
              <label className="flex-1 min-w-[10rem]">
                <span className="sr-only">Menu label for {DESTINATIONS[row.key]}</span>
                <input
                  type="text"
                  value={row.label}
                  maxLength={MAX_NAV_LABEL_LENGTH}
                  onChange={(e) => updateRow(index, { label: e.target.value })}
                  className={INPUT_CLASS}
                />
              </label>
              <label className="inline-flex items-center gap-gutter-xs font-body text-body-sm">
                <input
                  type="checkbox"
                  checked={row.showOnDesktop}
                  onChange={(e) => updateRow(index, { showOnDesktop: e.target.checked })}
                />
                Desktop
              </label>
              <label className="inline-flex items-center gap-gutter-xs font-body text-body-sm">
                <input
                  type="checkbox"
                  checked={row.showOnMobile}
                  onChange={(e) => updateRow(index, { showOnMobile: e.target.checked })}
                />
                Mobile
              </label>
              <button
                type="button"
                aria-label={`Move ${DESTINATIONS[row.key]} up`}
                disabled={index === 0}
                onClick={() => setRows(moveNavRow(rows, index, -1))}
                className="min-h-[40px] min-w-[40px] rounded-md border border-outline-variant disabled:opacity-40"
              >
                ↑
              </button>
              <button
                type="button"
                aria-label={`Move ${DESTINATIONS[row.key]} down`}
                disabled={index === rows.length - 1}
                onClick={() => setRows(moveNavRow(rows, index, 1))}
                className="min-h-[40px] min-w-[40px] rounded-md border border-outline-variant disabled:opacity-40"
              >
                ↓
              </button>
            </div>
          </li>
        ))}
      </ol>

      {(
        [
          ['desktopCta', 'Desktop header button (opens Explore Destinations)'],
          ['whatsappCta', 'Mobile menu WhatsApp button (uses the WhatsApp URL above)'],
        ] as const
      ).map(([field, description]) => (
        <div key={field} className="flex flex-wrap items-center gap-gutter-sm">
          <label className="inline-flex items-center gap-gutter-xs font-body text-body-sm">
            <input
              type="checkbox"
              checked={value[field].enabled}
              onChange={(e) => updateCta(field, { enabled: e.target.checked })}
            />
            {description}
          </label>
          <label className="flex-1 min-w-[10rem]">
            <span className="sr-only">{description} label</span>
            <input
              type="text"
              value={value[field].label}
              maxLength={MAX_NAV_LABEL_LENGTH}
              onChange={(e) => updateCta(field, { label: e.target.value })}
              className={INPUT_CLASS}
            />
          </label>
        </div>
      ))}
    </div>
  );
}
