import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import { AutomationsSection } from '../src/components/admin/automations/AutomationsSection';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

const META = {
  triggers: [
    {
      value: 'LEAD_STALE',
      label: 'Lead stale',
      description: 'Open lead with no update.',
      conditionField: 'hours',
    },
    {
      value: 'FOLLOWUP_OVERDUE',
      label: 'Follow-up overdue',
      description: 'Past follow-up date.',
      conditionField: null,
    },
  ],
  actions: [
    { value: 'CREATE_TASK', label: 'Create staff task', description: 'Creates a task.' },
    { value: 'NOTIFY_STAFF', label: 'Notify staff', description: 'Notifies staff.' },
    { value: 'ADD_CUSTOMER_TAG', label: 'Add customer tag', description: 'Adds tag.' },
  ],
  lastRunAt: '2026-02-10T08:00:00Z',
  recommendedInterval: 'Every 5 to 10 minutes',
};

const RULES = [
  {
    id: 'rule-1',
    name: 'Chase stale leads',
    trigger: 'LEAD_STALE',
    conditions: { hours: 24 },
    action: 'CREATE_TASK',
    actionConfig: { title: 'Call stale lead', priority: 'HIGH' },
    isActive: false,
    activatedAt: null,
    createdBy: 'a-1',
    createdByName: 'Super Admin',
    createdAt: '2026-02-01T00:00:00Z',
    updatedAt: '2026-02-01T00:00:00Z',
  },
];

const RUNS = [
  {
    id: 'run-1',
    ruleId: 'rule-1',
    ruleName: 'Chase stale leads',
    subjectType: 'lead',
    subjectId: '12345678-1234-1234-1234-1234567890ab',
    dedupeKey: 'rule-1:lead:1',
    status: 'FAILED',
    attempts: 2,
    errorCode: 'RuntimeError',
    nextRetryAt: '2026-02-10T09:00:00Z',
    createdAt: '2026-02-10T08:00:00Z',
  },
];

describe('AutomationsSection', () => {
  afterEach(() => vi.restoreAllMocks());

  it('shows worker warning, last run time, rules, dry run preview and run history', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/api/admin/automations/meta')) return json(META);
      if (url.includes('/dry-run') && init?.method === 'POST') {
        return json({
          ruleId: 'rule-1',
          count: 1,
          subjects: [
            {
              subjectType: 'lead',
              subjectId: 'lead-12345678',
              label: 'Lead Maya (NEW)',
              dedupeKey: 'rule-1:lead:1',
            },
          ],
        });
      }
      if (url.includes('/api/admin/automations/rules')) return json(RULES);
      if (url.includes('/api/admin/automations/runs')) return json(RUNS);
      return json([]);
    });

    render(<AutomationsSection getToken={async () => 'tok'} canManage />);

    await waitFor(() => {
      expect(screen.getByText('Chase stale leads', { selector: 'span' })).toBeInTheDocument();
    });
    expect(screen.getByText(/Scheduled worker required/i)).toBeInTheDocument();
    expect(screen.getByText('RuntimeError')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New rule' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });
    expect(screen.getByText('Lead Maya (NEW)')).toBeInTheDocument();
  });

  it('renders read-only mode for operations managers', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/meta')) return json(META);
      if (url.includes('/rules')) return json(RULES);
      if (url.includes('/runs')) return json([]);
      return json([]);
    });

    render(<AutomationsSection getToken={async () => 'tok'} canManage={false} />);

    await waitFor(() => {
      expect(screen.getByText(/Read-only view for Operations Manager/i)).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: 'New rule' })).not.toBeInTheDocument();
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Preview' })).toBeInTheDocument();
  });

  it('keeps the notify role and person when a rule is edited', async () => {
    const rule = {
      ...RULES[0],
      action: 'NOTIFY_STAFF',
      actionConfig: { title: 'Look', targetRole: 'finance_manager', assigneeAdminId: 'a-9' },
    };
    let sent: Record<string, unknown> | null = null;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (init?.method === 'PATCH') {
        sent = JSON.parse(String(init.body));
        return json(rule);
      }
      if (url.includes('/meta')) return json(META);
      if (url.includes('/tasks/assignees')) {
        return json([{ id: 'a-9', fullName: 'Asha', role: 'finance_manager' }]);
      }
      if (url.includes('/rules')) return json([rule]);
      return json([]);
    });

    render(<AutomationsSection getToken={async () => 'tok'} canManage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    expect(screen.getByLabelText('Notify role')).toHaveValue('finance_manager');
    expect(screen.getByLabelText('Also notify (optional)')).toHaveValue('a-9');
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(sent).not.toBeNull());
    expect(sent).toMatchObject({
      actionConfig: { targetRole: 'finance_manager', assigneeAdminId: 'a-9' },
    });
  });

  it('says rules were never checked instead of guessing a run time', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/meta')) return json({ ...META, lastRunAt: null });
      return json([]);
    });
    render(<AutomationsSection getToken={async () => 'tok'} canManage={false} />);
    expect(await screen.findByText('No automation rules configured yet.')).toBeInTheDocument();
    expect(screen.getByRole('note')).toHaveTextContent('Rules last checked: never');
  });
});
