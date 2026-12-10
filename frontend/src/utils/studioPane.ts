export type StudioPane = 'editor' | 'preview';

/** Visibility classes for a pane: always shown from the breakpoint, else only when active. */
export function paneClass(pane: StudioPane, active: StudioPane, from: 'lg' | 'xl' = 'xl'): string {
  if (pane === active) return '';
  return from === 'lg' ? 'hidden lg:flex' : 'hidden xl:flex';
}
