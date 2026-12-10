import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { Navbar } from '../src/components/landing/Navbar';
import type {
  CategoryFilter,
  LandingSectionKey,
  NavigationConfig,
  PublicServiceStatus,
  SiteSettings,
} from '../src/types/landing';
import { resolveNavLinks } from '../src/utils/navigation';

// Labels differ from any built-in text to prove the menu comes from the CMS.
const NAVIGATION: NavigationConfig = {
  links: [
    { key: 'home', label: 'Start', showOnDesktop: false, showOnMobile: true },
    { key: 'upcoming_treks', label: 'Departures', showOnDesktop: false, showOnMobile: true },
    { key: 'destinations', label: 'All Trails', showOnDesktop: true, showOnMobile: true },
    { key: 'beginner_guide', label: 'First Trek?', showOnDesktop: false, showOnMobile: true },
    { key: 'traveller_stories', label: 'Stories', showOnDesktop: false, showOnMobile: true },
    { key: 'faqs', label: 'Help', showOnDesktop: true, showOnMobile: true },
    { key: 'verify_certificate', label: 'Certificates', showOnDesktop: false, showOnMobile: true },
  ],
  desktopCta: { enabled: true, label: 'Find a Trek' },
  whatsappCta: { enabled: true, label: 'Message Us' },
};

const ALL_SECTIONS: LandingSectionKey[] = [
  'hero',
  'upcoming_batches',
  'beginner_guide',
  'reviews',
  'faqs',
];

const STATUS: PublicServiceStatus = {
  state: 'operational',
  summary: 'All systems operational',
  lastCheckedAt: null,
};

const CATEGORIES: CategoryFilter[] = [
  { id: 'c1', slug: 'weekend', label: 'Weekend Treks' },
  { id: 'c2', slug: 'himalayan', label: 'Himalayan Treks' },
];

function settings(overrides: Partial<SiteSettings> = {}): SiteSettings {
  return {
    siteTitle: 'Raw Escape',
    tagline: 'Tours & Expeditions',
    footerSummary: 'Raw Escape',
    whatsappUrl: 'https://wa.me/910000000000',
    socialLinks: [],
    navigation: NAVIGATION,
    homepageSections: ALL_SECTIONS,
    ...overrides,
  };
}

function renderNavbar(
  overrides: {
    siteSettings?: SiteSettings;
    isHomepage?: boolean;
    onSelectCategory?: (slug: string) => void;
    onOpenStatusDrawer?: () => void;
  } = {},
) {
  return render(
    <MemoryRouter>
      <Navbar
        siteSettings={overrides.siteSettings ?? settings()}
        categories={CATEGORIES}
        serviceStatus={STATUS}
        onSelectCategory={overrides.onSelectCategory}
        onOpenStatusDrawer={overrides.onOpenStatusDrawer ?? vi.fn()}
        isHomepage={overrides.isHomepage}
      />
    </MemoryRouter>,
  );
}

function openMenu() {
  const button = screen.getByRole('button', { name: 'Open menu' });
  expect(button).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(button);
  return button;
}

const mobileNav = () => screen.getByRole('navigation', { name: 'Mobile navigation' });

describe('resolveNavLinks', () => {
  it('keeps CMS order and labels, and filters by placement and visible sections', () => {
    const homepageSections: LandingSectionKey[] = ['upcoming_batches', 'faqs'];
    const options = { isHomepage: false, homepageSections };
    expect(
      resolveNavLinks(NAVIGATION, { ...options, placement: 'mobile' } as const).map((l) => [
        l.label,
        l.href,
      ]),
    ).toEqual([
      ['Start', '/'],
      ['Departures', '/#upcoming-batches'],
      ['All Trails', '/destinations'],
      ['Help', '/#faqs'],
      ['Certificates', '/verify-certificate'],
    ]);
    expect(
      resolveNavLinks(NAVIGATION, { ...options, placement: 'desktop' } as const).map(
        (l) => l.label,
      ),
    ).toEqual(['All Trails', 'Help']);
    expect(resolveNavLinks(null, { ...options, placement: 'mobile' } as const)).toEqual([]);
  });
});

describe('<Navbar> mobile menu', () => {
  it('opens from the hamburger with the CMS links, categories and WhatsApp button', () => {
    renderNavbar({ isHomepage: true, onSelectCategory: vi.fn() });
    expect(screen.queryByRole('navigation', { name: 'Mobile navigation' })).not.toBeInTheDocument();

    const button = openMenu();
    expect(button).toHaveAccessibleName('Close menu');
    expect(button).toHaveAttribute('aria-expanded', 'true');
    const menu = document.getElementById(button.getAttribute('aria-controls') ?? '');
    expect(menu).not.toBeNull();

    // Homepage: sections are same-page anchors and the Home link is dropped.
    expect(
      within(mobileNav())
        .getAllByRole('link')
        .map((link) => [link.textContent, link.getAttribute('href')]),
    ).toEqual([
      ['Departures', '#upcoming-batches'],
      ['All Trails', '/destinations'],
      ['First Trek?', '#beginner-guide'],
      ['Stories', '#traveller-stories'],
      ['Help', '#faqs'],
      ['Certificates', '/verify-certificate'],
      ['Enquire', '/enquire'],
    ]);

    const categories = within(menu!).getByRole('list', { name: 'Trek categories' });
    expect(within(categories).getByRole('link', { name: 'Weekend Treks' })).toBeInTheDocument();

    const whatsapp = within(menu!).getByRole('link', { name: 'Message Us' });
    expect(whatsapp).toHaveAttribute('href', 'https://wa.me/910000000000');
    expect(menu!.lastElementChild).toBe(whatsapp);
  });

  it('hides links the CMS keeps off phones and sections the homepage hides', () => {
    renderNavbar({
      siteSettings: settings({
        homepageSections: ['hero', 'upcoming_batches', 'faqs'],
        navigation: {
          ...NAVIGATION,
          links: NAVIGATION.links.map((link) =>
            link.key === 'verify_certificate' ? { ...link, showOnMobile: false } : link,
          ),
          whatsappCta: { enabled: false, label: 'Message Us' },
        },
      }),
    });
    openMenu();
    const nav = mobileNav();
    expect(within(nav).getByRole('link', { name: 'Help' })).toHaveAttribute('href', '/#faqs');
    expect(within(nav).queryByRole('link', { name: 'First Trek?' })).not.toBeInTheDocument();
    expect(within(nav).queryByRole('link', { name: 'Stories' })).not.toBeInTheDocument();
    expect(within(nav).queryByRole('link', { name: 'Certificates' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Message Us' })).not.toBeInTheDocument();
  });

  it('offers Home and category links on other pages', () => {
    renderNavbar();
    openMenu();
    expect(within(mobileNav()).getByRole('link', { name: 'Start' })).toHaveAttribute('href', '/');
    expect(screen.getByRole('link', { name: 'Weekend Treks' })).toHaveAttribute(
      'href',
      '/destinations?category=weekend',
    );
  });

  it('filters by category and closes when a category is picked', () => {
    const onSelectCategory = vi.fn();
    renderNavbar({ isHomepage: true, onSelectCategory });
    openMenu();
    const categories = screen.getByRole('list', { name: 'Trek categories' });
    fireEvent.click(within(categories).getByRole('link', { name: 'Himalayan Treks' }));
    expect(onSelectCategory).toHaveBeenCalledWith('himalayan');
    expect(screen.getByRole('button', { name: 'Open menu' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
  });

  it('closes on a link click, Escape and an outside tap', () => {
    renderNavbar({ isHomepage: true });

    openMenu();
    fireEvent.click(within(mobileNav()).getByRole('link', { name: 'Help' }));
    expect(screen.queryByRole('navigation', { name: 'Mobile navigation' })).not.toBeInTheDocument();

    const button = openMenu();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('navigation', { name: 'Mobile navigation' })).not.toBeInTheDocument();
    expect(button).toHaveFocus();

    openMenu();
    fireEvent.click(screen.getByTestId('mobile-menu-backdrop'));
    expect(screen.queryByRole('navigation', { name: 'Mobile navigation' })).not.toBeInTheDocument();
  });

  it('links to /enquire from the mobile menu instead of Service Status', () => {
    renderNavbar();
    openMenu();
    const nav = mobileNav();
    expect(within(nav).queryByRole('button', { name: 'Service Status' })).not.toBeInTheDocument();
    expect(within(nav).getByRole('link', { name: 'Enquire' })).toHaveAttribute('href', '/enquire');
  });
});

describe('<Navbar> desktop', () => {
  it('shows the desktop links and button from the CMS', () => {
    renderNavbar();
    const primary = screen.getByRole('navigation', { name: 'Primary navigation' });
    expect(within(primary).getByRole('link', { name: 'All Trails' })).toBeInTheDocument();
    expect(within(primary).getByRole('link', { name: 'Help' })).toBeInTheDocument();
    expect(within(primary).getByRole('link', { name: 'Enquire' })).toHaveAttribute('href', '/enquire');
    expect(within(primary).queryByRole('button', { name: 'Service Status' })).not.toBeInTheDocument();
    expect(within(primary).queryByRole('link', { name: 'Departures' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Find a Trek' })).toHaveAttribute(
      'href',
      '/destinations',
    );
  });

  it('drops the desktop button when the CMS turns it off', () => {
    renderNavbar({
      siteSettings: settings({
        navigation: { ...NAVIGATION, desktopCta: { enabled: false, label: 'Find a Trek' } },
      }),
    });
    expect(screen.queryByRole('link', { name: 'Find a Trek' })).not.toBeInTheDocument();
  });
});
