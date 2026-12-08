import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminSiteSettingsSection } from '../src/components/admin/AdminSiteSettingsSection';
import { AdminSocialGallerySection } from '../src/components/admin/AdminSocialGallerySection';
import type { AdminSettingsRecord, AdminSocialGalleryItem } from '../src/types/admin';
import { getAllowedTabs, getRoleCapabilities } from '../src/utils/adminRoles';

const getToken = vi.fn(async () => 'content-token');

function makeItem(overrides: Partial<AdminSocialGalleryItem> = {}): AdminSocialGalleryItem {
  return {
    id: 'photo-1',
    imageUrl: 'https://cdn.example.com/social/ridge.jpg',
    imageAlt: 'Trekkers on the Netravathi ridge',
    caption: 'Netravathi #38',
    postUrl: 'https://instagram.com/p/abc',
    displayOrder: 1,
    isActive: true,
    createdAt: '2026-12-08T10:00:00Z',
    updatedAt: '2026-12-08T10:00:00Z',
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

type Handler = (url: string, init?: RequestInit) => Response | Promise<Response>;

function mockFetch(handler: Handler) {
  return vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async (input, init) => handler(String(input), init));
}

function bodyOf(init?: RequestInit): Record<string, unknown> {
  return JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
}

afterEach(() => {
  vi.restoreAllMocks();
  getToken.mockClear();
});

describe('admin role capabilities', () => {
  it('shows the gallery tab only to content managers and super admins', () => {
    expect(getAllowedTabs('content_manager')).toContain('gallery');
    expect(getAllowedTabs('super_admin')).toContain('gallery');
    expect(getAllowedTabs('operations_manager')).not.toContain('gallery');
    expect(getAllowedTabs('finance_manager')).not.toContain('gallery');
    expect(getRoleCapabilities('operations_manager').canManageSocialGallery).toBe(false);
  });
});

describe('AdminSocialGallerySection', () => {
  it('lists photos in sort order with thumbnails and visibility state', async () => {
    mockFetch(() =>
      jsonResponse([
        makeItem({ id: 'b', caption: 'Kedarkantha', displayOrder: 2, isActive: false }),
        makeItem({ id: 'a', caption: 'Netravathi', displayOrder: 1 }),
      ]),
    );

    render(<AdminSocialGallerySection getToken={getToken} />);

    const list = await screen.findByRole('list', { name: 'Gallery photos' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent('Netravathi');
    expect(rows[1]).toHaveTextContent('Kedarkantha');
    expect(within(rows[0]).getByRole('img')).toHaveAttribute(
      'alt',
      'Trekkers on the Netravathi ridge',
    );
    expect(screen.getByRole('switch', { name: /Show "Kedarkantha"/ })).toHaveAttribute(
      'aria-checked',
      'false',
    );
  });

  it('shows an empty state when there are no photos', async () => {
    mockFetch(() => jsonResponse([]));

    render(<AdminSocialGallerySection getToken={getToken} />);

    expect(await screen.findByText(/No gallery photos yet/)).toBeInTheDocument();
  });

  it('shows a load error and recovers on retry', async () => {
    let calls = 0;
    mockFetch(() => {
      calls += 1;
      return calls === 1 ? jsonResponse({}, 500) : jsonResponse([makeItem()]);
    });

    render(<AdminSocialGallerySection getToken={getToken} />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/Unable to load gallery photos/);
    fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }));

    expect(await screen.findByText('Netravathi #38')).toBeInTheDocument();
  });

  it('uploads a photo to S3 and creates a gallery item', async () => {
    const fetchSpy = mockFetch((url, init) => {
      if (url.endsWith('/api/admin/social-gallery') && !init?.method) return jsonResponse([]);
      if (url.endsWith('/api/admin/upload-url')) {
        expect(bodyOf(init).category).toBe('social_moment');
        return jsonResponse({
          uploadUrl: 'https://s3.example.com/presigned-put',
          objectKey: 'public/social_moment/abc.jpg',
          expiresInSeconds: 300,
          visibility: 'public',
          publicUrl: 'https://cdn.example.com/social/abc.jpg',
        });
      }
      if (url === 'https://s3.example.com/presigned-put') return new Response(null, { status: 200 });
      if (url.endsWith('/api/admin/social-gallery') && init?.method === 'POST') {
        return jsonResponse(makeItem({ id: 'new', ...bodyOf(init) }), 201);
      }
      throw new Error(`Unexpected request ${init?.method ?? 'GET'} ${url}`);
    });

    render(<AdminSocialGallerySection getToken={getToken} />);
    await screen.findByText(/No gallery photos yet/);

    fireEvent.click(screen.getByRole('button', { name: 'Add Photo' }));
    const form = screen.getByRole('form', { name: 'Add gallery photo' });
    const file = new File(['img'], 'ridge.jpg', { type: 'image/jpeg' });
    fireEvent.change(within(form).getByLabelText(/Upload Gallery Photo to S3/), {
      target: { files: [file] },
    });

    await waitFor(() =>
      expect(within(form).getByLabelText('Image URL')).toHaveValue(
        'https://cdn.example.com/social/abc.jpg',
      ),
    );
    fireEvent.change(within(form).getByLabelText('Alt Text'), {
      target: { value: 'Sunrise over the ridge' },
    });
    fireEvent.change(within(form).getByLabelText('Caption'), {
      target: { value: 'Sunrise' },
    });
    fireEvent.change(within(form).getByLabelText('Instagram Post URL'), {
      target: { value: 'https://instagram.com/p/sunrise' },
    });
    fireEvent.click(within(form).getByRole('button', { name: 'Add Photo' }));

    expect(await screen.findByText('Gallery photo added.')).toBeInTheDocument();
    expect(screen.getByText('Sunrise')).toBeInTheDocument();

    const createCall = fetchSpy.mock.calls.find(
      ([input, init]) => String(input).endsWith('/api/admin/social-gallery') && init?.method === 'POST',
    );
    expect(bodyOf(createCall?.[1])).toEqual({
      imageUrl: 'https://cdn.example.com/social/abc.jpg',
      imageAlt: 'Sunrise over the ridge',
      caption: 'Sunrise',
      postUrl: 'https://instagram.com/p/sunrise',
      displayOrder: 1,
      isActive: true,
    });
    expect(
      fetchSpy.mock.calls.find(([, init]) => init?.method === 'PUT')?.[1]?.headers,
    ).toMatchObject({ 'Content-Type': 'image/jpeg' });
  });

  it('rejects unsafe URLs before calling the API', async () => {
    const fetchSpy = mockFetch(() => jsonResponse([]));

    render(<AdminSocialGallerySection getToken={getToken} />);
    await screen.findByText(/No gallery photos yet/);
    fireEvent.click(screen.getByRole('button', { name: 'Add Photo' }));
    const form = screen.getByRole('form', { name: 'Add gallery photo' });

    fireEvent.change(within(form).getByLabelText('Image URL'), {
      target: { value: 'https://cdn.example.com/a.jpg' },
    });
    fireEvent.change(within(form).getByLabelText('Alt Text'), { target: { value: 'Alt' } });
    fireEvent.change(within(form).getByLabelText('Instagram Post URL'), {
      target: { value: 'javascript:alert(1)' },
    });
    fireEvent.submit(form);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Post URL must start with https://.',
    );
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('edits, hides, and deletes a photo after confirmation', async () => {
    let stored = makeItem();
    mockFetch((url, init) => {
      if (!init?.method) return jsonResponse([stored]);
      if (init.method === 'PATCH') {
        stored = { ...stored, ...bodyOf(init) };
        return jsonResponse(stored);
      }
      if (init.method === 'DELETE') return jsonResponse(null, 204);
      throw new Error(`Unexpected request ${init.method} ${url}`);
    });

    render(<AdminSocialGallerySection getToken={getToken} />);
    await screen.findByText('Netravathi #38');

    fireEvent.click(screen.getByRole('button', { name: 'Edit "Netravathi #38"' }));
    const form = screen.getByRole('form', { name: 'Edit gallery photo' });
    fireEvent.change(within(form).getByLabelText('Caption'), {
      target: { value: 'Netravathi Summit' },
    });
    fireEvent.click(within(form).getByRole('button', { name: 'Save Photo' }));
    expect(await screen.findByText('Netravathi Summit')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('switch', { name: /Show "Netravathi Summit"/ }));
    await waitFor(() =>
      expect(screen.getByRole('switch', { name: /Show "Netravathi Summit"/ })).toHaveAttribute(
        'aria-checked',
        'false',
      ),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Delete "Netravathi Summit"' }));
    expect(screen.getByText('Netravathi Summit')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm delete "Netravathi Summit"' }));

    expect(await screen.findByText(/No gallery photos yet/)).toBeInTheDocument();
  });
});

describe('AdminSiteSettingsSection social gallery copy', () => {
  const SETTINGS: AdminSettingsRecord = {
    id: 1,
    siteTitle: 'Raw Escape',
    tagline: '',
    logoUrl: null,
    footerSummary: '',
    whatsappUrl: null,
    contactEmail: null,
    contactPhone: null,
    socialLinks: [],
    announcementMessage: null,
    announcementCtaLabel: null,
    announcementCtaHref: null,
    announcementVisible: false,
    heroHeadline: null,
    heroSubheadline: null,
    heroImageUrl: null,
    heroImageAlt: null,
    heroCtaLabel: null,
    heroCtaHref: null,
    sectionsConfig: [],
    socialGallery: null,
    trustBadges: [],
    updatedAt: '2026-12-08T10:00:00Z',
  };

  it('saves heading, subtitle, and CTA as the gallery header', async () => {
    const fetchSpy = mockFetch((_url, init) => jsonResponse({ ...SETTINGS, ...bodyOf(init) }));
    const onSaved = vi.fn();

    render(<AdminSiteSettingsSection settings={SETTINGS} getToken={getToken} onSaved={onSaved} />);

    fireEvent.change(screen.getByLabelText('Gallery Heading'), {
      target: { value: '  Moments from Raw Escape ' },
    });
    fireEvent.change(screen.getByLabelText('Gallery CTA Label'), {
      target: { value: 'Follow us' },
    });
    fireEvent.change(screen.getByLabelText('Gallery CTA Link (https://, /path, or #anchor)'), {
      target: { value: 'https://instagram.com/rawescape.in' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Publish Changes' }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(bodyOf(fetchSpy.mock.calls[0][1]).socialGallery).toEqual({
      heading: 'Moments from Raw Escape',
      subtitle: '',
      ctaLabel: 'Follow us',
      ctaUrl: 'https://instagram.com/rawescape.in',
    });
  });

  it('blocks incomplete or unsafe gallery copy', async () => {
    const fetchSpy = mockFetch(() => jsonResponse(SETTINGS));

    render(<AdminSiteSettingsSection settings={SETTINGS} getToken={getToken} onSaved={vi.fn()} />);

    fireEvent.change(screen.getByLabelText('Gallery Subtitle'), {
      target: { value: 'Trail dispatches' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Publish Changes' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/heading is required/);

    fireEvent.change(screen.getByLabelText('Gallery Heading'), { target: { value: 'Moments' } });
    fireEvent.change(screen.getByLabelText('Gallery CTA Label'), { target: { value: 'Follow' } });
    fireEvent.change(screen.getByLabelText('Gallery CTA Link (https://, /path, or #anchor)'), {
      target: { value: 'http://instagram.com/rawescape.in' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Publish Changes' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/must be an https:\/\/ URL, a \/relative path, or a #anchor/);

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('saves null when all gallery copy is cleared', async () => {
    const fetchSpy = mockFetch(() => jsonResponse(SETTINGS));
    const withGallery: AdminSettingsRecord = {
      ...SETTINGS,
      socialGallery: { heading: 'Moments', subtitle: '', ctaLabel: '', ctaUrl: '' },
    };

    render(
      <AdminSiteSettingsSection settings={withGallery} getToken={getToken} onSaved={vi.fn()} />,
    );
    fireEvent.change(screen.getByLabelText('Gallery Heading'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Publish Changes' }));

    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    expect(bodyOf(fetchSpy.mock.calls[0][1]).socialGallery).toBeNull();
  });

  it.each(['/destinations', '#upcoming-treks-heading', 'https://instagram.com/rawescape.in'])(
    'accepts %s as the gallery CTA link',
    async (ctaUrl) => {
      const fetchSpy = mockFetch((_url, init) => jsonResponse({ ...SETTINGS, ...bodyOf(init) }));
      const onSaved = vi.fn();
      render(
        <AdminSiteSettingsSection settings={SETTINGS} getToken={getToken} onSaved={onSaved} />,
      );

      fireEvent.change(screen.getByLabelText('Gallery Heading'), { target: { value: 'Moments' } });
      fireEvent.change(screen.getByLabelText('Gallery CTA Label'), { target: { value: 'See more' } });
      fireEvent.change(screen.getByLabelText('Gallery CTA Link (https://, /path, or #anchor)'), {
        target: { value: ctaUrl },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Publish Changes' }));

      await waitFor(() => expect(onSaved).toHaveBeenCalled());
      expect((bodyOf(fetchSpy.mock.calls[0][1]).socialGallery as { ctaUrl: string }).ctaUrl).toBe(
        ctaUrl,
      );
    },
  );
});
