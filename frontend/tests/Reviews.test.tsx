import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminReviewsSection } from '../src/components/admin/AdminReviewsSection';
import { ReviewsSection } from '../src/components/landing/ReviewsSection';
import type { AdminReview } from '../src/types/admin';
import type { Review } from '../src/types/landing';
import { getAllowedTabs } from '../src/utils/adminRoles';
import { SECTION_COPY } from './fixtures/sectionCopy';

const PUBLIC_REVIEWS: Review[] = [
  {
    id: 'r1',
    authorName: 'Anjali R.',
    tripTitle: 'Netravathi Peak Trek',
    rating: 5,
    comment: 'Well-paced climb and a patient trek leader.',
    isVerified: true,
  },
  {
    id: 'r2',
    authorName: 'Rahul K.',
    tripTitle: '',
    rating: 4,
    comment: 'Great group, early start was worth it.',
    isVerified: false,
  },
];

const ADMIN_REVIEW: AdminReview = {
  id: 'r1',
  authorName: 'Anjali R.',
  tripTitle: 'Netravathi Peak Trek',
  rating: 5,
  comment: 'Well-paced climb and a patient trek leader.',
  isVerified: true,
  isActive: true,
  sortOrder: 1,
  createdAt: '2026-12-08T10:00:00Z',
  updatedAt: '2026-12-08T10:00:00Z',
};

const getToken = vi.fn(async () => 'token');

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function bodyOf(init?: RequestInit): Record<string, unknown> {
  return JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
}

afterEach(() => {
  vi.restoreAllMocks();
  getToken.mockClear();
});

describe('<ReviewsSection>', () => {
  it('renders reviews with accessible star ratings, average, and verified labels', () => {
    render(<ReviewsSection reviews={PUBLIC_REVIEWS} copy={SECTION_COPY} />);

    expect(screen.getByRole('heading', { name: 'Traveller Stories' })).toBeInTheDocument();
    expect(screen.getByText('4.5 / 5 average from 2 reviews')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Rated 5 out of 5' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Rated 4 out of 5' })).toBeInTheDocument();

    const items = screen.getAllByRole('listitem');
    expect(within(items[0]).getByText('Verified traveller')).toBeInTheDocument();
    expect(within(items[0]).getByText('Netravathi Peak Trek')).toBeInTheDocument();
    expect(within(items[1]).queryByText('Verified traveller')).toBeNull();
  });

  it('renders nothing when there are no reviews', () => {
    const { container } = render(<ReviewsSection reviews={[]} />);
    expect(container).toBeEmptyDOMElement();

    const { container: missing } = render(<ReviewsSection reviews={undefined} />);
    expect(missing).toBeEmptyDOMElement();
  });
});

describe('admin reviews role access', () => {
  it('exposes the reviews tab only to content managers and super admins', () => {
    expect(getAllowedTabs('content_manager')).toContain('reviews');
    expect(getAllowedTabs('super_admin')).toContain('reviews');
    expect(getAllowedTabs('operations_manager')).not.toContain('reviews');
    expect(getAllowedTabs('finance_manager')).not.toContain('reviews');
  });
});

describe('<AdminReviewsSection>', () => {
  it('shows the empty state and creates a trimmed review', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      if (init?.method === 'POST') {
        return jsonResponse({ ...ADMIN_REVIEW, id: 'new', ...bodyOf(init) }, 201);
      }
      return jsonResponse([]);
    });

    render(<AdminReviewsSection getToken={getToken} />);
    expect(await screen.findByText(/No reviews yet/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Add Review' }));
    fireEvent.change(screen.getByLabelText('Author Name'), { target: { value: '  Meera S. ' } });
    fireEvent.change(screen.getByLabelText('Rating'), { target: { value: '4' } });
    fireEvent.change(screen.getByLabelText(/Review Text/), {
      target: { value: ' Loved the campfire night. ' },
    });
    fireEvent.click(screen.getByLabelText('Verified traveller'));
    fireEvent.click(screen.getByRole('button', { name: 'Add Review' }));

    expect(await screen.findByRole('status')).toHaveTextContent('Review added.');
    const postCall = fetchSpy.mock.calls.find(([, init]) => init?.method === 'POST');
    expect(String(postCall?.[0])).toContain('/api/admin/reviews');
    expect(bodyOf(postCall?.[1])).toEqual({
      authorName: 'Meera S.',
      tripTitle: '',
      rating: 4,
      comment: 'Loved the campfire night.',
      isVerified: true,
      isActive: true,
      sortOrder: 1,
    });
    expect(screen.getByText('Meera S.')).toBeInTheDocument();
  });

  it('blocks saving without an author or review text', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse([]));
    render(<AdminReviewsSection getToken={getToken} />);
    await screen.findByText(/No reviews yet/);

    fireEvent.click(screen.getByRole('button', { name: 'Add Review' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add Review' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Author name is required.');

    fireEvent.change(screen.getByLabelText('Author Name'), { target: { value: 'Meera' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add Review' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Review text is required.');

    // Only the initial list load hit the API.
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('toggles visibility and deletes after confirmation', async () => {
    let current = { ...ADMIN_REVIEW };
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      if (init?.method === 'PATCH') {
        current = { ...current, ...bodyOf(init) };
        return jsonResponse(current);
      }
      if (init?.method === 'DELETE') return jsonResponse(null, 204);
      return jsonResponse([current]);
    });

    render(<AdminReviewsSection getToken={getToken} />);
    const toggle = await screen.findByRole('switch', {
      name: 'Show review by Anjali R. on homepage',
    });
    expect(toggle).toHaveAttribute('aria-checked', 'true');

    fireEvent.click(toggle);
    await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'false'));
    expect(screen.getByRole('status')).toHaveTextContent('Review is now hidden.');

    fireEvent.click(screen.getByRole('button', { name: 'Delete review by Anjali R.' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm delete review by Anjali R.' }));
    expect(await screen.findByText(/No reviews yet/)).toBeInTheDocument();
    expect(fetchSpy.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(true);
  });

  it('shows a retryable error when reviews fail to load', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonResponse({ error: { code: 'x', message: 'Boom' } }, 500))
      .mockResolvedValueOnce(jsonResponse([ADMIN_REVIEW]));

    render(<AdminReviewsSection getToken={getToken} />);
    const alert = await screen.findByRole('alert');
    fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }));

    expect(await screen.findByText('Anjali R.')).toBeInTheDocument();
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });
});
