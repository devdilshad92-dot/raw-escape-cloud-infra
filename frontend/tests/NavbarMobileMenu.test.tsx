import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { Navbar } from '../src/components/landing/Navbar';
import type {
  CategoryFilter,
  LandingSectionKey,
  PublicServiceStatus,
  SiteSettings,
} from '../src/types/landing';

const SETTINGS: SiteSettings = {
  siteTitle: 'Raw Escape',
  tagline: 'Tours & Expeditions',
  footerSummary: 'Raw Escape',
  whatsappUrl: 'https://wa.me/910000000000',
  socialLinks: [],
};

const STATUS: PublicServiceStatus = {
  state: 'operational',
  summary: 'All systems operational',
  lastCheckedAt: null,
};

const CATEGORIES: CategoryFilter[] = [
  { id: 'c1', slug: 'weekend', label: 'Weekend Treks' },
  { id: 'c2', slug: 'himalayan', label: 'Himalayan Treks' },
];

function renderNavbar(
  overrides: {
    sections?: LandingSectionKey[];
    onSelectCategory?: (slug: string) => void;
    onOpenStatusDrawer?: () => void;
    categories?: CategoryFilter[];
  } = {},
) {
  return render(
    <MemoryRouter>
      <Navbar
        siteSettings={SETTINGS}
        categories={overrides.categories ?? CATEGORIES}
        serviceStatus={STATUS}
        onSelectCategory={overrides.onSelectCategory}
        onOpenStatusDrawer={overrides.onOpenStatusDrawer ?? vi.fn()}
        sections={overrides.sections}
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

describe('<Navbar> mobile menu', () => {
  it('opens from the hamburger with navigation, enabled sections, categories and WhatsApp', () => {
    renderNavbar({
      sections: ['hero', 'upcoming_batches', 'beginner_guide', 'reviews', 'faqs'],
      onSelectCategory: vi.fn(),
    });
    expect(screen.queryByRole('navigation', { name: 'Mobile navigation' })).not.toBeInTheDocument();

    const button = openMenu();
    expect(button).toHaveAccessibleName('Close menu');
    expect(button).toHaveAttribute('aria-expanded', 'true');
    const menu = document.getElementById(button.getAttribute('aria-controls') ?? '');
    expect(menu).not.toBeNull();

    const nav = within(menu!).getByRole('navigation', { name: 'Mobile navigation' });
    expect(within(nav).getByRole('link', { name: 'All Destinations' })).toHaveAttribute(
      'href',
      '/destinations',
    );
    expect(within(nav).getByRole('link', { name: 'Upcoming Treks' })).toHaveAttribute(
      'href',
      '#upcoming-batches',
    );
    expect(within(nav).getByRole('link', { name: 'New to Trekking' })).toHaveAttribute(
      'href',
      '#beginner-guide',
    );
    expect(within(nav).getByRole('link', { name: 'Traveller Stories' })).toHaveAttribute(
      'href',
      '#traveller-stories',
    );
    expect(within(nav).getByRole('link', { name: 'FAQs' })).toHaveAttribute('href', '#faqs');
    expect(within(nav).getByRole('link', { name: 'Verify Certificate' })).toHaveAttribute(
      'href',
      '/verify-certificate',
    );

    const categories = within(menu!).getByRole('list', { name: 'Trek categories' });
    expect(within(categories).getByRole('link', { name: 'Weekend Treks' })).toBeInTheDocument();
    expect(within(categories).getByRole('link', { name: 'Himalayan Treks' })).toBeInTheDocument();

    const whatsapp = within(menu!).getByRole('link', { name: 'Chat on WhatsApp' });
    expect(whatsapp).toHaveAttribute('href', 'https://wa.me/910000000000');
    // The last thing in the menu is the full-width WhatsApp button.
    expect(menu!.lastElementChild).toBe(whatsapp);
  });

  it('hides homepage sections the layout turns off', () => {
    renderNavbar({ sections: ['hero', 'upcoming_batches', 'faqs'] });
    openMenu();
    expect(screen.getByRole('link', { name: 'FAQs' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'New to Trekking' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Traveller Stories' })).not.toBeInTheDocument();
  });

  it('offers Home and category links on pages without the homepage layout', () => {
    renderNavbar();
    openMenu();
    expect(screen.getByRole('link', { name: 'Home' })).toHaveAttribute('href', '/');
    expect(screen.queryByRole('link', { name: 'Upcoming Treks' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Weekend Treks' })).toHaveAttribute(
      'href',
      '/destinations?category=weekend',
    );
  });

  it('filters by category and closes when a category is picked', () => {
    const onSelectCategory = vi.fn();
    renderNavbar({ sections: ['upcoming_batches'], onSelectCategory });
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
    renderNavbar({ sections: ['faqs'] });

    openMenu();
    fireEvent.click(screen.getByRole('link', { name: 'FAQs' }));
    expect(screen.queryByRole('navigation', { name: 'Mobile navigation' })).not.toBeInTheDocument();

    const button = openMenu();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('navigation', { name: 'Mobile navigation' })).not.toBeInTheDocument();
    expect(button).toHaveFocus();

    openMenu();
    fireEvent.click(screen.getByTestId('mobile-menu-backdrop'));
    expect(screen.queryByRole('navigation', { name: 'Mobile navigation' })).not.toBeInTheDocument();
  });

  it('keeps service status reachable from the menu', () => {
    const onOpenStatusDrawer = vi.fn();
    renderNavbar({ onOpenStatusDrawer });
    openMenu();
    fireEvent.click(
      within(screen.getByRole('navigation', { name: 'Mobile navigation' })).getByRole('button', {
        name: 'Service Status',
      }),
    );
    expect(onOpenStatusDrawer).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: 'Open menu' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
  });
});
