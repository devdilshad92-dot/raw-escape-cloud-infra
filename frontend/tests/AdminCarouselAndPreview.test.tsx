import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminHeroLivePreview } from '../src/components/admin/AdminHeroLivePreview';
import { AdminSiteSettingsSection } from '../src/components/admin/AdminSiteSettingsSection';
import { CarouselImageUploader } from '../src/components/admin/CarouselImageUploader';
import { carouselFileError } from '../src/utils/carouselImage';
import { updateAdminSettings, uploadCarouselImage } from '../src/services/adminCmsApi';
import type { AdminSettingsPayload, AdminSettingsRecord } from '../src/types/admin';

vi.mock('../src/services/adminCmsApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/services/adminCmsApi')>()),
  uploadCarouselImage: vi.fn(),
  updateAdminSettings: vi.fn(),
}));

const getToken = () => Promise.resolve('tok');

function photo(name: string, type = 'image/jpeg', size = 1024): File {
  const file = new File(['x'], name, { type });
  Object.defineProperty(file, 'size', { value: size });
  return file;
}

const RECORD: AdminSettingsRecord = {
  id: 1,
  siteTitle: 'Raw Escape',
  tagline: 'Tours',
  logoUrl: null,
  footerSummary: 'Footer',
  whatsappUrl: null,
  contactEmail: null,
  contactPhone: null,
  socialLinks: [],
  announcementMessage: null,
  announcementCtaLabel: 'View',
  announcementCtaHref: '#upcoming-treks-heading',
  announcementVisible: false,
  heroHeadline: 'Walk above the clouds',
  heroSubheadline: 'Small-batch treks',
  heroImageUrl: 'https://cdn.example.com/hero.jpg',
  heroImageAlt: 'Ridge at dawn',
  heroCtaLabel: 'Explore Treks',
  heroCtaHref: '/destinations',
  sectionsConfig: [{ key: 'hero', visible: true, order: 1 }],
  socialGallery: null,
  trustBadges: [],
  heroSlides: [],
  heroAutoplayMs: 5000,
  leadPopupEnabled: false,
  leadPopupDelaySeconds: 12,
  leadPopupBadge: 'Concierge',
  leadPopupTitle: 'Plan with a specialist',
  leadPopupSubtitle: 'Reply within the hour.',
  leadPopupCtaLabel: 'Call me back',
  enquiryPage: {
    heading: 'Tell us about your trek',
    subtitle: 'Two minutes.',
    submitLabel: 'Unlock',
    successHeading: 'Done',
    successMessage: 'We will message you.',
    brochureCtaLabel: 'Brochure',
    whatsappCtaLabel: 'WhatsApp',
    whatsappMessage: 'Hi {name}, {trip}',
  },
  enableGoogleSheetsSync: true,
  googleSheetsWebhookUrl: 'https://script.google.com/macros/s/abc/exec',
  socialWebhookSecretSet: true,
  updatedAt: '2026-12-10T10:00:00Z',
};

afterEach(() => vi.clearAllMocks());

describe('CarouselImageUploader', () => {
  it('rejects unsupported and oversized files before uploading', () => {
    expect(carouselFileError(photo('a.gif', 'image/gif'))).toMatch(/JPEG, PNG, WebP or AVIF/);
    expect(carouselFileError(photo('a.jpg', 'image/jpeg', 11 * 1024 * 1024))).toMatch(/10 MB/);
    expect(carouselFileError(photo('a.avif', 'image/avif'))).toBeNull();
  });

  it('uploads dropped photos in order and reports invalid ones', async () => {
    vi.mocked(uploadCarouselImage).mockImplementation(async (_token, file) => ({
      url: `/media/carousel/${file.name}.webp`,
      width: 1920,
      height: 1280,
      sizeBytes: 2048,
    }));
    const onUploaded = vi.fn();
    render(<CarouselImageUploader label="Add photos" getToken={getToken} onUploaded={onUploaded} multiple />);

    await act(async () => {
      fireEvent.drop(screen.getByTestId('carousel-dropzone'), {
        dataTransfer: { files: [photo('one.jpg'), photo('bad.gif', 'image/gif'), photo('two.png', 'image/png')] },
      });
    });

    expect(onUploaded.mock.calls.map(([image]) => image.url)).toEqual([
      '/media/carousel/one.jpg.webp',
      '/media/carousel/two.png.webp',
    ]);
    expect(screen.getByRole('alert')).toHaveTextContent('bad.gif');
    expect(screen.getByRole('status')).toHaveTextContent('2 photos uploaded');
  });
});

describe('AdminHeroLivePreview', () => {
  it('renders the unsaved hero inside a 390px phone frame and switches to desktop', async () => {
    render(
      <MemoryRouter>
        <AdminHeroLivePreview draft={RECORD as AdminSettingsPayload} />
      </MemoryRouter>,
    );
    const frame = screen.getByTitle('Hero preview, Mobile 390px') as HTMLIFrameElement;
    expect(frame.style.width).toBe('390px');
    await waitFor(() =>
      expect(
        within(frame.contentDocument!.body).getByRole('heading', { name: 'Walk above the clouds' }),
      ).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByRole('button', { name: /Desktop/ }));
    expect(screen.getByTitle('Hero preview, Desktop').style.width).toBe('100%');
  });
});

describe('Lead & Sheets settings in Site CMS', () => {
  it('round-trips lead settings and keeps the stored webhook secret unless changed', async () => {
    vi.mocked(updateAdminSettings).mockResolvedValue(RECORD);
    render(
      <MemoryRouter>
        <AdminSiteSettingsSection settings={RECORD} getToken={getToken} onSaved={vi.fn()} />
      </MemoryRouter>,
    );
    const fieldset = screen.getByTestId('lead-settings-fieldset');
    fireEvent.change(within(fieldset).getByLabelText('Popup title'), {
      target: { value: '  Talk to a trek lead  ' },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Publish Changes' }));
    });

    const payload = vi.mocked(updateAdminSettings).mock.calls[0][1];
    expect(payload).toMatchObject({
      leadPopupEnabled: false,
      leadPopupDelaySeconds: 12,
      leadPopupTitle: 'Talk to a trek lead',
      enableGoogleSheetsSync: true,
      googleSheetsWebhookUrl: 'https://script.google.com/macros/s/abc/exec',
      enquiryPage: RECORD.enquiryPage,
    });
    expect(payload.socialWebhookSecret).toBeUndefined();
  });

  it('sends an empty secret when the editor removes it', async () => {
    vi.mocked(updateAdminSettings).mockResolvedValue(RECORD);
    render(
      <MemoryRouter>
        <AdminSiteSettingsSection settings={RECORD} getToken={getToken} onSaved={vi.fn()} />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByLabelText(/Remove the stored secret/));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Publish Changes' }));
    });
    expect(vi.mocked(updateAdminSettings).mock.calls[0][1].socialWebhookSecret).toBe('');
  });
});
