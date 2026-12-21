import { ArrowDown, ArrowUp, GripVertical } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import type { BrochureSectionKey } from '../../../types/brochure';
import { completeSectionOrder, SIGNATURE_SECTIONS } from '../../../utils/brochureForm';

const LABELS = new Map(SIGNATURE_SECTIONS.map((section) => [section.key, section.label]));
const MOVE =
  'inline-flex h-11 w-11 items-center justify-center rounded-md border border-admin-gray-200 bg-white text-admin-gray-900 hover:bg-admin-gray-100 disabled:opacity-40';
const HANDLE =
  'inline-flex h-11 w-11 shrink-0 cursor-grab touch-none select-none items-center justify-center rounded-md text-admin-gray-500 hover:bg-admin-gray-100 active:cursor-grabbing';

interface SectionOrderFieldProps {
  order: BrochureSectionKey[];
  onChange: (order: BrochureSectionKey[]) => void;
}

interface DragState {
  key: BrochureSectionKey;
  mode: 'pointer' | 'keyboard';
  pointerId?: number;
}

const moveTo = (list: BrochureSectionKey[], key: BrochureSectionKey, index: number) => {
  const rest = list.filter((item) => item !== key);
  rest.splice(Math.max(0, Math.min(index, rest.length)), 0, key);
  return rest;
};

const sameOrder = (a: BrochureSectionKey[], b: BrochureSectionKey[]) =>
  a.length === b.length && a.every((key, index) => key === b[index]);

/**
 * Page order of the Signature design. Rows can be dragged by their grip with a mouse, finger or
 * pen; the grip also works from the keyboard (Space to pick up, arrows to move, Space to drop,
 * Escape to cancel), and the up/down buttons remain for one-step moves.
 */
export function SectionOrderField({ order, onChange }: SectionOrderFieldProps) {
  const [announcement, setAnnouncement] = useState('');
  const [preview, setPreview] = useState<BrochureSectionKey[] | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const rows = useRef(new Map<BrochureSectionKey, HTMLLIElement>());
  const handles = useRef(new Map<BrochureSectionKey, HTMLButtonElement>());
  const instructionsId = useId();
  const shown = preview ?? order;

  // Reordering moves DOM nodes, which can drop focus; keep it on the grip being moved by keyboard.
  useEffect(() => {
    if (drag?.mode === 'keyboard') handles.current.get(drag.key)?.focus();
  }, [drag, preview]);

  const move = (index: number, step: -1 | 1) => {
    const next = [...order];
    [next[index], next[index + step]] = [next[index + step], next[index]];
    onChange(next);
    setAnnouncement(`${LABELS.get(order[index])} moved to position ${index + step + 1}.`);
  };

  const start = (state: DragState) => {
    setDrag(state);
    setPreview(order);
  };

  const finish = (commit: boolean) => {
    if (!drag) return;
    const label = LABELS.get(drag.key);
    const final = commit && preview ? preview : order;
    if (commit && preview && !sameOrder(preview, order)) onChange(preview);
    setAnnouncement(
      commit
        ? `${label} dropped at position ${final.indexOf(drag.key) + 1}.`
        : `Move cancelled. ${label} is back at position ${order.indexOf(drag.key) + 1}.`,
    );
    setDrag(null);
    setPreview(null);
  };

  const onPointerDown = (key: BrochureSectionKey) => (event: PointerEvent<HTMLButtonElement>) => {
    if (drag || (event.pointerType === 'mouse' && event.button !== 0)) return;
    event.preventDefault();
    try {
      // Capture keeps move/up events on the grip even when the finger leaves it.
      event.currentTarget.setPointerCapture?.(event.pointerId);
    } catch {
      // Unknown pointer ids throw in some environments; dragging still works without capture.
    }
    start({ key, mode: 'pointer', pointerId: event.pointerId });
    setAnnouncement(`${LABELS.get(key)} picked up.`);
  };

  const onPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    if (drag?.mode !== 'pointer' || event.pointerId !== drag.pointerId || !preview) return;
    // Target slot = number of other rows whose vertical midpoint sits above the pointer.
    const target = preview
      .filter((key) => key !== drag.key)
      .filter((key) => {
        const rect = rows.current.get(key)?.getBoundingClientRect();
        return rect ? rect.top + rect.height / 2 < event.clientY : false;
      }).length;
    if (preview.indexOf(drag.key) !== target) setPreview(moveTo(preview, drag.key, target));
  };

  const onPointerEnd = (commit: boolean) => (event: PointerEvent<HTMLButtonElement>) => {
    if (drag?.mode !== 'pointer' || event.pointerId !== drag.pointerId) return;
    finish(commit);
  };

  const onHandleKeyDown = (key: BrochureSectionKey) => (event: KeyboardEvent<HTMLButtonElement>) => {
    const label = LABELS.get(key);
    if (drag?.mode !== 'keyboard') {
      if (drag) return;
      if (event.key === ' ' || event.key === 'Enter') {
        event.preventDefault();
        start({ key, mode: 'keyboard' });
        setAnnouncement(
          `${label} picked up at position ${order.indexOf(key) + 1} of ${order.length}. Use the up and down arrow keys to move, Space to drop, Escape to cancel.`,
        );
      }
      return;
    }
    if (drag.key !== key || !preview) return;
    const index = preview.indexOf(key);
    const targets: Record<string, number> = {
      ArrowUp: index - 1,
      ArrowDown: index + 1,
      Home: 0,
      End: preview.length - 1,
    };
    if (event.key in targets) {
      event.preventDefault();
      const target = Math.max(0, Math.min(targets[event.key], preview.length - 1));
      if (target !== index) setPreview(moveTo(preview, key, target));
      setAnnouncement(`${label}, position ${target + 1} of ${preview.length}.`);
    } else if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault();
      finish(true);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      finish(false);
    }
  };

  return (
    <fieldset className="flex flex-col gap-gutter-xs">
      <legend className="mb-gutter-xs font-label text-label-lg text-admin-gray-900">
        Page order
      </legend>
      <p className="font-body text-body-sm text-admin-gray-500">
        The cover and the journey come first and the closing page last. Pages that are switched off
        or empty are skipped. Drag a page by its grip, or use the arrows.
      </p>
      <p id={instructionsId} className="sr-only">
        Press Space or Enter to pick up a page, the up and down arrow keys to move it, Space or
        Enter to drop it, or Escape to cancel.
      </p>
      <ol className="flex flex-col gap-1.5">
        {shown.map((key, index) => {
          const label = LABELS.get(key);
          const dragging = drag?.key === key;
          return (
            <li
              key={key}
              ref={(node) => {
                if (node) rows.current.set(key, node);
                else rows.current.delete(key);
              }}
              data-dragging={dragging || undefined}
              className={`flex items-center gap-2 rounded-md border bg-white py-1 pl-1 pr-1 font-body text-body-md text-admin-gray-900 ${
                dragging ? 'border-admin-gray-900 shadow-md' : 'border-admin-gray-200'
              }`}
            >
              <button
                type="button"
                ref={(node) => {
                  if (node) handles.current.set(key, node);
                  else handles.current.delete(key);
                }}
                aria-label={`Drag ${label}`}
                aria-roledescription="draggable page"
                aria-describedby={instructionsId}
                onPointerDown={onPointerDown(key)}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerEnd(true)}
                onPointerCancel={onPointerEnd(false)}
                onKeyDown={onHandleKeyDown(key)}
                onBlur={(event) => {
                  // A null relatedTarget is the node being moved, not the user tabbing away.
                  if (drag?.mode === 'keyboard' && drag.key === key && event.relatedTarget) {
                    finish(true);
                  }
                }}
                className={HANDLE}
              >
                <GripVertical className="h-4 w-4" aria-hidden="true" />
              </button>
              <span className="w-5 tabular-nums text-admin-gray-500">{index + 1}</span>
              <span className="min-w-0 flex-1">{label}</span>
              <button
                type="button"
                aria-label={`Move ${label} up`}
                disabled={index === 0 || drag !== null}
                onClick={() => move(index, -1)}
                className={MOVE}
              >
                <ArrowUp className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label={`Move ${label} down`}
                disabled={index === shown.length - 1 || drag !== null}
                onClick={() => move(index, 1)}
                className={MOVE}
              >
                <ArrowDown className="h-4 w-4" aria-hidden="true" />
              </button>
            </li>
          );
        })}
      </ol>
      <button
        type="button"
        disabled={drag !== null}
        onClick={() => {
          onChange(completeSectionOrder());
          setAnnouncement('Usual page order restored.');
        }}
        className="min-h-[44px] self-start rounded-md border border-admin-gray-200 px-gutter-sm font-label text-label-sm disabled:opacity-40"
      >
        Use the usual order
      </button>
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </fieldset>
  );
}
