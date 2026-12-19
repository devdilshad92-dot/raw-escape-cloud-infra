import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminPagesSection } from '../src/components/admin/AdminPagesSection';
import { ContentBlockRenderer } from '../src/components/public/ContentBlockRenderer';
import type { AdminTrip } from '../src/types/admin';
import type { TripSummary } from '../src/types/landing';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('ContentBlockRenderer', () => {
  it('renders plain text blocks and only catalog trips in trip_cards', () => {
    const catalog: TripSummary[] = [
      {
        id: 't1',
        slug: 'netravathi-peak',
        title: 'Netravathi Peak',
        locationSummary: 'Western Ghats',
        durationLabel: '2D/1N',
        difficulty: 'Moderate',
        shortDescription: null,
        basePriceInr: 3500,
        priceFormatted: '₹3,500',
        originalPriceInr: null,
        originalPriceFormatted: null,
        coverImageUrl: 'https://example.com/netravathi.jpg',
        coverImageAlt: 'Netravathi summit',
        categories: [],
        upcomingBatchesCount: 2,
        nextBatchDate: '2026-12-25',
        isFeatured: true,
      },
    ];

    render(
      <MemoryRouter>
        <ContentBlockRenderer
          catalogTrips={catalog}
          blocks={[
            { type: 'heading', level: 2, text: 'Trail Guide' },
            { type: 'paragraph', text: 'Pack light and carry rain gear.' },
            { type: 'trip_cards', heading: 'Featured', tripSlugs: ['netravathi-peak', 'missing-trip'] },
          ]}
        />
      </MemoryRouter>,
    );

    expect(screen.getByRole('heading', { name: 'Trail Guide' })).toBeInTheDocument();
    expect(screen.getByText('Pack light and carry rain gear.')).toBeInTheDocument();
    expect(screen.getByText('Netravathi Peak')).toBeInTheDocument();
    expect(screen.queryByText('missing-trip')).not.toBeInTheDocument();
  });
});

const TRIPS = [
  { id: 't1', slug: 'wayanad', title: 'Wayanad', basePriceInr: 1000, isPublished: true },
  { id: 't2', slug: 'goa', title: 'Goa', basePriceInr: 2000, isPublished: false },
] as AdminTrip[];

describe('AdminPagesSection', () => {
  afterEach(() => vi.restoreAllMocks());

  it('creates a landing page with reordered blocks', async () => {
    let createdPayload: Record<string, unknown> | undefined;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/admin/pages') && init?.method === 'POST') {
        createdPayload = JSON.parse(String(init.body));
        return json({
          id: 'page-1',
          kind: 'LANDING',
          slug: 'winter-guide',
          title: 'Winter Guide',
          excerpt: null,
          coverImageUrl: null,
          coverImageAlt: null,
          blocks: [],
          seoTitle: null,
          seoDescription: null,
          seoImageUrl: null,
          seoNoindex: false,
          status: 'DRAFT',
          publishAt: null,
          authorAdminId: null,
          createdAt: '2026-12-01T00:00:00Z',
          updatedAt: '2026-12-01T00:00:00Z',
        }, 201);
      }
      if (url.includes('/api/admin/pages')) {
        return json([]);
      }
      return json({}, 404);
    });

    render(<AdminPagesSection getToken={async () => 'token'} canManageRedirects trips={TRIPS} />);

    fireEvent.click(await screen.findByRole('button', { name: /new landing page/i }));
    fireEvent.change(screen.getByLabelText(/^title$/i), { target: { value: 'Winter Guide' } });
    fireEvent.click(screen.getByRole('button', { name: /move block 2 up/i }));
    // An unfinished block is named instead of failing on the server.
    fireEvent.click(screen.getByRole('button', { name: /create page/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Block 1 is empty');
    expect(createdPayload).toBeUndefined();

    fireEvent.change(screen.getByLabelText('Block 1: paragraph text'), { target: { value: 'Intro' } });
    fireEvent.change(screen.getByLabelText('Block 2: heading text'), { target: { value: 'Kit' } });
    fireEvent.change(screen.getByLabelText('Block type to add'), { target: { value: 'trip_cards' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add block' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Wayanad' }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Goa \(draft/ }));
    fireEvent.click(screen.getByRole('button', { name: /create page/i }));

    await waitFor(() => expect(createdPayload).toBeDefined());
    expect(createdPayload).toMatchObject({
      kind: 'LANDING',
      slug: 'winter-guide',
      title: 'Winter Guide',
    });
    const sentBlocks = (createdPayload as { blocks: Array<{ type: string }> }).blocks;
    expect(sentBlocks[0].type).toBe('paragraph');
    expect(sentBlocks[1].type).toBe('heading');
    expect(sentBlocks[2]).toMatchObject({ type: 'trip_cards', tripSlugs: ['wayanad', 'goa'] });
  });

  it('shows a future page as scheduled, without a dead View link', async () => {
    const page = {
      id: 'p1', kind: 'ARTICLE', slug: 'later', title: 'Later', excerpt: null, coverImageUrl: null,
      coverImageAlt: null, blocks: [], seoTitle: null, seoDescription: null, seoImageUrl: null,
      seoNoindex: false, status: 'PUBLISHED', publishAt: '2099-01-01T00:00:00Z', authorAdminId: null,
      createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z',
    };
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => json([page]));
    render(<AdminPagesSection getToken={async () => 'token'} />);
    expect(await screen.findByText('Scheduled')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /view/i })).not.toBeInTheDocument();
  });
});
