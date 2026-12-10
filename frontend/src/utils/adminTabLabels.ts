import type { AdminTabKey } from './adminRoles';

/** Admin navigation labels (interface text, not CMS content). */
export const ADMIN_TAB_LABELS: Record<AdminTabKey, string> = {
  overview: 'Overview & Health',
  offline: 'Offline Booking',
  cms: 'Site & Hero CMS',
  gallery: 'Social Gallery',
  reviews: 'Traveller Reviews',
  faqs: 'FAQs',
  questions: 'Expedition Q&A',
  catalog: 'Categories & Trips',
  batches: 'Batches & Capacity',
  bookings: 'Bookings & Refunds',
  promos: 'Promo Codes',
  waitlist: 'Waitlist',
  leads: 'Leads & Enquiries',
  media: 'S3 Media Upload',
  audit: 'Audit Logs',
};
