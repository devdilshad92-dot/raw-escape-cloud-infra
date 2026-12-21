import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { SectionOrderField } from '../src/components/admin/brochure/SectionOrderField';
import { completeSectionOrder } from '../src/utils/brochureForm';

const ROW_HEIGHT = 50;

beforeAll(() => {
  // jsdom may not ship PointerEvent; MouseEvent carries clientY/button, so extend it.
  if (typeof window.PointerEvent === 'undefined') {
    class PointerEventPolyfill extends MouseEvent {
      pointerId: number;
      pointerType: string;
      constructor(type: string, init: PointerEventInit = {}) {
        super(type, init);
        this.pointerId = init.pointerId ?? 1;
        this.pointerType = init.pointerType ?? 'mouse';
      }
    }
    window.PointerEvent = PointerEventPolyfill as unknown as typeof PointerEvent;
  }
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** Lay rows out top to bottom by their current DOM position. */
function mockRowLayout() {
  const original = HTMLElement.prototype.getBoundingClientRect;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    if (this.tagName !== 'LI' || !this.parentElement) return original.call(this);
    const top = Array.from(this.parentElement.children).indexOf(this) * ROW_HEIGHT;
    return {
      top,
      bottom: top + ROW_HEIGHT,
      height: ROW_HEIGHT,
      left: 0,
      right: 300,
      width: 300,
      x: 0,
      y: top,
      toJSON: () => ({}),
    } as DOMRect;
  });
}

const rowLabels = () =>
  within(screen.getByRole('list'))
    .getAllByRole('listitem')
    .map((row) => row.textContent?.replace(/^\d+/, ''));

function setup() {
  const onChange = vi.fn();
  render(<SectionOrderField order={completeSectionOrder()} onChange={onChange} />);
  return onChange;
}

describe('SectionOrderField reordering', () => {
  it('keeps the one-step move buttons and the reset control', () => {
    const onChange = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Move Itinerary up' }));
    expect(onChange).toHaveBeenLastCalledWith(
      completeSectionOrder(['itinerary', 'moments']),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Use the usual order' }));
    expect(onChange).toHaveBeenLastCalledWith(completeSectionOrder());
  });

  it('moves a page with the keyboard and commits only on drop', () => {
    const onChange = setup();
    const handle = screen.getByRole('button', { name: 'Drag Itinerary' });
    handle.focus();

    fireEvent.keyDown(handle, { key: ' ' });
    fireEvent.keyDown(handle, { key: 'ArrowDown' });
    fireEvent.keyDown(handle, { key: 'ArrowDown' });

    expect(rowLabels().slice(0, 4)).toEqual([
      'Photo moments',
      'Stays',
      'Inclusions and exclusions',
      'Itinerary',
    ]);
    expect(onChange).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Drag Itinerary' }));

    fireEvent.keyDown(screen.getByRole('button', { name: 'Drag Itinerary' }), { key: ' ' });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(
      completeSectionOrder(['moments', 'stays', 'inclusions', 'itinerary']),
    );
    expect(screen.getByText(/Itinerary dropped at position 4/)).toBeTruthy();
  });

  it('cancels a keyboard move with Escape and restores the order', () => {
    const onChange = setup();
    const handle = screen.getByRole('button', { name: 'Drag Stays' });
    handle.focus();
    fireEvent.keyDown(handle, { key: 'Enter' });
    fireEvent.keyDown(handle, { key: 'Home' });
    expect(rowLabels()[0]).toBe('Stays');

    fireEvent.keyDown(screen.getByRole('button', { name: 'Drag Stays' }), { key: 'Escape' });
    expect(onChange).not.toHaveBeenCalled();
    expect(rowLabels()[2]).toBe('Stays');
    expect(screen.getByText(/Move cancelled/)).toBeTruthy();
  });

  it('drags a page by touch pointer and drops it where released', () => {
    mockRowLayout();
    const onChange = setup();
    const handle = screen.getByRole('button', { name: 'Drag Photo moments' });

    fireEvent.pointerDown(handle, { pointerId: 7, pointerType: 'touch', clientY: 25 });
    fireEvent.pointerMove(handle, { pointerId: 7, pointerType: 'touch', clientY: 180 });
    expect(rowLabels()[3]).toBe('Photo moments');
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.pointerUp(handle, { pointerId: 7, pointerType: 'touch', clientY: 180 });
    expect(onChange).toHaveBeenCalledWith(
      completeSectionOrder(['itinerary', 'stays', 'inclusions', 'moments']),
    );
  });

  it('discards a pointer drag when the browser cancels it', () => {
    mockRowLayout();
    const onChange = setup();
    const handle = screen.getByRole('button', { name: 'Drag Photo moments' });

    fireEvent.pointerDown(handle, { pointerId: 3, pointerType: 'touch', clientY: 25 });
    fireEvent.pointerMove(handle, { pointerId: 3, pointerType: 'touch', clientY: 130 });
    fireEvent.pointerCancel(handle, { pointerId: 3, pointerType: 'touch' });

    expect(onChange).not.toHaveBeenCalled();
    expect(rowLabels()[0]).toBe('Photo moments');
  });
});
