import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { AdminBrochureBrandingFieldset } from '../src/components/admin/AdminBrochureBrandingFieldset';
import { BrochureCustomerSettingsPanel } from '../src/components/admin/brochureStudio/BrochureCustomerSettingsPanel';
import { BrochureEditionsPanel } from '../src/components/admin/brochureStudio/BrochureEditionsPanel';
import { BrochureChecks } from '../src/components/admin/brochure/BrochureChecks';
import { HotelStayFields } from '../src/components/admin/brochure/HotelStayFields';
import { PhotoQualityList } from '../src/components/admin/brochure/PhotoQualityList';
import { FocalPointEditor } from '../src/components/admin/FocalPointEditor';
import type { BrochureCopy, FocalPoint } from '../src/types/brochure';
import { brochureBrandingPayload } from '../src/utils/brochureBranding';
import { EMPTY_HOTEL, type HotelDraft } from '../src/utils/brochureCustomizer';
import { buildBrochureRequest, initialBrochureForm } from '../src/utils/brochureForm';
import type { AdminSettingsPayload, AdminTrip } from '../src/types/admin';

function Focal({ start = null, spy }: { start?: FocalPoint | null; spy: (p: FocalPoint | null) => void }) {
  const [value, setValue] = useState<FocalPoint | null>(start);
  return (
    <FocalPointEditor
      src="/media/a.jpg"
      value={value}
      onChange={(next) => {
        spy(next);
        setValue(next);
      }}
    />
  );
}

describe('focal point editor', () => {
  it('picks a point by click and drag, previews the crop and resets', () => {
    const spy = vi.fn();
    const { container } = render(<Focal spy={spy} />);
    const reset = screen.getByRole('button', { name: 'Reset to centre' });
    expect(reset).toBeDisabled();

    const handle = screen.getByRole('button', { name: /^Focal point: 50% across, 50% down/ });
    const frame = handle.parentElement!;
    frame.getBoundingClientRect = () =>
      ({ left: 100, top: 50, width: 200, height: 100 }) as DOMRect;

    // jsdom has no PointerEvent, so the coordinates travel on a mouse event.
    const pointer = (type: string, init: MouseEventInit) =>
      fireEvent(frame, new MouseEvent(type, { bubbles: true, ...init }));
    pointer('pointerdown', { clientX: 150, clientY: 125, buttons: 1 });
    expect(spy).toHaveBeenLastCalledWith({ x: 0.25, y: 0.75 });
    const crops = container.querySelectorAll<HTMLImageElement>('figure img');
    expect(crops).toHaveLength(3);
    expect(crops[0].style.objectPosition).toBe('25% 75%');

    pointer('pointermove', { clientX: 900, clientY: 50, buttons: 1 });
    expect(spy).toHaveBeenLastCalledWith({ x: 1, y: 0 });
    pointer('pointermove', { clientX: 120, clientY: 60, buttons: 0 });
    expect(spy).toHaveBeenCalledTimes(2);

    fireEvent.click(reset);
    expect(spy).toHaveBeenLastCalledWith(null);
  });

  it('moves with the arrow keys and stops at the edge', () => {
    const spy = vi.fn();
    render(<Focal start={{ x: 0.98, y: 0.5 }} spy={spy} />);
    const handle = screen.getByRole('button', { name: /^Focal point/ });
    fireEvent.keyDown(handle, { key: 'ArrowRight' });
    expect(spy).toHaveBeenLastCalledWith({ x: 1, y: 0.5 });
    fireEvent.keyDown(handle, { key: 'ArrowUp' });
    expect(spy).toHaveBeenLastCalledWith({ x: 1, y: 0.45 });
    fireEvent.keyDown(handle, { key: 'a' });
    expect(spy).toHaveBeenCalledTimes(2);
  });
});

describe('document overrides', () => {
  it('sends the crop and itinerary layout only when they were chosen', () => {
    const form = initialBrochureForm({ brochureTheme: 'SIGNATURE_EDITORIAL' } as AdminTrip);
    expect(form.template).toBe('signature_editorial');
    const plain = buildBrochureRequest(form);
    expect(plain.ok && plain.request).not.toHaveProperty('coverFocalPoint');
    expect(plain.ok && plain.request).not.toHaveProperty('itineraryDensity');
    const chosen = buildBrochureRequest({
      ...form,
      coverFocalPoint: { x: 0.2, y: 0.3 },
      itineraryDensity: 'compact',
    });
    expect(chosen.ok && chosen.request).toMatchObject({
      coverFocalPoint: { x: 0.2, y: 0.3 },
      itineraryDensity: 'compact',
    });
  });
});

describe('photo checks', () => {
  it('rates each photo and admits when the size is unknown', () => {
    render(
      <PhotoQualityList
        photos={[
          { placement: 'Cover', url: '/media/a.jpg', width: 1920, height: 1280, effectiveDpi: 109, rating: 'limited' },
          { placement: 'Day 1', url: 'https://x.test/b.jpg', width: null, height: null, effectiveDpi: null, rating: null },
        ]}
      />,
    );
    expect(screen.getByText('Limited, 109 DPI')).toBeInTheDocument();
    expect(screen.getByText('Unknown (not in the media library)')).toBeInTheDocument();
  });

  it('shows two findings with the same code without a key clash', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const issue = { code: 'photo_low_resolution', section: 'itinerary', severity: 'suggestion' as const };
    render(
      <BrochureChecks
        issues={[
          { ...issue, message: 'Day 1 photo is small.' },
          { ...issue, message: 'Day 2 photo is small.' },
        ]}
        error={null}
        isLoading={false}
      />,
    );
    expect(screen.getByText('Day 1 photo is small.')).toBeInTheDocument();
    expect(screen.getByText('Day 2 photo is small.')).toBeInTheDocument();
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });
});

describe('hotel stay fields', () => {
  it('asks for the public name only once a stay may be named', () => {
    function Host() {
      const [row, setRow] = useState<HotelDraft>(EMPTY_HOTEL);
      return (
        <HotelStayFields
          index={0}
          row={row}
          onChange={(patch) => setRow((r) => ({ ...r, ...patch }))}
          onRemove={vi.fn()}
        />
      );
    }
    render(<Host />);
    expect(screen.queryByLabelText('Hotel 1 public name')).not.toBeInTheDocument();
    const mode = screen.getByLabelText('Hotel 1 disclosure');
    fireEvent.change(mode, { target: { value: 'INDICATIVE' } });
    expect(screen.getByLabelText('Hotel 1 public name')).toBeInTheDocument();
    expect(screen.queryByLabelText('Hotel 1 check-in')).not.toBeInTheDocument();
    fireEvent.change(mode, { target: { value: 'CONFIRMED' } });
    expect(screen.getByLabelText('Hotel 1 check-in')).toBeInTheDocument();
  });
});

describe('Signature headings in settings', () => {
  it('edits one heading, keeps the others and saves them all', () => {
    const copy = { introHeading: 'The journey', closingHeading: 'See you out there' } as BrochureCopy;
    const draft = { brochureCopy: copy, brochurePhones: [] } as unknown as AdminSettingsPayload;
    const onChange = vi.fn();
    render(
      <AdminBrochureBrandingFieldset
        draft={draft}
        onChange={onChange}
      />,
    );
    fireEvent.change(screen.getByLabelText('Introduction heading'), { target: { value: 'Why go' } });
    expect(onChange).toHaveBeenCalledWith({ brochureCopy: { ...copy, introHeading: 'Why go' } });
    const payload = brochureBrandingPayload(draft);
    expect(payload.ok && payload.value.brochureCopy).toEqual(copy);
  });

  it('toggles, reorders, resets the picker list and edits section copy', () => {
    function Host() {
      const [draft, setDraft] = useState<AdminSettingsPayload>(
        { brochurePhones: [] } as unknown as AdminSettingsPayload,
      );
      return (
        <>
          <BrochureCustomerSettingsPanel
            draft={draft}
            onChange={(patch) => setDraft((prev) => ({ ...prev, ...patch }))}
            trips={[]}
            getToken={async () => 'tok'}
          />
          <BrochureEditionsPanel
            draft={draft}
            onChange={(patch) => setDraft((prev) => ({ ...prev, ...patch }))}
            trips={[]}
            getToken={async () => 'tok'}
            onOpenInStudio={() => {}}
          />
          <pre data-testid="draft">{JSON.stringify(draft)}</pre>
        </>
      );
    }
    render(<Host />);
    const section = screen.getByTestId('trip-brochure-section-settings');
    const read = () => JSON.parse(screen.getByTestId('draft').textContent || '{}');

    // Toggle section visibility off.
    fireEvent.click(screen.getByLabelText('Show the brochure section on trip pages'));
    expect(read().brochureSectionEnabled).toBe(false);

    // Move Desert Royal earlier from default index 1 -> explicit list with Desert Royal first.
    fireEvent.click(screen.getByRole('button', { name: 'Move Desert Royal earlier' }));
    expect(read().brochurePickerTemplates[0]).toBe('DESERT_ROYAL');
    expect(read().brochurePickerTemplates[1]).toBe('EMERALD_EXPEDITION');
    expect(read().brochurePickerTemplates).not.toContain('SIGNATURE_EDITORIAL');

    // Hide Desert Royal (Emerald Expedition is the default Top Pick, so hiding Desert Royal succeeds).
    fireEvent.click(screen.getByRole('switch', { name: 'Desert Royal customer visible' }));
    expect(read().brochurePickerTemplates).not.toContain('DESERT_ROYAL');

    // Reset back to null.
    fireEvent.click(screen.getByRole('button', { name: 'Reset to default' }));
    expect(read().brochurePickerTemplates).toBeNull();

    // Edit copy inputs and clear back to null.
    fireEvent.change(screen.getByLabelText('Section heading'), { target: { value: 'PDF Guide' } });
    fireEvent.change(screen.getByLabelText(/^Description/), { target: { value: 'See {trip}' } });
    expect(read().brochureSectionCopy).toEqual({
      heading: 'PDF Guide',
      description: 'See {trip}',
      downloadLabel: null,
      tripDesignLabel: null,
      eyebrow: null,
      alternativesLabel: null,
      viewAllLabel: null,
      notice: null,
    });
    fireEvent.change(screen.getByLabelText('Section heading'), { target: { value: '' } });
    expect(read().brochureSectionCopy.heading).toBeNull();

    expect(section).toHaveTextContent("The trip's own design is always offered first.");
  });
});
