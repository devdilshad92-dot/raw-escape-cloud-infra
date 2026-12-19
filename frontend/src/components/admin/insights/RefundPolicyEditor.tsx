import { useState, type FormEvent } from 'react';
import { errorText, SESSION_EXPIRED, useAdminResource } from '../../../hooks/useAdminResource';
import {
  fetchPolicies,
  publishPolicy,
  retirePolicy,
  savePolicyDraft,
} from '../../../services/bookingChangesApi';
import type { AdminTrip } from '../../../types/admin';
import type { CancellationPolicy } from '../../../types/bookingChanges';
import { formatIsoDate, todayIst } from '../../../utils/batchLifecycle';
import { describeTiers } from '../../../utils/refundRules';
import {
  Alert,
  Badge,
  Done,
  Empty,
  INSIGHT_BTN,
  INSIGHT_INPUT,
  INSIGHT_LABEL,
  INSIGHT_PRIMARY,
} from './InsightParts';

interface DraftState {
  id: string | null;
  name: string;
  tripId: string;
  tiers: Array<{ days: string; percent: string }>;
  operator: string;
  weather: string;
  noShow: string;
}

// Percentages start blank: they are a business decision, so the form never suggests one.
const EMPTY: DraftState = {
  id: null,
  name: '',
  tripId: '',
  tiers: [{ days: '0', percent: '' }],
  operator: '',
  weather: '',
  noShow: '',
};

function toDraft(policy: CancellationPolicy, keepId: boolean): DraftState {
  return {
    id: keepId ? policy.id : null,
    name: keepId ? policy.name : `${policy.name} (new version)`.slice(0, 120),
    tripId: policy.tripId ?? '',
    tiers: policy.rules.tiers.map((t) => ({
      days: String(t.minDaysBefore),
      percent: String(t.refundPercent),
    })),
    operator: String(policy.rules.operatorRefundPercent),
    weather: String(policy.rules.weatherRefundPercent),
    noShow: String(policy.rules.noShowRefundPercent),
  };
}

function NumberField({
  label,
  value,
  onChange,
  max = 100,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  max?: number;
}) {
  return (
    <label className="flex min-w-0 flex-col gap-1">
      <span className={INSIGHT_LABEL}>{label}</span>
      <input
        type="number"
        inputMode="numeric"
        required
        min={0}
        max={max}
        step={1}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={INSIGHT_INPUT}
      />
    </label>
  );
}

export function RefundPolicyEditor({
  getToken,
  trips,
}: {
  getToken: () => Promise<string | null>;
  trips: AdminTrip[];
}) {
  const { data, error, isLoading, reload } = useAdminResource(getToken, fetchPolicies);
  const [draft, setDraft] = useState<DraftState | null>(null);
  const [publishing, setPublishing] = useState<string | null>(null);
  const [retiring, setRetiring] = useState<string | null>(null);
  const [startsOn, setStartsOn] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const run = async (work: (token: string) => Promise<unknown>, done: string) => {
    if (busy) return;
    setBusy(true);
    setActionError(null);
    setMessage(null);
    try {
      const token = await getToken();
      if (!token) throw new Error(SESSION_EXPIRED);
      await work(token);
      setMessage(done);
      setDraft(null);
      setPublishing(null);
      setRetiring(null);
      await reload();
    } catch (err) {
      setActionError(errorText(err, 'Unable to save the policy.'));
    } finally {
      setBusy(false);
    }
  };

  const save = (event: FormEvent) => {
    event.preventDefault();
    if (!draft) return;
    void run(
      (token) =>
        savePolicyDraft(
          token,
          {
            name: draft.name.trim(),
            tripId: draft.tripId || null,
            rules: {
              tiers: draft.tiers.map((t) => ({
                minDaysBefore: Number(t.days),
                refundPercent: Number(t.percent),
              })),
              operatorRefundPercent: Number(draft.operator),
              weatherRefundPercent: Number(draft.weather),
              noShowRefundPercent: Number(draft.noShow),
            },
          },
          draft.id,
        ),
      'Draft saved. Customers do not see it until you publish it.',
    );
  };

  const setTier = (index: number, change: Partial<DraftState['tiers'][number]>) =>
    setDraft((d) =>
      d && { ...d, tiers: d.tiers.map((t, i) => (i === index ? { ...t, ...change } : t)) },
    );
  const tripTitle = (id: string | null) =>
    id ? (trips.find((t) => t.id === id)?.title ?? 'One trek') : 'All treks';

  return (
    <section aria-labelledby="refund-policy-heading" className="studio-card flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h3 id="refund-policy-heading" className="font-semibold text-admin-gray-900">
          Refund policy
        </h3>
        <p className="text-sm text-admin-gray-600">
          Customers accept the published policy when they book. Each booking keeps the rules it was
          made under, even if you publish new ones later.
        </p>
      </div>
      {error && <Alert>{error}</Alert>}
      {actionError && <Alert>{actionError}</Alert>}
      {message && <Done>{message}</Done>}
      {isLoading && !data && <p className="text-sm text-admin-gray-500">Loading policies…</p>}
      {data && !data.some((p) => p.inForce) && (
        <Empty>
          No policy is in force. Staff enter the charge by hand for every cancellation.
        </Empty>
      )}
      <ul className="flex flex-col gap-3">
        {data?.map((policy) => (
          <li key={policy.id} className="rounded-2xl border border-admin-gray-200 p-4">
            <div className="flex flex-wrap items-center gap-2">
              <p className="min-w-0 flex-1 basis-40 break-words font-semibold text-admin-gray-900">
                {policy.name}
              </p>
              <Badge tone={policy.inForce ? 'good' : 'plain'}>
                {policy.inForce ? 'In force' : policy.status}
              </Badge>
            </div>
            <p className="text-xs text-admin-gray-500">
              {tripTitle(policy.tripId)}
              {policy.effectiveFrom ? ` · from ${formatIsoDate(policy.effectiveFrom)}` : ''}
            </p>
            <ul className="mt-2 space-y-0.5 text-sm text-admin-gray-700">
              {describeTiers(policy.rules).map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
            <div className="mt-3 flex flex-wrap gap-2">
              {policy.status === 'DRAFT' ? (
                <>
                  <button
                    type="button"
                    aria-label={`Edit ${policy.name}`}
                    onClick={() => setDraft(toDraft(policy, true))}
                    className={INSIGHT_BTN}
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    aria-label={`Publish ${policy.name}`}
                    onClick={() => {
                      setPublishing(policy.id);
                      setStartsOn(todayIst());
                    }}
                    className={INSIGHT_BTN}
                  >
                    Publish…
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  aria-label={`New version of ${policy.name}`}
                  onClick={() => setDraft(toDraft(policy, false))}
                  className={INSIGHT_BTN}
                >
                  New version
                </button>
              )}
              {policy.status === 'PUBLISHED' && (
                <button
                  type="button"
                  aria-label={`Retire ${policy.name}`}
                  onClick={() => setRetiring(policy.id)}
                  className={INSIGHT_BTN}
                >
                  Retire…
                </button>
              )}
            </div>
            {publishing === policy.id && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void run(
                    (token) => publishPolicy(token, policy.id, startsOn),
                    'Policy published.',
                  );
                }}
                className="mt-3 flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3"
              >
                <p className="text-sm text-amber-900">
                  From this date customers must accept these rules to book, and refunds follow them.
                  A published policy cannot be edited.
                </p>
                <label className="flex flex-col gap-1">
                  <span className={INSIGHT_LABEL}>Starts on</span>
                  <input
                    type="date"
                    required
                    min={todayIst()}
                    value={startsOn}
                    onChange={(e) => setStartsOn(e.target.value)}
                    className={INSIGHT_INPUT}
                  />
                </label>
                <div className="flex flex-wrap gap-2">
                  <button type="submit" disabled={busy} className={INSIGHT_PRIMARY}>
                    Publish this policy
                  </button>
                  <button
                    type="button"
                    onClick={() => setPublishing(null)}
                    className={INSIGHT_BTN}
                  >
                    Not yet
                  </button>
                </div>
              </form>
            )}
            {retiring === policy.id && (
              <div className="mt-3 flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3">
                <p className="text-sm text-amber-900">
                  New bookings stop using this policy. Existing bookings keep it.
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void run((token) => retirePolicy(token, policy.id), 'Policy retired.')
                    }
                    className={INSIGHT_PRIMARY}
                  >
                    Retire this policy
                  </button>
                  <button type="button" onClick={() => setRetiring(null)} className={INSIGHT_BTN}>
                    Keep it
                  </button>
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
      {!draft ? (
        <button
          type="button"
          onClick={() => setDraft(EMPTY)}
          className={`${INSIGHT_BTN} w-full sm:w-fit`}
        >
          Write a policy draft
        </button>
      ) : (
        <form
          onSubmit={save}
          aria-label="Refund policy draft"
          className="flex flex-col gap-4 rounded-2xl border border-admin-gray-200 bg-admin-gray-50 p-4"
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1">
              <span className={INSIGHT_LABEL}>Policy name</span>
              <input
                required
                minLength={3}
                maxLength={120}
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                className={INSIGHT_INPUT}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className={INSIGHT_LABEL}>Applies to</span>
              <select
                value={draft.tripId}
                onChange={(e) => setDraft({ ...draft, tripId: e.target.value })}
                className={INSIGHT_INPUT}
              >
                <option value="">All treks</option>
                {trips.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <fieldset className="flex flex-col gap-3">
            <legend className="mb-2 text-sm font-semibold text-admin-gray-900">
              When the customer cancels
            </legend>
            {draft.tiers.map((tier, i) => (
              <div key={i} className="grid grid-cols-2 items-end gap-2 sm:grid-cols-[1fr_1fr_auto]">
                <NumberField
                  label="Days before, or more"
                  max={365}
                  value={tier.days}
                  onChange={(days) => setTier(i, { days })}
                />
                <NumberField
                  label="Refund %"
                  value={tier.percent}
                  onChange={(percent) => setTier(i, { percent })}
                />
                <button
                  type="button"
                  disabled={draft.tiers.length === 1}
                  aria-label={`Remove rule ${i + 1}`}
                  onClick={() =>
                    setDraft({ ...draft, tiers: draft.tiers.filter((_, n) => n !== i) })
                  }
                  className={`${INSIGHT_BTN} col-span-2 sm:col-span-1`}
                >
                  Remove
                </button>
              </div>
            ))}
            {draft.tiers.length < 12 && (
              <button
                type="button"
                onClick={() =>
                  setDraft({ ...draft, tiers: [...draft.tiers, { days: '', percent: '' }] })
                }
                className={INSIGHT_BTN}
              >
                Add a rule
              </button>
            )}
            <p className="text-xs text-admin-gray-500">
              Keep one rule for 0 days. It covers the last days before the trek.
            </p>
          </fieldset>
          <fieldset className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <legend className="mb-2 text-sm font-semibold text-admin-gray-900">
              Refund % in other cases
            </legend>
            <NumberField
              label="We cancel"
              value={draft.operator}
              onChange={(operator) => setDraft({ ...draft, operator })}
            />
            <NumberField
              label="Weather"
              value={draft.weather}
              onChange={(weather) => setDraft({ ...draft, weather })}
            />
            <NumberField
              label="No-show"
              value={draft.noShow}
              onChange={(noShow) => setDraft({ ...draft, noShow })}
            />
          </fieldset>
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={busy} className={INSIGHT_PRIMARY}>
              {busy ? 'Saving…' : 'Save draft'}
            </button>
            <button type="button" onClick={() => setDraft(null)} className={INSIGHT_BTN}>
              Discard
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
