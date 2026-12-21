import type { AdminTabKey } from './adminRoles';
import { ADMIN_TAB_LABELS } from './adminTabLabels';

/**
 * Command Center information architecture (Google Stitch, 2026-12-11): five operational
 * workspaces in the sidebar and mobile thumb-bar, each with sub-pills in the top bar.
 * Role filtering still comes from `getAllowedTabs`; a workspace shows only if one of its
 * tabs is allowed.
 */
export type AdminWorkspaceKey = 'desk' | 'bookings' | 'trips' | 'money' | 'website';

export interface AdminSubPill {
  label: string;
  /** Tabs this pill covers; the first allowed one opens on click. */
  tabs: AdminTabKey[];
}

export interface AdminWorkspace {
  key: AdminWorkspaceKey;
  /** Sidebar group eyebrow. */
  group: string;
  /** Sidebar item label. */
  label: string;
  /** Mobile bottom thumb-bar label. */
  shortLabel: string;
  /** Top bar heading. */
  title: string;
  /** Gold eyebrow badge beside the heading. */
  badge: string;
  pills: AdminSubPill[];
}

const pill = (tab: AdminTabKey): AdminSubPill => ({ label: ADMIN_TAB_LABELS[tab], tabs: [tab] });

/** Reviews, Q&A and FAQs share one "Community Inbox" pill with a secondary switcher. */
export const COMMUNITY_TABS: AdminTabKey[] = ['reviews', 'questions', 'faqs'];

export const ADMIN_WORKSPACES: AdminWorkspace[] = [
  {
    key: 'desk',
    title: 'Operations & CMS Console',
    group: 'Desk',
    label: 'WhatsApp Desk',
    shortLabel: 'Desk',
    badge: 'WhatsApp Desk',
    pills: [pill('offline'), pill('overview')],
  },
  {
    key: 'bookings',
    title: 'Operations & CMS Console',
    group: 'Bookings',
    label: 'Bookings & Refunds',
    shortLabel: 'Bookings',
    badge: 'Bookings',
    pills: [
      pill('bookings'),
      pill('customers'),
      pill('campaigns'),
      pill('waitlist'),
      pill('leads'),
      pill('quotations'),
      pill('organizations'),
      pill('followups'),
      pill('credits'),
      pill('promos'),
    ],
  },
  {
    key: 'trips',
    title: 'Trips & Batches',
    group: 'Trips',
    label: 'Trips & Batches',
    shortLabel: 'Trips',
    badge: 'Trips',
    pills: [
      pill('departures'),
      pill('batches'),
      pill('demand'),
      pill('catalog'),
      pill('locations'),
      pill('brochures'),
    ],
  },
  {
    key: 'money',
    title: 'Operations & CMS Console',
    group: 'Money',
    label: 'Profit & Loss',
    shortLabel: 'Money',
    badge: 'Money & P&L',
    pills: [
      pill('money'),
      pill('analytics'),
      pill('invoices'),
      pill('vendors'),
      pill('receivables'),
      pill('reconciliation'),
      pill('checks'),
    ],
  },
  {
    key: 'website',
    title: 'Website & System',
    group: 'Website & System',
    label: 'Website & System',
    shortLabel: 'Site',
    badge: 'Website & System',
    pills: [
      pill('cms'),
      pill('pages'),
      pill('quality'),
      { label: 'Community Inbox', tabs: COMMUNITY_TABS },
      pill('gallery'),
      pill('media'),
      pill('automations'),
      pill('business'),
      pill('rules'),
      pill('audit'),
      pill('team'),
    ],
  },
];

function shouldPutTasksInTrips(role?: string): boolean {
  return !role || role === 'super_admin' || role === 'operations_manager' || role === 'trek_leader';
}

/** Workspaces with their pills narrowed to the tabs this role may open. */
export function getAllowedWorkspaces(
  allowedTabs: AdminTabKey[],
  role?: string,
): AdminWorkspace[] {
  const tasksInTrips = shouldPutTasksInTrips(role);
  const workspaces = ADMIN_WORKSPACES.map((ws) => ({
    ...ws,
    pills: ws.pills
      .map((p) => ({ ...p, tabs: p.tabs.filter((t) => allowedTabs.includes(t)) }))
      .filter((p) => p.tabs.length > 0),
  }))
    .filter((ws) => ws.pills.length > 0)
    // Operations see who owes money but not profit, so the workspace must not promise it.
    .map((ws) =>
      ws.key === 'money' && !allowedTabs.includes('money')
        ? { ...ws, label: 'Receivables', badge: 'Money' }
        : ws,
    );

  if (!allowedTabs.includes('tasks') && !allowedTabs.includes('availability')) return workspaces;

  const extraPills: AdminSubPill[] = [];
  if (allowedTabs.includes('tasks')) extraPills.push(pill('tasks'));
  if (allowedTabs.includes('availability')) extraPills.push(pill('availability'));
  if (tasksInTrips) {
    const tripsWs = workspaces.find((ws) => ws.key === 'trips');
    if (tripsWs) {
      return workspaces.map((ws) =>
        ws.key === 'trips' ? { ...ws, pills: [...ws.pills, ...extraPills] } : ws,
      );
    }
  }
  // For finance_manager, content_manager, or roles without the trips workspace: first workspace.
  if (workspaces.length === 0) return workspaces;
  return workspaces.map((ws, idx) =>
    idx === 0 ? { ...ws, pills: [...ws.pills, ...extraPills] } : ws,
  );
}

export function workspaceForTab(tab: AdminTabKey, role?: string): AdminWorkspace {
  if (tab === 'tasks' || tab === 'availability') {
    if (shouldPutTasksInTrips(role)) {
      return ADMIN_WORKSPACES.find((ws) => ws.key === 'trips') ?? ADMIN_WORKSPACES[0];
    }
    if (role === 'finance_manager') {
      return ADMIN_WORKSPACES.find((ws) => ws.key === 'money') ?? ADMIN_WORKSPACES[0];
    }
    if (role === 'content_manager') {
      return ADMIN_WORKSPACES.find((ws) => ws.key === 'website') ?? ADMIN_WORKSPACES[0];
    }
    return ADMIN_WORKSPACES[0];
  }
  return (
    ADMIN_WORKSPACES.find((ws) => ws.pills.some((p) => p.tabs.includes(tab))) ??
    ADMIN_WORKSPACES[0]
  );
}
