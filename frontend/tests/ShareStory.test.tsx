import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminReviewsSection } from '../src/components/admin/AdminReviewsSection';
import { ReviewsSection } from '../src/components/landing/ReviewsSection';
import type { AdminReview } from '../src/types/admin';
import { isPendingApproval, matchesReviewFilter } from '../src/utils/reviewModeration';
import { validateStory } from '../src/utils/reviewSubmission';
import { SECTION_COPY } from './fixtures/sectionCopy';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const STORY = 'Snow, sunrise and the kindest trek leaders we have met.';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('validateStory', () => {
  const base = { authorName: 'Asha', tripTitle: '', rating: 5, comment: STORY, email: '' };

  it('accepts a complete story with or without email', () => {
    expect(validateStory(base)).toBeNull();
    expect(validateStory({ ...base, email: 'asha@example.com' })).toBeNull();
  });

  it.each([
    [{ authorName: ' ' }, 'authorName'],
    [{ rating: 0 }, 'rating'],
    [{ comment: 'Too short' }, 'comment'],
    [{ comment: 'x'.repeat(1001) }, 'comment'],
    [{ email: 'nope' }, 'email'],
  ])('flags invalid input %#', (overrides, field) => {
    expect(validateStory({ ...base, ...overrides })?.field).toBe(field);
  });
});

describe('Share Your Trek Story', () => {
  it('is offered even before any reviews exist', () => {
    render(<ReviewsSection reviews={[]} allowSubmissions copy={SECTION_COPY} />);
    expect(screen.getByText(/Be the first to share your story/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Share Your Trek Story' })).toBeInTheDocument();
  });

  it('validates, submits with an empty honeypot, and thanks the traveller', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse(
        { status: 'PENDING_APPROVAL', message: 'Thank you for sharing your story!' },
        202,
      ),
    );
    render(<ReviewsSection reviews={[]} allowSubmissions copy={SECTION_COPY} />);
    fireEvent.click(screen.getByRole('button', { name: 'Share Your Trek Story' }));

    const dialog = await screen.findByRole('dialog', { name: 'Share Your Trek Story' });
    expect(dialog).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText('Your Name')).toHaveFocus());

    fireEvent.click(screen.getByRole('button', { name: 'Submit Story' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Please enter your name.');
    expect(screen.getByLabelText('Your Name')).toHaveAttribute('aria-invalid', 'true');
    expect(fetchSpy).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Your Name'), { target: { value: ' Asha ' } });
    fireEvent.change(screen.getByLabelText('Trek (optional)'), {
      target: { value: 'Kedarkantha' },
    });
    fireEvent.click(screen.getByRole('radio', { name: '4 stars' }));
    fireEvent.change(screen.getByLabelText(/Your Story/), { target: { value: STORY } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit Story' }));

    expect(await screen.findByRole('status')).toHaveTextContent('Thank you for sharing');
    const [url, init] = fetchSpy.mock.calls[0];
    expect(String(url)).toContain('/api/public/reviews/submit');
    expect(JSON.parse(String(init?.body))).toEqual({
      authorName: 'Asha',
      tripTitle: 'Kedarkantha',
      rating: 4,
      comment: STORY,
      website: '',
    });

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('explains the rate limit', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse({}, 429));
    render(<ReviewsSection reviews={[]} allowSubmissions copy={SECTION_COPY} />);
    fireEvent.click(screen.getByRole('button', { name: 'Share Your Trek Story' }));
    fireEvent.change(await screen.findByLabelText('Your Name'), { target: { value: 'Asha' } });
    fireEvent.change(screen.getByLabelText(/Your Story/), { target: { value: STORY } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit Story' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/shared several stories recently/);
  });

  it('closes on Escape', async () => {
    render(<ReviewsSection reviews={[]} allowSubmissions copy={SECTION_COPY} />);
    fireEvent.click(screen.getByRole('button', { name: 'Share Your Trek Story' }));
    await screen.findByRole('dialog');
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
});

const BASE_REVIEW: AdminReview = {
  id: 'r-admin',
  authorName: 'Curated Author',
  tripTitle: '',
  rating: 5,
  comment: 'Great.',
  isVerified: false,
  isActive: true,
  sortOrder: 1,
  source: 'ADMIN',
  approvedAt: null,
  contactEmail: null,
  createdAt: '2026-12-01T10:00:00Z',
  updatedAt: '2026-12-01T10:00:00Z',
};

const PENDING: AdminReview = {
  ...BASE_REVIEW,
  id: 'r-pending',
  authorName: 'Asha Menon',
  isActive: false,
  source: 'CUSTOMER',
  contactEmail: 'asha@example.com',
  sortOrder: 1000,
};

const HIDDEN: AdminReview = { ...BASE_REVIEW, id: 'r-hidden', authorName: 'Old Story', isActive: false };

describe('review moderation helpers', () => {
  it('classifies pending, published and hidden reviews', () => {
    expect(isPendingApproval(PENDING)).toBe(true);
    expect(isPendingApproval({ ...PENDING, approvedAt: '2026-12-02T00:00:00Z' })).toBe(false);
    expect(matchesReviewFilter(PENDING, 'hidden')).toBe(false);
    expect(matchesReviewFilter(HIDDEN, 'hidden')).toBe(true);
    expect(matchesReviewFilter(BASE_REVIEW, 'published')).toBe(true);
  });
});

describe('<AdminReviewsSection> moderation', () => {
  it('filters pending stories and approves them', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      if (init?.method === 'PATCH') {
        return jsonResponse({ ...PENDING, isActive: true, approvedAt: '2026-12-09T10:00:00Z' });
      }
      return jsonResponse([BASE_REVIEW, PENDING, HIDDEN]);
    });

    render(<AdminReviewsSection getToken={async () => 'token'} />);
    expect(await screen.findByText('Pending Approval')).toBeInTheDocument();
    expect(screen.getByText('Submitted by asha@example.com')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Pending Approval (1)' }));
    expect(screen.getByText('Asha Menon')).toBeInTheDocument();
    expect(screen.queryByText('Curated Author')).not.toBeInTheDocument();
    expect(screen.queryByText('Old Story')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Approve and publish story by Asha Menon' }));
    expect(await screen.findByText('Approved the story from Asha Menon.')).toBeInTheDocument();
    const patch = fetchSpy.mock.calls.find(([, init]) => init?.method === 'PATCH');
    expect(String(patch?.[0])).toContain('/api/admin/reviews/r-pending');
    expect(JSON.parse(String(patch?.[1]?.body))).toEqual({ isActive: true });
    expect(screen.getByText('No reviews match this filter.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Hidden' }));
    expect(screen.getByText('Old Story')).toBeInTheDocument();
  });
});
