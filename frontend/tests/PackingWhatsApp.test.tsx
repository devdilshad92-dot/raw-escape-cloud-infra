import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { PackingChecklist } from '../src/components/booking/PackingChecklist';
import { packingListToText, parsePackingListText } from '../src/utils/packingList';
import { buildTripEnquiryMessage, buildWhatsAppPrefillUrl } from '../src/utils/whatsappPrefill';

const GROUPS = [
  { category: 'Clothing', items: ['Fleece jacket', 'Rain poncho'] },
  { category: 'Documents', items: ['Government ID'] },
];

describe('packing list text format', () => {
  it('round-trips categories and items, ignoring blank lines', () => {
    const text = '# Clothing\n Fleece jacket \n\nRain poncho\n## Documents\nGovernment ID\n';
    expect(parsePackingListText(text)).toEqual({ ok: true, value: GROUPS });
    expect(packingListToText(GROUPS)).toBe(
      '# Clothing\nFleece jacket\nRain poncho\n# Documents\nGovernment ID',
    );
    expect(parsePackingListText('   ')).toEqual({ ok: true, value: [] });
  });

  it.each([
    ['Torch', /Start the packing list/],
    ['#\nTorch', /needs a category name/],
    ['# Gear', /at least one item under "Gear"/],
    [`# Gear\n${'x'.repeat(121)}`, /120 characters/],
    [`# Gear\n${Array.from({ length: 41 }, (_, i) => `item ${i}`).join('\n')}`, /more than 40/],
    [Array.from({ length: 13 }, (_, i) => `# G${i}\nx`).join('\n'), /at most 12/],
  ])('rejects %#', (text, message) => {
    const result = parsePackingListText(text);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(message);
  });
});

describe('WhatsApp prefill', () => {
  it('adds the message to click-to-chat links only', () => {
    const message = 'Hi! 2 travellers & more';
    expect(buildWhatsAppPrefillUrl('https://wa.me/910000000000', message)).toBe(
      'https://wa.me/910000000000?text=Hi%21+2+travellers+%26+more',
    );
    expect(
      buildWhatsAppPrefillUrl('https://api.whatsapp.com/send?phone=910000000000', message),
    ).toContain('phone=910000000000&text=Hi%21');
    // Existing text is replaced rather than duplicated.
    expect(buildWhatsAppPrefillUrl('https://wa.me/91000?text=old', 'new')).toBe(
      'https://wa.me/91000?text=new',
    );
    expect(buildWhatsAppPrefillUrl('https://chat.whatsapp.com/ABC', message)).toBe(
      'https://chat.whatsapp.com/ABC',
    );
    expect(buildWhatsAppPrefillUrl('not a url', message)).toBe('not a url');
  });

  it('names the trip, departure, and group size', () => {
    expect(
      buildTripEnquiryMessage({
        siteTitle: 'Raw Escape',
        tripTitle: 'Netravathi Peak Trek',
        batchDates: '19 Dec 2026 – 20 Dec 2026',
        batchCode: 'Batch #38',
        travellers: 3,
      }),
    ).toBe(
      "Hi Raw Escape! I'm interested in Netravathi Peak Trek for the 19 Dec 2026 – 20 Dec 2026 departure (Batch #38). We are 3 travellers. Could you share the details?",
    );
    expect(buildTripEnquiryMessage({ tripTitle: 'Goa', travellers: 1 })).toBe(
      "Hi! I'm interested in Goa. We are 1 traveller. Could you share the details?",
    );
  });
});

describe('<PackingChecklist>', () => {
  afterEach(() => {
    window.localStorage.clear();
  });

  it('tracks progress and remembers ticked items per booking', () => {
    const { unmount } = render(<PackingChecklist bookingReference="RE-PACK1" groups={GROUPS} />);
    expect(screen.getByTestId('packing-progress')).toHaveTextContent('0 of 3 packed');

    fireEvent.click(screen.getByLabelText('Fleece jacket'));
    fireEvent.click(screen.getByLabelText('Government ID'));
    expect(screen.getByTestId('packing-progress')).toHaveTextContent('2 of 3 packed');
    expect(screen.getByRole('progressbar', { name: 'Packing progress' })).toHaveAttribute(
      'aria-valuenow',
      '67',
    );
    unmount();

    render(<PackingChecklist bookingReference="RE-PACK1" groups={GROUPS} />);
    expect(screen.getByLabelText('Fleece jacket')).toBeChecked();
    expect(screen.getByLabelText('Rain poncho')).not.toBeChecked();
  });

  it('ignores corrupt stored state', () => {
    window.localStorage.setItem('raw-escape:packing:RE-PACK2', '{not json');
    render(<PackingChecklist bookingReference="RE-PACK2" groups={GROUPS} />);
    expect(screen.getByTestId('packing-progress')).toHaveTextContent('0 of 3 packed');
  });
});
