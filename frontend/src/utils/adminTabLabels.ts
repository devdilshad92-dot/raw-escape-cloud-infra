import type { AdminTabKey } from './adminRoles';

/** Admin sub-navigation labels (interface text, not CMS content). */
export const ADMIN_TAB_LABELS: Record<AdminTabKey, string> = {
  overview: 'Overview & Health',
  offline: 'WhatsApp Desk',
  cms: 'Site CMS',
  gallery: 'Social Gallery',
  reviews: 'Reviews',
  faqs: 'FAQs',
  questions: 'Q&A',
  catalog: 'Trips & Itineraries',
  brochures: 'Brochure Studio',
  departures: 'Departures',
  batches: 'Batches & Capacity',
  bookings: 'All Bookings',
  promos: 'Promo Codes',
  waitlist: 'Waitlist',
  leads: 'Leads & Enquiries',
  money: 'Profit & Loss',
  media: 'Media Library',
  audit: 'Audit Logs',
  team: 'Team & Roles',
  tasks: 'Tasks',
};
