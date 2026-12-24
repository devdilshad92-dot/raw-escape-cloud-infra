import { useAdminResource } from '../../../hooks/useAdminResource';
import { fetchFollowUps, fetchWaitlistMatches } from '../../../services/insightsApi';
import type { FollowUpItem } from '../../../types/insights';
import type { MessageTemplateKind } from '../../../types/loyaltyMessaging';
import { formatDateTimeIst, formatIsoDate } from '../../../utils/batchLifecycle';
import { MessageTemplatePicker } from '../messaging/MessageTemplatePicker';
import { Alert, Badge, Empty, InsightSection, MessageDraft } from './InsightParts';

const KINDS: Array<{ kind: FollowUpItem['kind']; title: string }> = [
  { kind: 'BALANCE_REMINDER', title: 'Payments due' },
  { kind: 'ROSTER_REMINDER', title: 'Traveller details missing' },
  { kind: 'DEPARTURE_UPDATE', title: 'Leaving soon' },
  { kind: 'ABANDONED_CHECKOUT', title: 'Started booking, did not pay' },
  { kind: 'QUOTE_EXPIRING', title: 'Quotations about to expire' },
  { kind: 'REVIEW_REQUEST', title: 'Ask for a review' },
  { kind: 'INACTIVE_CUSTOMER', title: 'Have not travelled for a while' },
];

// Which saved templates fit each follow-up.
const TEMPLATE_KIND: Partial<Record<FollowUpItem['kind'], MessageTemplateKind>> = {
  BALANCE_REMINDER: 'BALANCE',
  ROSTER_REMINDER: 'BOOKING',
  DEPARTURE_UPDATE: 'DEPARTURE',
};

const CALL =
  'inline-flex min-h-[44px] items-center justify-center rounded-xl border border-admin-gray-200 bg-white px-3 text-sm font-semibold text-admin-gray-800 hover:bg-admin-gray-50';

/** WhatsApp only with consent; otherwise a call. Logged follow-ups go through the template picker. */
function FollowUpAction({
  item,
  getToken,
}: {
  item: FollowUpItem;
  getToken: () => Promise<string | null>;
}) {
  if (item.canWhatsapp === false) {
    return item.phone ? (
      <a href={`tel:${item.phone}`} className={CALL} aria-label={`Call ${item.name}`}>
        Call
      </a>
    ) : null;
  }
  // The message log needs to know who it is for; without a link, offer the plain draft.
  if (!item.phone || !(item.bookingId || item.customerId || item.leadId)) {
    return <MessageDraft phone={item.phone} text={item.message} label={item.name} />;
  }
  return (
    <MessageTemplatePicker
      phone={item.phone}
      recipientLabel={item.name}
      vars={item.templateVars ?? {}}
      kind={TEMPLATE_KIND[item.kind] ?? 'FOLLOW_UP'}
      bookingId={item.bookingId ?? null}
      customerId={item.bookingId || item.leadId ? null : (item.customerId ?? null)}
      leadId={item.bookingId ? null : (item.leadId ?? null)}
      purpose={item.kind}
      suggestion={item.message}
      getToken={getToken}
    />
  );
}

const CARD =
  'flex flex-col gap-3 rounded-2xl border border-admin-gray-200 bg-white p-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between';

export function FollowUpsSection({ getToken }: { getToken: () => Promise<string | null> }) {
  const people = useAdminResource(getToken, fetchFollowUps);
  const waiting = useAdminResource(getToken, fetchWaitlistMatches);
  const nothing = people.data?.length === 0 && waiting.data?.length === 0;

  return (
    <InsightSection
      title="Follow-ups"
      description="People worth a message today. You can change every message, and nothing is sent until you send it."
      isLoading={people.isLoading || waiting.isLoading}
      hasData={people.data !== null || waiting.data !== null}
      error={people.error}
      onRefresh={() => {
        void people.reload();
        void waiting.reload();
      }}
    >
      {waiting.error && <Alert>{waiting.error}</Alert>}
      {nothing && <Empty>Nobody needs a follow-up right now.</Empty>}
      {(waiting.data?.length ?? 0) > 0 && (
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold text-admin-gray-900">Seats free for the waitlist</h3>
          <ul className="flex flex-col gap-2">
            {waiting.data?.map((row) => (
              <li key={row.entryId} className={CARD}>
                <div className="min-w-0 sm:max-w-[60%]">
                  <p className="flex flex-wrap items-center gap-2 font-semibold text-admin-gray-900">
                    {row.name}
                    {row.exactFit && <Badge tone="good">Exact fit</Badge>}
                    {row.alreadyNotified && <Badge tone="plain">Already told</Badge>}
                  </p>
                  <p className="text-sm text-admin-gray-600">
                    {row.tripTitle} · {formatIsoDate(row.startDate)}
                  </p>
                  <p className="text-sm text-admin-gray-600">{row.reason}</p>
                </div>
                <MessageDraft phone={row.phone} text={row.message} label={row.name} />
              </li>
            ))}
          </ul>
        </div>
      )}
      {KINDS.map(({ kind, title }) => {
        const rows = (people.data ?? []).filter((item) => item.kind === kind);
        if (rows.length === 0) return null;
        return (
          <div key={kind} className="flex flex-col gap-2">
            <h3 className="text-sm font-semibold text-admin-gray-900">
              {title} ({rows.length})
            </h3>
            <ul className="flex flex-col gap-2">
              {rows.map((item) => (
                <li key={item.key} className={CARD}>
                  <div className="min-w-0 sm:max-w-[60%]">
                    <p className="flex flex-wrap items-center gap-2 font-semibold text-admin-gray-900">
                      {item.name}
                      {item.canWhatsapp === false && <Badge tone="plain">No WhatsApp consent</Badge>}
                      {item.lastMessagedAt && (
                        <Badge tone="plain">
                          Messaged {formatDateTimeIst(item.lastMessagedAt)}
                        </Badge>
                      )}
                    </p>
                    <p className="text-sm text-admin-gray-600">{item.detail}</p>
                    {item.consentNote && (
                      <p className="text-sm text-admin-gray-600">{item.consentNote}</p>
                    )}
                  </div>
                  <FollowUpAction item={item} getToken={getToken} />
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </InsightSection>
  );
}
