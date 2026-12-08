import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminFaqsSection } from '../src/components/admin/AdminFaqsSection';
import { AdminSiteSettingsSection } from '../src/components/admin/AdminSiteSettingsSection';
import { BeginnerGuideSection } from '../src/components/landing/BeginnerGuideSection';
import { FaqAccordion } from '../src/components/landing/FaqAccordion';
import { LandingPage } from '../src/pages/LandingPage';
import type { AdminFaq, AdminSettingsRecord } from '../src/types/admin';
import type { BeginnerGuide, Faq, LandingPageData } from '../src/types/landing';
import { getAllowedTabs, getRoleCapabilities } from '../src/utils/adminRoles';
import { normalizeBeginnerGuide, toGuideDraft } from '../src/utils/beginnerGuide';
import { validateFaqDraft } from '../src/utils/faqDraft';

const FAQS: Faq[] = [
  { id: 'f1', question: 'Is it safe?', answer: 'Certified leaders\nand first aid.', category: 'Safety' },
  { id: 'f2', question: 'How do I pay?', answer: 'Online via Razorpay.', category: 'Booking' },
  { id: 'f3', question: 'Do you carry oxygen?', answer: 'Yes, on Himalayan treks.', category: 'Safety' },
];

const GUIDE: BeginnerGuide = {
  heading: 'New to trekking?',
  subtitle: 'Three steps to your first summit',
  steps: [
    { title: 'Pick a beginner trek', description: 'Start with an easy weekend trail.' },
    { title: 'Train for 3 weeks', description: 'Walk and climb stairs.' },
    { title: 'Pack smart', description: 'Use the checklist.' },
  ],
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('<FaqAccordion>', () => {
  it('groups by category and expands one answer at a time', () => {
    render(<FaqAccordion faqs={FAQS} />);

    expect(screen.getByRole('heading', { name: 'Frequently Asked Questions' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Safety' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Booking' })).toBeInTheDocument();

    const safe = screen.getByRole('button', { name: 'Is it safe?' });
    const pay = screen.getByRole('button', { name: 'How do I pay?' });
    expect(safe).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('region', { name: 'Is it safe?' })).not.toBeInTheDocument();

    fireEvent.click(safe);
    expect(safe).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('region', { name: 'Is it safe?' })).toHaveTextContent(
      'Certified leaders',
    );

    fireEvent.click(pay);
    expect(safe).toHaveAttribute('aria-expanded', 'false');
    expect(pay).toHaveAttribute('aria-expanded', 'true');
  });

  it('omits category headings for a single category and hides when empty', () => {
    const { rerender, container } = render(<FaqAccordion faqs={[FAQS[1]]} />);
    expect(screen.queryByRole('heading', { name: 'Booking' })).not.toBeInTheDocument();
    rerender(<FaqAccordion faqs={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('<BeginnerGuideSection>', () => {
  it('renders numbered steps and hides when unconfigured', () => {
    const { rerender, container } = render(<BeginnerGuideSection guide={GUIDE} />);
    expect(screen.getByRole('heading', { name: 'New to trekking?' })).toBeInTheDocument();
    const steps = within(screen.getByRole('list')).getAllByRole('listitem');
    expect(steps).toHaveLength(3);
    expect(steps[0]).toHaveTextContent('Step 1');
    expect(steps[2]).toHaveTextContent('Pack smart');

    rerender(<BeginnerGuideSection guide={null} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('LandingPage FAQ and guide sections', () => {
  const data: LandingPageData = {
    siteSettings: {
      siteTitle: 'Raw Escape',
      tagline: '',
      footerSummary: '',
      whatsappUrl: null,
      socialLinks: [],
    },
    announcement: null,
    hero: null,
    categories: [],
    upcomingBatches: [],
    socialGallery: null,
    reviews: [],
    beginnerGuide: GUIDE,
    faqs: FAQS,
    sections: [
      { key: 'faqs', visible: true, order: 1 },
      { key: 'beginner_guide', visible: true, order: 2 },
    ],
  };

  function renderLanding(landing: LandingPageData) {
    return render(
      <MemoryRouter>
        <LandingPage
          data={landing}
          isLoading={false}
          error={null}
          serviceStatus={{ state: 'operational', summary: 'ok', lastCheckedAt: null }}
          onRetry={vi.fn()}
          onRefreshStatus={vi.fn()}
        />
      </MemoryRouter>,
    );
  }

  it('renders both sections in the configured order', () => {
    renderLanding(data);
    const faqHeading = screen.getByRole('heading', { name: 'Frequently Asked Questions' });
    const guideHeading = screen.getByRole('heading', { name: 'New to trekking?' });
    expect(
      faqHeading.compareDocumentPosition(guideHeading) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('respects hidden sections', () => {
    renderLanding({
      ...data,
      sections: [
        { key: 'faqs', visible: false, order: 1 },
        { key: 'beginner_guide', visible: true, order: 2 },
      ],
    });
    expect(screen.queryByTestId('landing-faq-section')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'New to trekking?' })).toBeInTheDocument();
  });
});

describe('beginner guide normalization', () => {
  it('pads drafts to three slots and drops blank steps when saving', () => {
    const draft = toGuideDraft({ ...GUIDE, steps: [GUIDE.steps[0]] });
    expect(draft.steps).toHaveLength(3);
    expect(normalizeBeginnerGuide({ ...draft, heading: ' Hi ' })).toEqual({
      value: { heading: 'Hi', subtitle: GUIDE.subtitle, steps: [GUIDE.steps[0]] },
      error: null,
    });
    expect(normalizeBeginnerGuide(toGuideDraft(null))).toEqual({ value: null, error: null });
  });

  it.each([
    [{ ...GUIDE, heading: ' ' }, /needs a heading/],
    [{ ...GUIDE, steps: [{ title: '', description: '' }] }, /at least one/],
    [{ ...GUIDE, steps: [{ title: 'Only title', description: ' ' }] }, /title and a description/],
  ])('rejects incomplete guides %#', (guide, message) => {
    expect(normalizeBeginnerGuide(guide).error).toMatch(message);
  });
});

describe('FAQ draft validation', () => {
  const base = {
    editingId: null,
    question: 'Is it safe?',
    answer: 'Yes',
    category: 'Safety',
    isActive: true,
    sortOrder: '0',
  };

  it('accepts a complete draft and rejects bad fields', () => {
    expect(validateFaqDraft(base)).toBeNull();
    expect(validateFaqDraft({ ...base, question: 'Hi' })).toMatch(/at least 3/);
    expect(validateFaqDraft({ ...base, answer: '  ' })).toMatch(/Answer is required/);
    expect(validateFaqDraft({ ...base, answer: 'x'.repeat(3001) })).toMatch(/3000/);
    expect(validateFaqDraft({ ...base, category: ' ' })).toMatch(/Category is required/);
    expect(validateFaqDraft({ ...base, sortOrder: '-1' })).toMatch(/Sort order/);
  });
});

describe('FAQ admin access', () => {
  it('is limited to content managers and super admins', () => {
    expect(getRoleCapabilities('content_manager').canManageFaqs).toBe(true);
    expect(getRoleCapabilities('super_admin').canManageFaqs).toBe(true);
    expect(getRoleCapabilities('operations_manager').canManageFaqs).toBe(false);
    expect(getAllowedTabs('content_manager')).toContain('faqs');
    expect(getAllowedTabs('finance_manager')).not.toContain('faqs');
  });
});

describe('<AdminFaqsSection>', () => {
  const EXISTING: AdminFaq = {
    id: 'faq-1',
    question: 'Is it safe?',
    answer: 'Yes.',
    category: 'Safety',
    sortOrder: 1,
    isActive: true,
    createdAt: '2026-12-01T10:00:00Z',
    updatedAt: '2026-12-01T10:00:00Z',
  };

  it('lists FAQs and adds a new one', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (_input, init) => {
        if (init?.method === 'POST') {
          const body = JSON.parse(String(init.body)) as Record<string, unknown>;
          return jsonResponse({ ...EXISTING, ...body, id: 'faq-2' }, 201);
        }
        return jsonResponse([EXISTING]);
      });

    render(<AdminFaqsSection getToken={async () => 'token'} />);
    expect(await screen.findByText('Is it safe?')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Add FAQ' }));
    fireEvent.change(screen.getByLabelText('Question'), {
      target: { value: '  How do I pay?  ' },
    });
    fireEvent.change(screen.getByLabelText('Answer'), { target: { value: 'Online.' } });
    fireEvent.change(screen.getByLabelText('Category'), { target: { value: 'Booking' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add FAQ' }));

    expect(await screen.findByText('FAQ added.')).toBeInTheDocument();
    const post = fetchSpy.mock.calls.find(([, init]) => init?.method === 'POST');
    expect(String(post?.[0])).toContain('/api/admin/faqs');
    expect(JSON.parse(String(post?.[1]?.body))).toEqual({
      question: 'How do I pay?',
      answer: 'Online.',
      category: 'Booking',
      isActive: true,
      sortOrder: 2,
    });
    expect(screen.getByText('How do I pay?')).toBeInTheDocument();
  });

  it('shows validation errors without calling the API', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse([]));
    render(<AdminFaqsSection getToken={async () => 'token'} />);
    expect(await screen.findByText(/No FAQs yet/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Add FAQ' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add FAQ' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Question must be at least 3 characters.');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});

describe('AdminSiteSettingsSection beginner guide and layout', () => {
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
    sectionsConfig: [
      { key: 'hero', visible: true, order: 1 },
      { key: 'faqs', visible: true, order: 2 },
      { key: 'beginner_guide', visible: true, order: 3 },
    ],
    socialGallery: null,
    trustBadges: [],
    beginnerGuide: null,
    updatedAt: '2026-12-08T10:00:00Z',
  };

  it('saves the guide and the reordered sections', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return jsonResponse({ ...SETTINGS, ...body });
    });
    render(<AdminSiteSettingsSection settings={SETTINGS} getToken={async () => 'token'} onSaved={vi.fn()} />);

    fireEvent.change(screen.getByLabelText('Guide Heading'), {
      target: { value: 'New to trekking?' },
    });
    fireEvent.change(screen.getByLabelText('Step 1 Title'), { target: { value: 'Pick a trek' } });
    fireEvent.change(screen.getByLabelText('Step 1 Description'), {
      target: { value: 'Start easy.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Move New to Trekking? Guide up' }));
    fireEvent.click(screen.getByRole('button', { name: 'Publish Changes' }));

    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    const body = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body)) as Record<string, unknown>;
    expect(body.beginnerGuide).toEqual({
      heading: 'New to trekking?',
      subtitle: '',
      steps: [{ title: 'Pick a trek', description: 'Start easy.' }],
    });
    expect(body.sectionsConfig).toEqual([
      { key: 'hero', visible: true, order: 1 },
      { key: 'beginner_guide', visible: true, order: 2 },
      { key: 'faqs', visible: true, order: 3 },
    ]);
  });

  it('blocks saving an incomplete guide', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    render(<AdminSiteSettingsSection settings={SETTINGS} getToken={async () => 'token'} onSaved={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Step 2 Title'), { target: { value: 'Train' } });
    fireEvent.click(screen.getByRole('button', { name: 'Publish Changes' }));
    expect(screen.getByRole('alert')).toHaveTextContent('The beginner guide needs a heading.');
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
