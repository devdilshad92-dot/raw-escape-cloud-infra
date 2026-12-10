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

/** Page headings shown in the admin top bar under the section eyebrow. */
export const ADMIN_TAB_TITLES: Record<AdminTabKey, string> = {
  overview: 'Operations & CMS Console',
  offline: 'WhatsApp & Walk-in Booking Desk',
  cms: 'Storefront Settings & Landing Builder',
  gallery: 'Social Gallery Moments',
  reviews: 'Traveller Reviews & Moderation',
  faqs: 'FAQ Manager',
  questions: 'Expedition Q&A Inbox',
  catalog: 'Categories, Destinations & Itineraries',
  batches: 'Batch & Seat Capacity Management',
  bookings: 'Bookings, Payments & Refunds',
  promos: 'Promo Codes & Discounts',
  waitlist: 'Batch Waitlist',
  leads: 'Leads & Enquiries Pipeline',
  media: 'S3 Media Library Upload',
  audit: 'Audit Trail',
};
