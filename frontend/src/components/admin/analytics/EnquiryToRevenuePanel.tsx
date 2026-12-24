import type { AnalyticsAttribution } from '../../../types/analyticsAutomation';
import { formatPaiseInr, humanSourceLabel } from '../../../utils/analyticsLabels';

/** How enquiries from each first-contact channel became quotations, bookings and money. */
export function EnquiryToRevenuePanel({ data }: { data: AnalyticsAttribution }) {
  const hasUnknown = data.unknownBookings > 0 || Boolean(data.unknownNetCollectionsPaise);
  return (
    <section className="studio-card flex flex-col gap-3" aria-labelledby="enquiry-to-revenue">
      <div>
        <h3 id="enquiry-to-revenue" className="font-headline text-lg text-admin-gray-900">
          From enquiry to money received
        </h3>
        <p className="text-sm text-admin-gray-600">
          Enquiries from these dates, by where the customer first contacted you.
        </p>
      </div>
      {data.rows.length === 0 ? (
        <p className="text-sm text-admin-gray-500">No enquiries in this range.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-admin-gray-200">
          {data.rows.map((row) => {
            const steps: Array<[string, string | number]> = [
              ['Enquiries', row.enquiries],
              ['Opened brochure', row.brochureOpened],
              ['Quoted', row.quoted],
              ['Opened quote', row.quoteOpened],
              ['Accepted quote', row.quoteAccepted],
              ['Booked', row.booked],
              ['Seats', row.seats],
            ];
            return (
              <li
                key={row.source}
                aria-label={humanSourceLabel(row.source)}
                className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span className="font-semibold text-admin-gray-900">
                    {humanSourceLabel(row.source)}
                    <span className="ml-2 text-xs font-normal text-admin-gray-600">
                      {row.people} {row.people === 1 ? 'phone number' : 'phone numbers'}
                    </span>
                  </span>
                  {row.netCollectionsPaise !== null && (
                    <span className="font-semibold tabular-nums text-admin-gray-900">
                      {formatPaiseInr(row.netCollectionsPaise)} received
                    </span>
                  )}
                </div>
                <dl className="grid grid-cols-3 gap-x-3 gap-y-2 sm:grid-cols-4 lg:grid-cols-7">
                  {steps.map(([label, value]) => (
                    <div key={label} className="flex flex-col">
                      <dt className="text-xs text-admin-gray-600">{label}</dt>
                      <dd className="text-base font-semibold tabular-nums text-admin-gray-900">
                        {value}
                      </dd>
                    </div>
                  ))}
                </dl>
              </li>
            );
          })}
        </ul>
      )}
      {hasUnknown && (
        <p className="rounded-xl bg-admin-gray-100 px-3 py-2 text-sm text-admin-gray-800">
          <strong>Unknown origin:</strong> {data.unknownBookings}{' '}
          {data.unknownBookings === 1 ? 'booking' : 'bookings'} ({data.unknownSeats} seats
          {data.unknownNetCollectionsPaise !== null &&
            `, ${formatPaiseInr(data.unknownNetCollectionsPaise)} received`}
          ) had no enquiry recorded.
        </p>
      )}
      <p className="text-xs text-admin-gray-600">
        A booking counts when it was made within {data.windowDays} days of its enquiry. Each enquiry
        counts once per step. Money received is captured payments minus completed refunds.{' '}
        {data.brochureDownloads.toLocaleString('en-IN')} brochure{' '}
        {data.brochureDownloads === 1 ? 'download' : 'downloads'} from the website in these dates.
        Those are anonymous, so only private brochure links count as opened.
      </p>
    </section>
  );
}
