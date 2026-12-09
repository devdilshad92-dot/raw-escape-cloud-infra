import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PaymentHelpLink } from '../src/components/booking/PaymentHelpLink';

describe('<PaymentHelpLink>', () => {
  it('prefills a WhatsApp message with the booking reference', () => {
    render(
      <PaymentHelpLink whatsappUrl="https://wa.me/910000000000" bookingReference="RE-HELP1234" />,
    );
    const link = screen.getByRole('link', { name: 'Questions? WhatsApp us' });
    expect(link).toHaveAttribute('target', '_blank');
    const href = new URL(link.getAttribute('href') ?? '');
    expect(href.searchParams.get('text')).toBe(
      'Hi, I need help with the payment for booking RE-HELP1234.',
    );
  });

  it('renders nothing when WhatsApp is not configured', () => {
    const { container } = render(
      <PaymentHelpLink whatsappUrl={null} bookingReference="RE-HELP1234" />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
