import type { HotelDisclosure } from '../../../types/brochure';
import {
  CUSTOMIZER_LIMITS,
  HOTEL_DISCLOSURES,
  type HotelDraft,
} from '../../../utils/brochureCustomizer';

interface HotelStayFieldsProps {
  index: number;
  row: HotelDraft;
  onChange: (patch: Partial<HotelDraft>) => void;
  onRemove: () => void;
}

const INPUT_CLASS =
  'min-h-[44px] w-full rounded-md border border-admin-gray-200 bg-white px-2 text-body-md';
const LABEL_CLASS = 'flex flex-col gap-1 font-label text-label-sm text-admin-gray-700';

/** One stay: what staff know about it, and how much of that customers may see. */
export function HotelStayFields({ index, row, onChange, onRemove }: HotelStayFieldsProps) {
  const L = CUSTOMIZER_LIMITS;
  const name = `Hotel ${index + 1}`;
  const named = row.disclosure !== 'CATEGORY_ONLY';

  const field = (
    key: Exclude<keyof HotelDraft, 'disclosure'>,
    label: string,
    max: number,
    placeholder = '',
  ) => (
    <label className={LABEL_CLASS}>
      {label}
      <input
        type="text"
        aria-label={`${name} ${label.toLowerCase()}`}
        maxLength={max}
        placeholder={placeholder}
        value={row[key]}
        onChange={(e) => onChange({ [key]: e.target.value })}
        className={INPUT_CLASS}
      />
    </label>
  );

  return (
    <fieldset className="flex flex-col gap-gutter-xs rounded-md border border-admin-gray-200 bg-white p-gutter-sm">
      <legend className="px-1 font-label text-label-sm text-admin-gray-900">{name}</legend>
      <div className="grid grid-cols-2 gap-gutter-xs md:grid-cols-4">
        {field('city', 'City', L.maxHotelCity)}
        <label className={LABEL_CLASS}>
          Nights
          <input
            type="number"
            min={0}
            max={L.maxHotelNights}
            step={1}
            aria-label={`${name} nights`}
            value={row.nightsText}
            onChange={(e) => onChange({ nightsText: e.target.value })}
            className={INPUT_CLASS}
          />
        </label>
        {field('propertyCategory', 'Category', L.maxHotelCategory, 'Boutique lodge')}
        {field('roomBasis', 'Room basis', L.maxRoomBasis, 'Twin sharing')}
        {field('mealPlan', 'Meal plan', L.maxMealPlan, 'Breakfast and dinner')}
        {field('amenitiesText', 'Amenities', 360, 'Hot water, Local meals')}
        <div className="col-span-2">
          {field('propertyName', 'Property name', L.maxHotelName, 'Internal, never printed')}
        </div>
      </div>

      <label className={LABEL_CLASS}>
        What customers see
        <select
          aria-label={`${name} disclosure`}
          value={row.disclosure}
          onChange={(e) => onChange({ disclosure: e.target.value as HotelDisclosure })}
          className={INPUT_CLASS}
        >
          {HOTEL_DISCLOSURES.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </label>

      {named && (
        <div className="grid grid-cols-1 gap-gutter-xs md:grid-cols-2">
          {field('displayName', 'Public name', L.maxHotelName)}
          {field('imageUrl', 'Approved photo URL', 500, 'https://')}
          <div className="md:col-span-2">
            {field('description', 'Short description', L.maxHotelDescription)}
          </div>
          {row.disclosure === 'CONFIRMED' && (
            <>
              {field('checkIn', 'Check-in', L.maxHotelTime, '2 PM')}
              {field('checkOut', 'Check-out', L.maxHotelTime, '10 AM')}
            </>
          )}
        </div>
      )}

      <button
        type="button"
        aria-label={`Remove ${name.toLowerCase()}`}
        onClick={onRemove}
        className="min-h-[44px] self-start font-mono text-mono-sm text-error"
      >
        Remove
      </button>
    </fieldset>
  );
}
