import type { AdminReview } from '../types/admin';

export type ReviewFilter = 'all' | 'pending' | 'published' | 'hidden';

export const REVIEW_FILTERS: { key: ReviewFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'pending', label: 'Pending Approval' },
  { key: 'published', label: 'Published' },
  { key: 'hidden', label: 'Hidden' },
];

/** A customer-submitted story that no admin has published yet. */
export function isPendingApproval(review: AdminReview): boolean {
  return review.source === 'CUSTOMER' && !review.approvedAt;
}

export function matchesReviewFilter(review: AdminReview, filter: ReviewFilter): boolean {
  switch (filter) {
    case 'pending':
      return isPendingApproval(review);
    case 'published':
      return review.isActive;
    case 'hidden':
      return !review.isActive && !isPendingApproval(review);
    default:
      return true;
  }
}
