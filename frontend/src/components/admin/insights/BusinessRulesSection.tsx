import { useEffect, useState, type FormEvent } from 'react';
import { errorText, SESSION_EXPIRED, useAdminResource } from '../../../hooks/useAdminResource';
import { fetchCreditSettings, saveCreditSettings } from '../../../services/bookingChangesApi';
import { fetchInsightsSettings, saveInsightsSettings } from '../../../services/insightsApi';
import type { AdminTrip } from '../../../types/admin';
import type { InsightsConfig, LeadWeights } from '../../../types/insights';
import { Alert, Done, INSIGHT_INPUT, INSIGHT_LABEL, INSIGHT_PRIMARY } from './InsightParts';
import { RefundPolicyEditor } from './RefundPolicyEditor';
import { WaiverEditor } from './WaiverEditor';

type GetToken = () => Promise<string | null>;

const CHECKBOX =
  'mt-0.5 h-5 w-5 shrink-0 rounded border-admin-gray-300 text-admin-green-700 focus:ring-admin-green-600';

function Toggle({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="flex min-h-[44px] items-start gap-3 py-2 text-sm text-admin-gray-900">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className={CHECKBOX}
      />
      {label}
    </label>
  );
}

function useSave(getToken: GetToken) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const save = async (work: (token: string) => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const token = await getToken();
      if (!token) throw new Error(SESSION_EXPIRED);
      await work(token);
      setSaved(true);
    } catch (err) {
      setError(errorText(err, 'Unable to save.'));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, saved, save };
}

function CreditSettings({ getToken }: { getToken: GetToken }) {
  const { data, setData, error } = useAdminResource(getToken, fetchCreditSettings);
  const [enabled, setEnabled] = useState(false);
  const [months, setMonths] = useState('');
  const form = useSave(getToken);
  useEffect(() => {
    if (!data) return;
    setEnabled(data.enabled);
    setMonths(data.validMonths ? String(data.validMonths) : '');
  }, [data]);

  return (
    <section aria-labelledby="credit-settings-heading" className="studio-card flex flex-col gap-3">
      <h3 id="credit-settings-heading" className="font-semibold text-admin-gray-900">
        Travel credit
      </h3>
      <p className="text-sm text-admin-gray-600">
        Lets staff give a cancelled amount as credit for a later trek. The customer must agree to it
        instead of a refund.
      </p>
      {error && <Alert>{error}</Alert>}
      {form.error && <Alert>{form.error}</Alert>}
      {form.saved && <Done>Travel credit setting saved.</Done>}
      {data && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void form.save(async (token) =>
              setData(
                await saveCreditSettings(token, {
                  enabled,
                  validMonths: months ? Number(months) : null,
                }),
              ),
            );
          }}
          className="flex flex-col gap-3"
        >
          <Toggle label="Staff can give travel credit" checked={enabled} onChange={setEnabled} />
          <label className="flex max-w-xs flex-col gap-1">
            <span className={INSIGHT_LABEL}>Months a credit lasts</span>
            <input
              type="number"
              inputMode="numeric"
              min={1}
              max={60}
              required={enabled}
              value={months}
              onChange={(e) => setMonths(e.target.value)}
              className={INSIGHT_INPUT}
            />
          </label>
          <button type="submit" disabled={form.busy} className={`${INSIGHT_PRIMARY} sm:w-fit`}>
            {form.busy ? 'Saving…' : 'Save travel credit'}
          </button>
        </form>
      )}
    </section>
  );
}

type NumberKey = {
  [K in keyof InsightsConfig]: InsightsConfig[K] extends number ? K : never;
}[keyof InsightsConfig];

interface Group {
  title: string;
  toggle?: [
    'leadPriorityEnabled' | 'breakEvenAlertsEnabled' | 'demandAlertsEnabled' | 'waitlistExactFitFirst',
    string,
  ];
  fields: Array<[NumberKey, string, number, number]>;
}

const GROUPS: Group[] = [
  {
    title: 'Lead priority',
    toggle: ['leadPriorityEnabled', 'Show a priority on open leads'],
    fields: [
      ['leadHighFrom', 'High from (points)', 1, 100],
      ['leadMediumFrom', 'Medium from (points)', 0, 99],
    ],
  },
  {
    title: 'Break-even alerts',
    toggle: ['breakEvenAlertsEnabled', 'Warn when a departure would lose money'],
    fields: [['breakEvenAlertDays', 'Days before departure', 1, 120]],
  },
  {
    title: 'Demand alerts',
    toggle: ['demandAlertsEnabled', 'Warn about slow and fast departures'],
    fields: [
      ['slowAlertDays', 'Slow: days before departure', 1, 180],
      ['slowOccupancyPercent', 'Slow: less than this % full', 1, 100],
      ['fastSeatsPerWeek', 'Fast: seats in 7 days', 1, 500],
      ['minPastDepartures', 'Past departures needed for estimates', 3, 50],
    ],
  },
  {
    title: 'Follow-ups',
    toggle: ['waitlistExactFitFirst', 'Suggest waitlist groups that fit exactly before the queue'],
    fields: [
      ['quotationExpiryDays', 'Quotation expires within (days)', 1, 30],
      ['reviewRequestDays', 'Ask for reviews for (days)', 1, 90],
      ['inactiveCustomerMonths', 'Quiet customer after (months)', 1, 60],
      ['balanceReminderDays', 'Remind about payments due within (days)', 1, 60],
      ['rosterReminderDays', 'Ask for traveller details within (days of the trip)', 1, 90],
      ['departureUpdateDays', 'Send departure updates within (days)', 1, 14],
    ],
  },
  {
    title: 'Money checks',
    fields: [
      ['refundOldDays', 'Refund is old after (days)', 1, 90],
      ['duplicateBillDays', 'Same bill within (days)', 0, 60],
      ['duplicateExpenseDays', 'Same expense within (days)', 0, 60],
      ['receiptNeededAboveInr', 'Receipt needed above (₹)', 0, 10_000_000],
      ['costAboveUsualPercent', 'Cost above usual by (%)', 1, 500],
    ],
  },
];

const WEIGHTS: Array<[keyof LeadWeights, string]> = [
  ['followUp', 'Follow-up due'],
  ['departure', 'Departure is near'],
  ['stage', 'Stage'],
  ['groupSize', 'Group size'],
  ['interest', 'Trek and month chosen'],
  ['returning', 'Returning customer'],
];

function AlertSettings({ getToken }: { getToken: GetToken }) {
  const { data, setData, error } = useAdminResource(getToken, fetchInsightsSettings);
  const [draft, setDraft] = useState<InsightsConfig | null>(null);
  const form = useSave(getToken);
  useEffect(() => setDraft(data), [data]);
  const points = draft ? Object.values(draft.leadWeights).reduce((a, b) => a + b, 0) : 0;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!draft) return;
    void form.save(async (token) => setData(await saveInsightsSettings(token, draft)));
  };

  return (
    <section aria-labelledby="alert-settings-heading" className="studio-card flex flex-col gap-4">
      <div>
        <h3 id="alert-settings-heading" className="font-semibold text-admin-gray-900">
          Alerts and suggestions
        </h3>
        <p className="text-sm text-admin-gray-600">
          New alerts stay off until you switch them on. They only suggest; nobody is contacted and
          no price changes by itself.
        </p>
      </div>
      {error && <Alert>{error}</Alert>}
      {draft && (
        <form onSubmit={submit} className="flex flex-col gap-5">
          {GROUPS.map((group) => (
            <fieldset key={group.title} className="border-t border-admin-gray-100 pt-3">
              <legend className="pr-3 text-sm font-semibold text-admin-gray-900">
                {group.title}
              </legend>
              {group.toggle && (
                <Toggle
                  label={group.toggle[1]}
                  checked={draft[group.toggle[0]]}
                  onChange={(value) => setDraft({ ...draft, [group.toggle![0]]: value })}
                />
              )}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {group.fields.map(([key, label, min, max]) => (
                  <label key={key} className="flex flex-col gap-1">
                    <span className={INSIGHT_LABEL}>{label}</span>
                    <input
                      type="number"
                      inputMode="numeric"
                      required
                      min={min}
                      max={max}
                      value={draft[key]}
                      onChange={(e) => setDraft({ ...draft, [key]: e.target.valueAsNumber })}
                      className={INSIGHT_INPUT}
                    />
                  </label>
                ))}
              </div>
              {group.title === 'Lead priority' && (
                <div className="mt-3">
                  <p
                    className={`text-xs ${points === 100 ? 'text-admin-gray-500' : 'text-danger-ink'}`}
                  >
                    Most points for each part. They must add up to 100; now {points || 0}.
                  </p>
                  <div className="mt-2 grid grid-cols-2 gap-3 lg:grid-cols-3">
                    {WEIGHTS.map(([key, label]) => (
                      <label key={key} className="flex flex-col justify-end gap-1">
                        <span className={INSIGHT_LABEL}>{label}</span>
                        <input
                          type="number"
                          inputMode="numeric"
                          required
                          min={0}
                          max={100}
                          value={draft.leadWeights[key]}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              leadWeights: {
                                ...draft.leadWeights,
                                [key]: e.target.valueAsNumber,
                              },
                            })
                          }
                          className={INSIGHT_INPUT}
                        />
                      </label>
                    ))}
                  </div>
                </div>
              )}
            </fieldset>
          ))}
          {form.error && <Alert>{form.error}</Alert>}
          {form.saved && <Done>Alert settings saved.</Done>}
          <button
            type="submit"
            disabled={form.busy || points !== 100}
            className={`${INSIGHT_PRIMARY} sm:w-fit`}
          >
            {form.busy ? 'Saving…' : 'Save alerts'}
          </button>
        </form>
      )}
    </section>
  );
}

/** Policies and limits only the owner may change. */
export function BusinessRulesSection({
  getToken,
  trips,
}: {
  getToken: GetToken;
  trips: AdminTrip[];
}) {
  return (
    <div className="flex flex-col gap-5">
      <div>
        <h2 className="font-headline text-headline-sm text-admin-gray-900">Policies and alerts</h2>
        <p className="text-sm text-admin-gray-600">
          Refund rules, the waiver, travel credit and the limits behind every suggestion.
        </p>
      </div>
      <RefundPolicyEditor getToken={getToken} trips={trips} />
      <WaiverEditor getToken={getToken} />
      <CreditSettings getToken={getToken} />
      <AlertSettings getToken={getToken} />
    </div>
  );
}
