import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { HelmetProvider } from 'react-helmet-async';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../../src/App';
import type {
  AdminCategory,
  AdminFaq,
  AdminReview,
  AdminSettingsRecord,
  AdminTokenPayload,
} from '../../src/types/admin';
import { apiError, createFakeApi, json, type FakeApi } from './fakeApi';

/**
 * Admin workflows across the real login route, auth provider, route guard, and dashboard
 * against a stateful fake of the admin auth and CMS endpoints.
 */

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

function tokenPayload(role: string, accessToken: string, expiresIn = 900): AdminTokenPayload {
  return {
    accessToken,
    tokenType: 'bearer',
    expiresIn,
    admin: {
      id: `admin-${role}`,
      email: `${role}@rawescape.in`,
      fullName: `${role} user`,
      role,
      permissions: [],
      lastLoginAt: '2026-12-08T10:00:00Z',
    },
  };
}

interface AdminBackendOptions {
  role: string;
  /** Access token issued at login; refreshes issue `refreshed-token-N`. */
  loginExpiresIn?: number;
  /** When false the refresh cookie is gone/expired and `/refresh` returns 401. */
  refreshCookieValid?: boolean;
  /** Logged-in session at start (refresh succeeds on load) instead of an anonymous visitor. */
  startSignedIn?: boolean;
}

interface AdminBackendState {
  validTokens: Set<string>;
  refreshCookieValid: boolean;
  refreshCount: number;
  categories: AdminCategory[];
  reviews: AdminReview[];
}

/**
 * Fake admin backend: Bearer tokens are checked against an allow-list so tests can expire
 * or revoke them, and the refresh endpoint issues new tokens while the cookie is valid.
 */
function createAdminBackend(options: AdminBackendOptions): { api: FakeApi; state: AdminBackendState } {
  const state: AdminBackendState = {
    validTokens: new Set(),
    refreshCookieValid: options.refreshCookieValid ?? true,
    refreshCount: 0,
    categories: [],
    reviews: [],
  };
  let signedIn = options.startSignedIn ?? false;
  const api = createFakeApi();

  const authorized = (handler: Parameters<FakeApi['on']>[2]): Parameters<FakeApi['on']>[2] => (req) => {
    const token = (req.headers.Authorization ?? '').replace(/^Bearer /, '');
    if (!state.validTokens.has(token)) {
      return apiError(401, 'unauthorized', 'Authentication credentials are invalid or expired.');
    }
    return handler(req);
  };

  api
    .on('GET', '/api/public/settings', () => json({ ...SETTINGS, socialLinks: [] }))
    .on('POST', '/api/admin/auth/login', (req) => {
      const body = req.body as { email: string; password: string };
      if (body.password !== 'CorrectHorse42!') {
        return apiError(401, 'unauthorized', 'Invalid email or password.');
      }
      signedIn = true;
      state.validTokens.add('login-token');
      return json(tokenPayload(options.role, 'login-token', options.loginExpiresIn ?? 900));
    })
    .on('POST', '/api/admin/auth/refresh', () => {
      if (!signedIn || !state.refreshCookieValid) {
        return apiError(401, 'unauthorized', 'Refresh token is invalid or expired.');
      }
      state.refreshCount += 1;
      const token = `refreshed-token-${state.refreshCount}`;
      state.validTokens.add(token);
      return json(tokenPayload(options.role, token));
    })
    .on('POST', '/api/admin/auth/logout', () => json(null, 204))
    .on('GET', '/api/admin/settings', authorized(() => json(SETTINGS)))
    .on('PUT', '/api/admin/settings', authorized((req) => json({ ...SETTINGS, ...(req.body as object) })))
    .on('GET', '/api/admin/categories', authorized(() => json(state.categories)))
    .on(
      'POST',
      '/api/admin/categories',
      authorized((req) => {
        const body = req.body as { slug: string; label: string; displayOrder?: number };
        const created: AdminCategory = {
          id: `cat-${body.slug}`,
          slug: body.slug,
          label: body.label,
          description: null,
          displayOrder: body.displayOrder ?? 0,
          isActive: true,
          createdAt: '2026-12-08T10:00:00Z',
          updatedAt: '2026-12-08T10:00:00Z',
        };
        state.categories.push(created);
        return json(created, 201);
      }),
    )
    .on(
      'DELETE',
      /^\/api\/admin\/categories\/[^/]+$/,
      authorized((req) => {
        const id = req.path.split('/').pop();
        state.categories = state.categories.filter((c) => c.id !== id);
        return json(null, 204);
      }),
    )
    .on('GET', '/api/admin/trips', authorized(() => json([])))
    .on('GET', '/api/admin/batches', authorized(() => json([])))
    .on('POST', '/api/admin/bookings/search', authorized(() => json([])))
    .on('GET', '/api/admin/audit-logs', authorized(() => json([])))
    .on('GET', '/api/system/telemetry', authorized(() => apiError(503, 'unavailable', 'Telemetry offline.')))
    .on('GET', '/api/admin/reviews', authorized(() => json(state.reviews)))
    .on(
      'POST',
      '/api/admin/reviews',
      authorized((req) => {
        const body = req.body as Partial<AdminReview>;
        const created: AdminReview = {
          id: `review-${state.reviews.length + 1}`,
          authorName: body.authorName ?? '',
          tripTitle: body.tripTitle ?? '',
          rating: body.rating ?? 5,
          comment: body.comment ?? '',
          isVerified: body.isVerified ?? false,
          isActive: body.isActive ?? true,
          sortOrder: body.sortOrder ?? 0,
          createdAt: '2026-12-08T10:00:00Z',
          updatedAt: '2026-12-08T10:00:00Z',
        };
        state.reviews.push(created);
        return json(created, 201);
      }),
    )
    .on(
      'PATCH',
      /^\/api\/admin\/reviews\/[^/]+$/,
      authorized((req) => {
        const id = req.path.split('/').pop();
        const index = state.reviews.findIndex((r) => r.id === id);
        state.reviews[index] = { ...state.reviews[index], ...(req.body as object) };
        return json(state.reviews[index]);
      }),
    )
    .on(
      'DELETE',
      /^\/api\/admin\/reviews\/[^/]+$/,
      authorized((req) => {
        const id = req.path.split('/').pop();
        state.reviews = state.reviews.filter((r) => r.id !== id);
        return json(null, 204);
      }),
    );

  return { api, state };
}

function renderApp(path: string) {
  return render(
    <HelmetProvider>
      <MotionConfig reducedMotion="user">
        <MemoryRouter initialEntries={[path]}>
          <AppRoutes />
        </MemoryRouter>
      </MotionConfig>
    </HelmetProvider>,
  );
}

async function signIn(email: string, password = 'CorrectHorse42!') {
  fireEvent.change(await screen.findByLabelText('Admin Email'), { target: { value: email } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: password } });
  fireEvent.click(screen.getByRole('button', { name: /sign in to cms/i }));
}

function openTab(label: string) {
  fireEvent.click(screen.getAllByRole('button', { name: label })[0]);
}

function bearerTokensUsed(api: FakeApi, pathPrefix: string): string[] {
  return api.calls
    .filter((call) => call.path.startsWith(pathPrefix))
    .map((call) => (call.headers.Authorization ?? '').replace(/^Bearer /, ''));
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('admin workflows (integration)', () => {
  it('signs in, then creates, edits, hides, and deletes a review with the in-memory token', async () => {
    const { api, state } = createAdminBackend({ role: 'content_manager' });
    api.install();

    renderApp('/admin/dashboard');

    // Guard sends anonymous visitors to login, then back to the dashboard after sign-in.
    await signIn('content_manager@rawescape.in');
    expect(
      await screen.findByRole('heading', { name: /global site settings & landing builder/i }),
    ).toBeInTheDocument();

    openTab('Website & System');
    openTab('Community Inbox');
    await screen.findByText(/No reviews yet/);
    fireEvent.click(screen.getByRole('button', { name: 'Add Review' }));
    fireEvent.change(screen.getByLabelText('Author Name'), { target: { value: 'Meera S.' } });
    fireEvent.change(screen.getByLabelText(/Review Text/), {
      target: { value: 'Loved the campfire night.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add Review' }));
    expect(await screen.findByText('Review added.')).toBeInTheDocument();
    expect(state.reviews).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: 'Edit review by Meera S.' }));
    fireEvent.change(screen.getByLabelText('Rating'), { target: { value: '4' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Review' }));
    expect(await screen.findByText('Review updated.')).toBeInTheDocument();
    expect(state.reviews[0].rating).toBe(4);

    fireEvent.click(screen.getByRole('switch', { name: 'Show review by Meera S. on homepage' }));
    expect(await screen.findByText('Review is now hidden.')).toBeInTheDocument();
    expect(state.reviews[0].isActive).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Delete review by Meera S.' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm delete review by Meera S.' }));
    expect(await screen.findByText('Review deleted.')).toBeInTheDocument();
    expect(state.reviews).toHaveLength(0);

    expect(new Set(bearerTokensUsed(api, '/api/admin/reviews'))).toEqual(new Set(['login-token']));
    // Only page shortcuts may be kept in the browser: never the token or anything typed in.
    expect(Object.keys(window.localStorage)).toEqual([
      expect.stringMatching(/^raw-escape-admin-prefs:/),
    ]);
    const stored = JSON.stringify({ ...window.localStorage });
    for (const secret of ['login-token', 'refreshed-token', 'rawescape.in', 'Meera']) {
      expect(stored).not.toContain(secret);
    }
    expect(window.sessionStorage.length).toBe(0);
  });

  it('creates and deletes a category through the catalog tab', async () => {
    const { api, state } = createAdminBackend({ role: 'content_manager', startSignedIn: true });
    api.install();

    renderApp('/admin/dashboard');
    await screen.findByRole('heading', { name: /global site settings & landing builder/i });

    openTab('Trips & Batches');
    fireEvent.change(await screen.findByPlaceholderText('coastal'), { target: { value: 'monsoon' } });
    fireEvent.change(screen.getByPlaceholderText('Coastal Treks'), {
      target: { value: 'Monsoon Treks' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add Category' }));

    await waitFor(() => expect(state.categories.map((c) => c.slug)).toEqual(['monsoon']));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete category "Monsoon Treks"' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm delete category "Monsoon Treks"' }));
    await waitFor(() => expect(state.categories).toHaveLength(0));
  });

  it('shows only permitted tabs per role and never calls restricted endpoints', async () => {
    const { api } = createAdminBackend({ role: 'operations_manager', startSignedIn: true });
    api.install();

    renderApp('/admin/dashboard');
    expect((await screen.findAllByRole('button', { name: 'Trips & Batches' })).length).toBeGreaterThan(0);

    openTab('Website & System');
    for (const hidden of ['Site CMS', 'Social Gallery', 'Audit Logs']) {
      expect(screen.queryByRole('button', { name: hidden })).toBeNull();
    }
    await waitFor(() => expect(api.callsTo('POST', '/api/admin/bookings/search')).toHaveLength(1));
    for (const restricted of ['/api/admin/settings', '/api/admin/reviews', '/api/admin/audit-logs']) {
      expect(api.callsTo('GET', restricted)).toHaveLength(0);
    }
  });

  it('surfaces a server-side 403 without ending the session', async () => {
    const { api } = createAdminBackend({ role: 'content_manager', startSignedIn: true });
    api.on('PUT', '/api/admin/settings', () =>
      apiError(403, 'forbidden', 'Your role does not permit this action.'),
    );
    api.install();

    renderApp('/admin/dashboard');
    fireEvent.click(await screen.findByRole('button', { name: 'Publish Changes' }));

    expect(await screen.findByText('Your role does not permit this action.')).toBeInTheDocument();
    // 403 is an authorization failure, not an expired session: no refresh, no redirect.
    expect(api.callsTo('POST', '/api/admin/auth/refresh')).toHaveLength(1);
    expect(screen.getByRole('heading', { name: /global site settings/i })).toBeInTheDocument();
  });

  it('refreshes an access token that is about to expire before calling the API', async () => {
    const { api, state } = createAdminBackend({ role: 'content_manager', loginExpiresIn: 5 });
    api.install();

    renderApp('/admin/login');
    await signIn('content_manager@rawescape.in');
    await screen.findByRole('heading', { name: /global site settings & landing builder/i });

    // The 5-second login token is inside the refresh margin, so workspace calls use a new one.
    expect(state.refreshCount).toBeGreaterThanOrEqual(1);
    expect(bearerTokensUsed(api, '/api/admin/settings')).not.toContain('login-token');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('recovers from a revoked access token by refreshing, so a retry succeeds', async () => {
    const { api, state } = createAdminBackend({ role: 'content_manager', startSignedIn: true });
    api.install();

    renderApp('/admin/dashboard');
    await screen.findByRole('heading', { name: /global site settings & landing builder/i });

    // Server-side revocation of the current access token.
    state.validTokens.clear();
    fireEvent.click(screen.getByRole('button', { name: 'Publish Changes' }));
    expect(
      await screen.findByText('Authentication credentials are invalid or expired.'),
    ).toBeInTheDocument();
    await waitFor(() => expect(state.refreshCount).toBe(2));

    fireEvent.click(screen.getByRole('button', { name: 'Publish Changes' }));
    expect(await screen.findByText('Site settings and landing layout published.')).toBeInTheDocument();
    const puts = api.callsTo('PUT', '/api/admin/settings');
    expect(puts.at(-1)?.headers.Authorization).toBe('Bearer refreshed-token-2');
  });

  it('returns to the login page when both the access token and refresh cookie have expired', async () => {
    const { api, state } = createAdminBackend({ role: 'content_manager', startSignedIn: true });
    api.install();

    renderApp('/admin/dashboard');
    await screen.findByRole('heading', { name: /global site settings & landing builder/i });

    state.validTokens.clear();
    state.refreshCookieValid = false;
    fireEvent.click(screen.getByRole('button', { name: 'Publish Changes' }));

    const loginForm = await screen.findByRole('button', { name: /sign in to cms/i });
    expect(loginForm).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /global site settings/i })).toBeNull();

    // Signing in again restores the dashboard.
    state.refreshCookieValid = true;
    await signIn('content_manager@rawescape.in');
    const heading = await screen.findByRole('heading', {
      name: /global site settings & landing builder/i,
    });
    expect(within(heading.closest('section') as HTMLElement).getByRole('button', { name: 'Publish Changes' })).toBeInTheDocument();
  });

  it('rejects wrong credentials with the server message and stays on the login page', async () => {
    const { api } = createAdminBackend({ role: 'content_manager' });
    api.install();

    renderApp('/admin/login');
    await signIn('content_manager@rawescape.in', 'WrongPassword1!');

    expect(await screen.findByText('Invalid email or password.')).toBeInTheDocument();
    expect(api.callsTo('GET', '/api/admin/settings')).toHaveLength(0);
  });

  it('approves a pending traveller story and publishes a FAQ as a content manager', async () => {
    const { api, state } = createAdminBackend({ role: 'content_manager', startSignedIn: true });
    state.reviews.push({
      id: 'story-1',
      authorName: 'Asha Menon',
      tripTitle: 'Kedarkantha',
      rating: 5,
      comment: 'Snow, sunrise and the kindest trek leaders we have met.',
      isVerified: false,
      isActive: false,
      sortOrder: 1000,
      source: 'CUSTOMER',
      approvedAt: null,
      contactEmail: 'asha@example.com',
      createdAt: '2026-12-09T10:00:00Z',
      updatedAt: '2026-12-09T10:00:00Z',
    });
    // Approval stamps approvedAt server-side, like the real backend.
    api.on(
      'PATCH',
      /^\/api\/admin\/reviews\/[^/]+$/,
      (req) => {
        const review = state.reviews[0];
        Object.assign(review, req.body as object);
        if (review.isActive && !review.approvedAt) review.approvedAt = '2026-12-09T11:00:00Z';
        return json(review);
      },
    );
    const faqs: AdminFaq[] = [];
    api
      .on('GET', '/api/admin/faqs', () => json(faqs))
      .on('POST', '/api/admin/faqs', (req) => {
        const body = req.body as AdminFaq;
        const created: AdminFaq = {
          ...body,
          id: `faq-${faqs.length + 1}`,
          createdAt: '2026-12-09T10:00:00Z',
          updatedAt: '2026-12-09T10:00:00Z',
        };
        faqs.push(created);
        return json(created, 201);
      });
    api.install();

    renderApp('/admin/dashboard');
    await screen.findByRole('heading', { name: /global site settings & landing builder/i });

    openTab('Website & System');
    openTab('Community Inbox');
    expect(await screen.findByText('Pending Approval')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Approve and publish story by Asha Menon' }));
    expect(await screen.findByText('Approved the story from Asha Menon.')).toBeInTheDocument();
    expect(state.reviews[0]).toMatchObject({ isActive: true, approvedAt: '2026-12-09T11:00:00Z' });
    expect(
      screen.queryByRole('button', { name: 'Approve and publish story by Asha Menon' }),
    ).not.toBeInTheDocument();
    // The filter no longer reports pending stories.
    expect(screen.getByRole('button', { name: 'Pending Approval' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'FAQs' }));
    await screen.findByText(/No FAQs yet/);
    fireEvent.click(screen.getByRole('button', { name: 'Add FAQ' }));
    fireEvent.change(screen.getByLabelText('Question'), { target: { value: 'Is it safe?' } });
    fireEvent.change(screen.getByLabelText('Answer'), { target: { value: 'Certified leaders.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add FAQ' }));
    expect(await screen.findByText('FAQ added.')).toBeInTheDocument();
    expect(faqs).toEqual([expect.objectContaining({ question: 'Is it safe?', category: 'General' })]);
  });
});
