import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { Footer } from '../src/components/landing/Footer';
import { Navbar } from '../src/components/landing/Navbar';
import type { PublicServiceStatus, SiteSettings } from '../src/types/landing';

const SETTINGS: SiteSettings = {
  siteTitle: 'Raw Escape',
  tagline: 'Tours & Expeditions',
  footerSummary: 'Raw Escape',
  whatsappUrl: 'https://wa.me/910000000000',
  socialLinks: [],
};
const STATUS: PublicServiceStatus = { state: 'operational', summary: 'ok', lastCheckedAt: null };

describe('mobile layout', () => {
  it('pads the footer on phones so the floating WhatsApp button cannot cover its links', () => {
    const { rerender } = render(
      <MemoryRouter><Footer siteSettings={SETTINGS} serviceStatus={STATUS} onOpenStatusDrawer={vi.fn()} /></MemoryRouter>,
    );
    expect(screen.getByTestId('footer-content')).toHaveClass('pb-gutter-xl');
    expect(screen.getByTestId('footer-content')).not.toHaveClass('pb-24');

    rerender(
      <MemoryRouter><Footer
        siteSettings={SETTINGS}
        serviceStatus={STATUS}
        onOpenStatusDrawer={vi.fn()}
        clearFloatingButton
      /></MemoryRouter>,
    );
    expect(screen.getByTestId('footer-content')).toHaveClass('pb-24', 'md:pb-gutter-xl');
  });

  it('keeps the sticky header at top-0 so it never shifts over the content below', () => {
    render(
      <MemoryRouter>
        <Navbar siteSettings={SETTINGS} serviceStatus={STATUS} onOpenStatusDrawer={vi.fn()} />
      </MemoryRouter>,
    );
    const wrapper = screen.getByRole('banner').parentElement!;
    expect(wrapper).toHaveClass('sticky', 'top-0', 'pt-gutter-sm');
    expect(wrapper.className).not.toMatch(/\btop-3\b/);
    // Compact pill padding on phones, roomier from tablet width.
    expect(screen.getByRole('banner')).toHaveClass('py-2', 'px-3.5', 'md:py-gutter-md');
  });
});
