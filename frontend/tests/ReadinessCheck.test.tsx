import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminSiteSettingsSection } from '../src/components/admin/AdminSiteSettingsSection';
import { ReadinessCheckWidget } from '../src/components/destinations/ReadinessCheckWidget';
import { TrekDetailPage } from '../src/pages/TrekDetailPage';
import type { AdminSettingsRecord } from '../src/types/admin';
import type { ReadinessCheck, SiteSettings, TripDetail } from '../src/types/landing';
import { adviceFor, scoreReadiness } from '../src/utils/readiness';
import { normalizeReadinessCheck } from '../src/utils/readinessDraft';

const CHECK: ReadinessCheck = {
  enabled: true,
  heading: 'Check Your Trek Readiness',
  intro: 'Two quick questions.',
  submitLabel: 'See my result',
  retakeLabel: 'Start again',
  readyTitle: "You're ready",
  borderlineTitle: 'Almost there',
  notReadyTitle: 'Build up first',
  questions: [
    {
      question: 'How often do you exercise?',
      options: [
        { label: 'Rarely', weight: 0 },
        { label: 'Weekly', weight: 2 },
        { label: 'Most days', weight: 3 },
      ],
    },
    {
      question: 'Trekked before?',
      options: [
        { label: 'Never', weight: 0 },
        { label: 'Often', weight: 1 },
      ],
    },
  ],
  advice: [
    {
      difficulty: null,
      readyMinPercent: 60,
      borderlineMinPercent: 35,
      readyMessage: 'Default ready.',
      borderlineMessage: 'Default borderline.',
      notReadyMessage: 'Default not ready.',
    },
    {
      difficulty: 'Difficult',
      readyMinPercent: 90,
      borderlineMinPercent: 60,
      readyMessage: 'Difficult ready.',
      borderlineMessage: 'Difficult borderline.',
      notReadyMessage: 'Difficult not ready.',
    },
  ],
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('readiness scoring', () => {
  it('scores answers against the best total and picks the band', () => {
    // Weekly (2) + Often (1) = 3 of 4 = 75%.
    expect(scoreReadiness(CHECK, [1, 1], 'Moderate')).toMatchObject({
      percent: 75,
      band: 'ready',
      message: 'Default ready.',
    });
    expect(scoreReadiness(CHECK, [1, 0], 'Moderate')).toMatchObject({
      percent: 50,
      band: 'borderline',
      title: 'Almost there',
    });
    expect(scoreReadiness(CHECK, [0, 0], null)).toMatchObject({ percent: 0, band: 'not_ready' });
  });

  it('uses the advice for the trip difficulty, ignoring case', () => {
    expect(adviceFor(CHECK.advice, ' difficult ')?.difficulty).toBe('Difficult');
    expect(adviceFor(CHECK.advice, 'Easy')?.difficulty).toBeNull();
    // 75% is ready by default but only borderline for a difficult trek.
    expect(scoreReadiness(CHECK, [1, 1], 'DIFFICULT')).toMatchObject({
      band: 'borderline',
      message: 'Difficult borderline.',
    });
  });

  it('waits for every question to be answered', () => {
    expect(scoreReadiness(CHECK, [2, null], 'Easy')).toBeNull();
    expect(scoreReadiness(CHECK, [2], 'Easy')).toBeNull();
  });
});

describe('readiness draft validation', () => {
  it('trims text, turns a blank difficulty into the default and keeps valid quizzes', () => {
    const result = normalizeReadinessCheck({
      ...CHECK,
      heading: '  Are   you ready? ',
      questions: [
        { ...CHECK.questions[0], question: ' How  often? ' },
        CHECK.questions[1],
      ],
    });
    expect(result.error).toBeNull();
    expect(result.value?.heading).toBe('Are you ready?');
    expect(result.value?.questions[0].question).toBe('How often?');
  });

  it.each([
    ['no default', { advice: [CHECK.advice[1]] }, 'exactly one default'],
    ['two defaults', { advice: [CHECK.advice[0], { ...CHECK.advice[1], difficulty: '  ' }] }, 'exactly one default'],
    ['duplicate difficulty', { advice: [...CHECK.advice, { ...CHECK.advice[1], difficulty: 'difficult' }] }, 'more than one'],
    ['borderline above ready', { advice: [{ ...CHECK.advice[0], borderlineMinPercent: 70 }] }, 'cannot be above'],
    ['blank weight', { questions: [{ ...CHECK.questions[0], options: [{ label: 'A', weight: NaN }, { label: 'B', weight: 1 }] }] }, 'whole numbers'],
    ['no scoring answer', { questions: [{ question: 'Q', options: [{ label: 'A', weight: 0 }, { label: 'B', weight: 0 }] }] }, 'weight above 0'],
    ['blank answer', { questions: [{ question: 'Q', options: [{ label: ' ', weight: 1 }, { label: 'B', weight: 0 }] }] }, 'needs a label'],
    ['blank label', { submitLabel: ' ' }, 'Submit button label cannot be blank'],
  ])('rejects %s', (_name, patch, message) => {
    const result = normalizeReadinessCheck({ ...CHECK, ...patch } as ReadinessCheck);
    expect(result.value).toBeNull();
    expect(result.error).toContain(message);
  });
});

describe('readiness widget', () => {
  it('asks for missing answers, shows the tailored result and starts again', () => {
    render(<ReadinessCheckWidget check={CHECK} difficulty="Difficult" />);
    const submit = screen.getByRole('button', { name: 'See my result' });

    fireEvent.click(within(screen.getByRole('group', { name: /exercise/ })).getByLabelText('Weekly'));
    fireEvent.click(submit);
    expect(screen.getByRole('alert')).toHaveTextContent('1 left');

    fireEvent.click(within(screen.getByRole('group', { name: /Trekked/ })).getByLabelText('Often'));
    fireEvent.click(submit);
    const result = screen.getByTestId('readiness-result');
    expect(result).toHaveAttribute('data-band', 'borderline');
    expect(result).toHaveTextContent('Almost there');
    expect(result).toHaveTextContent('75%');
    expect(result).toHaveTextContent('Difficult borderline.');
    expect(result).toHaveFocus();

    fireEvent.click(screen.getByRole('button', { name: 'Start again' }));
    const first = screen.getByLabelText('Rarely');
    expect(first).not.toBeChecked();
    expect(first).toHaveFocus();
  });

  it('renders nothing when switched off', () => {
    const { container } = render(
      <ReadinessCheckWidget check={{ ...CHECK, enabled: false }} difficulty="Easy" />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});

describe('readiness check on the trek page', () => {
  const TRIP = {
    id: 'trip-1',
    slug: 'kedarkantha',
    title: 'Kedarkantha Trek',
    locationSummary: 'Sankri, Uttarakhand',
    durationLabel: '5D/4N',
    difficulty: 'Difficult',
    shortDescription: 'Winter summit.',
    description: null,
    basePriceInr: 4999,
    priceFormatted: '₹4,999',
    coverImageUrl: 'https://example.com/kedar.jpg',
    coverImageAlt: 'Kedarkantha',
    isFeatured: false,
    categories: [],
    upcomingBatchesCount: 0,
    nextBatchDate: null,
    galleryImages: [],
    itinerary: [],
    inclusions: [],
    exclusions: [],
    pickupPoints: [],
    batches: [],
  } as TripDetail;

  function renderTrek(settings: SiteSettings) {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/public/trips/kedarkantha')) {
        return new Response(JSON.stringify(TRIP), { status: 200 });
      }
      if (url.includes('/api/public/batches')) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      return new Response(JSON.stringify(settings), { status: 200 });
    });
    render(
      <MotionConfig reducedMotion="always">
        <MemoryRouter initialEntries={['/destinations/kedarkantha']}>
          <Routes>
            <Route path="/destinations/:slug" element={<TrekDetailPage />} />
          </Routes>
        </MemoryRouter>
      </MotionConfig>,
    );
  }

  const SETTINGS: SiteSettings = {
    siteTitle: 'Raw Escape',
    tagline: '',
    footerSummary: '',
    whatsappUrl: null,
    socialLinks: [],
  };

  it('shows the CMS quiz and scores it with the trip difficulty', async () => {
    renderTrek({ ...SETTINGS, readinessCheck: CHECK });
    const section = await screen.findByRole('region', { name: 'Check Your Trek Readiness' });
    fireEvent.click(within(section).getByLabelText('Most days'));
    fireEvent.click(within(section).getByLabelText('Often'));
    fireEvent.click(within(section).getByRole('button', { name: 'See my result' }));
    expect(within(section).getByTestId('readiness-result')).toHaveTextContent('Difficult ready.');
  });

  it('hides the quiz when the CMS switches it off', async () => {
    renderTrek({ ...SETTINGS, readinessCheck: { ...CHECK, enabled: false } });
    await screen.findByRole('heading', { name: 'Kedarkantha Trek' });
    expect(screen.queryByTestId('readiness-check')).not.toBeInTheDocument();
  });
});

describe('admin readiness check settings', () => {
  it('edits questions, weights and difficulty results and saves them', async () => {
    const settings: AdminSettingsRecord = {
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
      readinessCheck: CHECK,
      updatedAt: '2026-12-10T10:00:00Z',
    };
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return new Response(JSON.stringify({ ...settings, ...body }), { status: 200 });
    });
    const onSaved = vi.fn();
    render(
      <AdminSiteSettingsSection settings={settings} getToken={async () => 't'} onSaved={onSaved} />,
    );

    const q2 = screen.getByRole('group', { name: 'Question 2' });
    fireEvent.click(within(q2).getByRole('button', { name: 'Add answer' }));
    const answers = within(q2).getAllByLabelText(/^Answer \d$/);
    fireEvent.change(answers[2], { target: { value: ' Many  times ' } });
    fireEvent.change(within(q2).getAllByLabelText('Weight')[2], { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Move question 2 up' }));

    fireEvent.click(screen.getByRole('button', { name: 'Add difficulty result' }));
    const added = screen.getByRole('group', { name: 'Result for new difficulty' });
    fireEvent.change(within(added).getByLabelText('Trip difficulty'), { target: { value: 'difficult' } });

    // Duplicate difficulty is caught before anything is sent.
    fireEvent.click(screen.getByRole('button', { name: 'Publish Changes' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('"difficult" has more than one');
    expect(fetchSpy).not.toHaveBeenCalled();

    fireEvent.change(within(screen.getByRole('group', { name: 'Result for difficult' })).getByLabelText('Trip difficulty'), {
      target: { value: 'Easy' },
    });
    const easy = screen.getByRole('group', { name: 'Result for Easy' });
    fireEvent.change(within(easy).getByLabelText('Ready message'), { target: { value: 'Easy ready.' } });
    fireEvent.change(within(easy).getByLabelText('Borderline message'), { target: { value: 'Easy close.' } });
    fireEvent.change(within(easy).getByLabelText('Not-ready message'), { target: { value: 'Easy no.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Publish Changes' }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const body = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body)) as {
      readinessCheck: ReadinessCheck;
    };
    expect(body.readinessCheck.questions[0]).toEqual({
      question: 'Trekked before?',
      options: [
        { label: 'Never', weight: 0 },
        { label: 'Often', weight: 1 },
        { label: 'Many times', weight: 3 },
      ],
    });
    expect(body.readinessCheck.advice[2]).toEqual({
      difficulty: 'Easy',
      readyMinPercent: 60,
      borderlineMinPercent: 35,
      readyMessage: 'Easy ready.',
      borderlineMessage: 'Easy close.',
      notReadyMessage: 'Easy no.',
    });
  });
});
