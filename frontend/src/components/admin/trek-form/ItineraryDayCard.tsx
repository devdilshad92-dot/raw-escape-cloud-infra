import { ArrowDown, ArrowUp, ChevronDown, Copy, Plus, Trash2 } from 'lucide-react';
import { useEffect, useId, useState, type RefCallback } from 'react';
import type { LocationSummary } from '../../../types/locations';
import type { FormOptionGroup, FormOptionItem } from '../../../types/trekForm';
import {
  MAX_DAY_DURATION_HOURS,
  MAX_DAY_NOTES_LENGTH,
  MAX_DAY_TAG_LENGTH,
  MAX_DAY_TERRAIN,
  MAX_DAY_TRANSPORT,
  MAX_DAY_WAYPOINTS,
  MAX_ITINERARY_MEALS,
  MAX_MEAL_LENGTH,
} from '../../../types/trekForm';
import {
  MAX_DAY_ALTITUDE_FT,
  MAX_DAY_ALTITUDE_M,
  MAX_DAY_DISTANCE_KM,
  MAX_DAY_ELEVATION_M,
  MAX_DAY_STAY_LENGTH,
  MIN_DAY_ELEVATION_M,
  computeDayAltitudeM,
  createDayDraftId,
  formatAltitudeInputValue,
  isDayEmpty,
  metresToExactFeet,
  otherUnitAltitudeLabel,
  waypointExceedsDayAltitude,
  type AltitudeUnit,
  type DayPlaceDraft,
  type ItineraryDayDraft,
} from '../../../utils/elevationProfile';
import { LocationPicker } from '../locations/LocationPicker';
import { OptionMultiSelect, OptionSingleCombobox } from './OptionMultiSelect';

interface DayPlaceFieldProps {
  label: string;
  value: DayPlaceDraft | null | undefined;
  onChange: (next: DayPlaceDraft | null, pickedPlace?: LocationSummary | null) => void;
  getToken: () => Promise<string | null>;
  adminId?: string;
  onRemove?: () => void;
}

function DayPlaceField({
  label,
  value,
  onChange,
  getToken,
  adminId,
  onRemove,
}: DayPlaceFieldProps) {
  const name = value?.name ?? '';
  const elevationText = value?.elevationText ?? '';
  const locationId = value?.locationId ?? null;
  const isPrivateOrUnverified =
    Boolean(locationId) && (value?.isPublic === false || value?.status === 'REVIEW');

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-admin-gray-200 bg-admin-gray-50/70 p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="font-label text-label-sm font-semibold text-admin-gray-800">{label}</span>
        {onRemove && (
          <button
            type="button"
            onClick={onRemove}
            aria-label={`Remove ${label}`}
            className="inline-flex min-h-[44px] items-center gap-1 rounded-lg px-2 text-xs font-medium text-error hover:bg-error-container"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            Remove
          </button>
        )}
      </div>

      <LocationPicker
        label={`${label} saved place (optional)`}
        value={locationId}
        getToken={getToken}
        adminId={adminId}
        onChange={(place) => {
          if (!place) {
            onChange(
              name.trim() || elevationText.trim()
                ? { ...value, locationId: null, name, elevationText, isPublic: null, status: null }
                : null,
              null,
            );
            return;
          }
          onChange(
            {
              draftId: value?.draftId ?? createDayDraftId('wp'),
              locationId: place.id,
              name: place.name,
              // Never keep the height of the place that was linked before this one.
              elevationText:
                place.elevationM != null ? String(place.elevationM) : locationId ? '' : elevationText,
              isPublic: place.isPublic,
              status: place.status,
            },
            place,
          );
        }}
      />

      {isPrivateOrUnverified && (
        <p className="text-xs font-medium text-warning">
          This name will appear on the trek page.
        </p>
      )}

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <label className="flex flex-col gap-1 sm:col-span-2">
          <span className="font-label text-label-sm text-admin-gray-500">{label} name</span>
          <input
            type="text"
            maxLength={150}
            value={name}
            placeholder="Or type a place name"
            onChange={(e) => {
              const nextName = e.target.value;
              if (!nextName && !elevationText && !locationId) {
                onChange(null);
              } else {
                onChange({
                  draftId: value?.draftId ?? createDayDraftId('wp'),
                  locationId,
                  name: nextName,
                  elevationText,
                  isPublic: value?.isPublic,
                  status: value?.status,
                });
              }
            }}
            className="studio-raw min-h-[44px] rounded-md border border-admin-gray-200 bg-white px-2.5 text-base md:text-body-sm text-admin-gray-900"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="font-label text-label-sm text-admin-gray-500">Elevation (m)</span>
          <input
            type="number"
            inputMode="numeric"
            min={MIN_DAY_ELEVATION_M}
            max={MAX_DAY_ELEVATION_M}
            step={1}
            value={elevationText}
            placeholder="Optional"
            onChange={(e) => {
              const nextElev = e.target.value;
              if (!name && !nextElev && !locationId) {
                onChange(null);
              } else {
                onChange({
                  draftId: value?.draftId ?? createDayDraftId('wp'),
                  locationId,
                  name,
                  elevationText: nextElev,
                  isPublic: value?.isPublic,
                  status: value?.status,
                });
              }
            }}
            className="studio-raw min-h-[44px] rounded-md border border-admin-gray-200 bg-white px-2.5 font-mono text-base md:text-body-sm tabular-nums text-admin-gray-900"
          />
        </label>
      </div>
    </div>
  );
}

export interface ItineraryDayCardProps {
  day: ItineraryDayDraft;
  index: number;
  total: number;
  altitudeUnit: AltitudeUnit;
  hasProblem?: boolean;
  cardRef?: RefCallback<HTMLElement>;
  getToken: () => Promise<string | null>;
  adminId?: string;
  optionGroups: Partial<Record<FormOptionGroup, FormOptionItem[]>>;
  optionsError?: boolean;
  onRequestOptions?: () => void;
  onSaveGlobalOption?: (group: FormOptionGroup, label: string) => Promise<FormOptionItem | null>;
  onOpenOptionsManager?: (group: FormOptionGroup) => void;
  onChange: (next: ItineraryDayDraft) => void;
  onMove: (delta: -1 | 1) => void;
  onDuplicate: () => void;
  onRemove: () => void;
}

export function ItineraryDayCard({
  day,
  index,
  total,
  altitudeUnit,
  hasProblem = false,
  cardRef,
  getToken,
  adminId,
  optionGroups,
  optionsError = false,
  onRequestOptions,
  onSaveGlobalOption,
  onOpenOptionsManager,
  onChange,
  onMove,
  onDuplicate,
  onRemove,
}: ItineraryDayCardProps) {
  const dayNum = index + 1;
  const headingId = useId();
  const bodyId = useId();
  const [isOpen, setIsOpen] = useState(true);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [suggestedAltitudeM, setSuggestedAltitudeM] = useState<number | null>(null);
  // Closed at first: each linked place loads its details, which adds up over a long trek.
  const [showPlaces, setShowPlaces] = useState(false);

  // A day with a problem opens itself automatically.
  useEffect(() => {
    if (hasProblem) setIsOpen(true);
  }, [hasProblem]);

  const setPatch = (patch: Partial<ItineraryDayDraft>) => onChange({ ...day, ...patch });

  const displayAltitude = formatAltitudeInputValue(day, altitudeUnit);
  const otherUnitText = otherUnitAltitudeLabel(day, altitudeUnit);
  const waypoints = day.waypoints ?? [];
  const placeNames = [day.start, day.highestPoint, ...waypoints, day.end]
    .map((place) => place?.name.trim())
    .filter(Boolean);

  const handleHighestPointChange = (
    next: DayPlaceDraft | null,
    pickedPlace?: LocationSummary | null,
  ) => {
    const patch: Partial<ItineraryDayDraft> = { highestPoint: next };
    if (pickedPlace && typeof pickedPlace.elevationM === 'number' && pickedPlace.elevationM >= 0) {
      const elevM = pickedPlace.elevationM;
      if (day.altitudeText.trim() === '') {
        patch.altitudeText =
          altitudeUnit === 'm' ? String(elevM) : String(metresToExactFeet(elevM));
        patch.altitudeUnit = altitudeUnit;
        setSuggestedAltitudeM(null);
      } else {
        const currentM = computeDayAltitudeM(day);
        if (currentM === null || currentM !== elevM) {
          setSuggestedAltitudeM(elevM);
        } else {
          setSuggestedAltitudeM(null);
        }
      }
    } else if (!next) {
      setSuggestedAltitudeM(null);
    }
    setPatch(patch);
  };

  const applySuggestedAltitude = (elevM: number) => {
    setPatch({
      altitudeText: altitudeUnit === 'm' ? String(elevM) : String(metresToExactFeet(elevM)),
      altitudeUnit,
    });
    setSuggestedAltitudeM(null);
  };

  const handleRemoveClick = () => {
    if (isDayEmpty(day)) {
      onRemove();
      return;
    }
    setConfirmRemove(true);
  };

  const titleLabel = day.title.trim() ? day.title.trim() : 'Untitled';
  const altitudeAriaLabel =
    altitudeUnit === 'ft'
      ? `Day ${dayNum} highest altitude in feet (required)`
      : `Day ${dayNum} highest altitude in metres (required)`;

  return (
    <article
      ref={cardRef}
      tabIndex={-1}
      onInvalidCapture={() => setIsOpen(true)}
      aria-labelledby={headingId}
      className={`rounded-2xl border bg-white p-3.5 sm:p-4 outline-none focus-visible:ring-2 focus-visible:ring-admin-green-700 ${
        hasProblem ? 'border-error/60' : 'border-admin-gray-200'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 basis-full items-center gap-2 sm:flex-1 sm:basis-0">
          <button
            type="button"
            aria-expanded={isOpen}
            aria-controls={bodyId}
            aria-label={`${isOpen ? 'Collapse' : 'Expand'} Day ${dayNum}`}
            onClick={() => setIsOpen((prev) => !prev)}
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-admin-gray-200 bg-admin-gray-50 text-admin-gray-700 hover:bg-admin-gray-100 md:hidden"
          >
            <ChevronDown
              className={`h-4 w-4 transition-transform motion-reduce:transition-none ${isOpen ? 'rotate-180' : ''}`}
              aria-hidden="true"
            />
          </button>
          <h3
            id={headingId}
            className="min-w-0 break-words font-admin-sans text-base font-semibold text-admin-gray-900"
          >
            Day {dayNum}: {titleLabel}
          </h3>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-1">
          <button
            type="button"
            disabled={index === 0}
            aria-label={`Move Day ${dayNum} up`}
            onClick={() => onMove(-1)}
            className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-admin-gray-200 bg-white text-admin-gray-700 hover:bg-admin-gray-100 disabled:opacity-30"
          >
            <ArrowUp className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            disabled={index === total - 1}
            aria-label={`Move Day ${dayNum} down`}
            onClick={() => onMove(1)}
            className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-admin-gray-200 bg-white text-admin-gray-700 hover:bg-admin-gray-100 disabled:opacity-30"
          >
            <ArrowDown className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label={`Duplicate Day ${dayNum}`}
            onClick={onDuplicate}
            className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-admin-gray-200 bg-white text-admin-gray-700 hover:bg-admin-gray-100"
          >
            <Copy className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label={`Remove Day ${dayNum}`}
            onClick={handleRemoveClick}
            className="inline-flex h-11 items-center justify-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 text-xs font-medium text-rose-700 hover:bg-rose-100"
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline">Remove</span>
          </button>
        </div>
      </div>

      {confirmRemove && (
        <div
          role="alert"
          className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-warning/50 bg-warning-container/60 p-3 text-sm text-admin-gray-900"
        >
          <span>Remove Day {dayNum}: {titleLabel}?</span>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setConfirmRemove(false)}
              className="min-h-[44px] rounded-lg border border-admin-gray-300 bg-white px-3 text-xs font-semibold text-admin-gray-900"
            >
              Keep
            </button>
            <button
              type="button"
              onClick={() => {
                setConfirmRemove(false);
                onRemove();
              }}
              className="min-h-[44px] rounded-lg bg-error px-3 text-xs font-semibold text-white"
            >
              Confirm remove
            </button>
          </div>
        </div>
      )}

      <div id={bodyId} className={`${isOpen ? 'flex' : 'hidden md:flex'} mt-3 flex-col gap-3`}>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-12">
          <input
            type="text"
            data-day-title={index}
            maxLength={200}
            aria-label={`Day ${dayNum} title`}
            placeholder={`Day ${dayNum} title`}
            value={day.title}
            onChange={(e) => setPatch({ title: e.target.value })}
            className="studio-raw min-h-[44px] rounded-md border border-admin-gray-200 bg-white px-2.5 text-base md:text-body-sm lg:col-span-4"
          />
          <input
            type="text"
            placeholder="Day activities description"
            value={day.description}
            onChange={(e) => setPatch({ description: e.target.value })}
            className="studio-raw min-h-[44px] rounded-md border border-admin-gray-200 bg-white px-2.5 text-base md:text-body-sm lg:col-span-8"
          />
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <div className="flex flex-col gap-1">
            <label className="font-label text-label-sm text-admin-gray-500">
              Highest altitude ({altitudeUnit}) *
            </label>
            <div className="flex items-center gap-2">
              <input
                type="number"
                inputMode="numeric"
                min={0}
                max={altitudeUnit === 'ft' ? MAX_DAY_ALTITUDE_FT : MAX_DAY_ALTITUDE_M}
                step={1}
                aria-label={altitudeAriaLabel}
                data-day-altitude={index}
                aria-required="true"
                placeholder={`Altitude ${altitudeUnit} *`}
                value={displayAltitude}
                onChange={(e) => {
                  setSuggestedAltitudeM(null);
                  setPatch({
                    altitudeText: e.target.value,
                    altitudeUnit,
                  });
                }}
                className="studio-raw min-h-[44px] w-full rounded-md border border-admin-gray-200 bg-white px-2.5 font-mono text-base md:text-body-sm tabular-nums"
              />
            </div>
            {otherUnitText && (
              <span className="font-mono text-xs text-admin-gray-500 tabular-nums">
                = {otherUnitText}
              </span>
            )}
            {suggestedAltitudeM !== null && (
              <button
                type="button"
                onClick={() => applySuggestedAltitude(suggestedAltitudeM)}
                className="mt-0.5 self-start min-h-[44px] rounded-lg border border-admin-green-700/40 bg-admin-green-50 px-3 text-xs font-semibold text-admin-green-800 hover:bg-admin-green-100"
              >
                Use {suggestedAltitudeM.toLocaleString('en-IN')} m
              </button>
            )}
          </div>

          <label className="flex flex-col gap-1">
            <span className="font-label text-label-sm text-admin-gray-500">Distance walked (km)</span>
            <input
              type="number"
              inputMode="decimal"
              min={0}
              max={MAX_DAY_DISTANCE_KM}
              step={0.1}
              aria-label={`Day ${dayNum} distance walked (km)`}
              placeholder="Km walked"
              value={day.distanceText}
              onChange={(e) => setPatch({ distanceText: e.target.value })}
              className="studio-raw min-h-[44px] rounded-md border border-admin-gray-200 bg-white px-2.5 font-mono text-base md:text-body-sm tabular-nums"
            />
          </label>

          <label className="flex flex-col gap-1">
            <span className="font-label text-label-sm text-admin-gray-500">Duration (hours)</span>
            <input
              type="number"
              inputMode="decimal"
              min={0}
              max={MAX_DAY_DURATION_HOURS}
              step="any"
              aria-label={`Day ${dayNum} duration (hours)`}
              placeholder="e.g. 5"
              value={day.durationText ?? ''}
              onChange={(e) => setPatch({ durationText: e.target.value })}
              className="studio-raw min-h-[44px] rounded-md border border-admin-gray-200 bg-white px-2.5 font-mono text-base md:text-body-sm tabular-nums"
            />
          </label>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <OptionSingleCombobox
            label={`Day ${dayNum} overnight stay`}
            group="STAY"
            value={day.stay}
            onChange={(stay) => setPatch({ stay })}
            options={optionGroups.STAY ?? []}
            optionsError={optionsError}
            onRequestOptions={onRequestOptions}
            onSaveGlobalOption={
              onSaveGlobalOption ? (label) => onSaveGlobalOption('STAY', label) : undefined
            }
            adminId={adminId}
            maxLength={MAX_DAY_STAY_LENGTH}
            placeholder="Overnight stay (e.g. Tent camp)"
          />

          <OptionMultiSelect
            label={`Day ${dayNum} meals`}
            group="MEAL"
            value={day.meals}
            onChange={(meals) => setPatch({ meals })}
            options={optionGroups.MEAL ?? []}
            optionsError={optionsError}
            onRequestOptions={onRequestOptions}
            onSaveGlobalOption={
              onSaveGlobalOption ? (label) => onSaveGlobalOption('MEAL', label) : undefined
            }
            onOpenManager={onOpenOptionsManager ? () => onOpenOptionsManager('MEAL') : undefined}
            adminId={adminId}
            maxItems={MAX_ITINERARY_MEALS}
            maxLength={MAX_MEAL_LENGTH}
            placeholder="Add meals…"
          />

          <OptionMultiSelect
            label={`Day ${dayNum} terrain`}
            group="TERRAIN"
            value={day.terrain ?? []}
            onChange={(terrain) => setPatch({ terrain })}
            options={optionGroups.TERRAIN ?? []}
            optionsError={optionsError}
            onRequestOptions={onRequestOptions}
            onSaveGlobalOption={
              onSaveGlobalOption ? (label) => onSaveGlobalOption('TERRAIN', label) : undefined
            }
            onOpenManager={
              onOpenOptionsManager ? () => onOpenOptionsManager('TERRAIN') : undefined
            }
            adminId={adminId}
            maxItems={MAX_DAY_TERRAIN}
            maxLength={MAX_DAY_TAG_LENGTH}
            placeholder="Add terrain…"
          />

          <OptionMultiSelect
            label={`Day ${dayNum} transport`}
            group="TRANSPORT"
            value={day.transport ?? []}
            onChange={(transport) => setPatch({ transport })}
            options={optionGroups.TRANSPORT ?? []}
            optionsError={optionsError}
            onRequestOptions={onRequestOptions}
            onSaveGlobalOption={
              onSaveGlobalOption ? (label) => onSaveGlobalOption('TRANSPORT', label) : undefined
            }
            onOpenManager={
              onOpenOptionsManager ? () => onOpenOptionsManager('TRANSPORT') : undefined
            }
            adminId={adminId}
            maxItems={MAX_DAY_TRANSPORT}
            maxLength={MAX_DAY_TAG_LENGTH}
            placeholder="Add transport…"
          />
        </div>

        <label className="flex flex-col gap-1 text-admin-gray-900">
          <span className="font-label text-label-sm">Public route pin · Day {index + 1}</span>
          <input className="min-h-[44px] rounded-lg border border-admin-gray-200 bg-white px-3 text-base"
            value={day.routeCoordinates ?? ''} placeholder="Latitude, longitude"
            onChange={event => setPatch({ routeCoordinates: event.target.value })} />
          <span className="text-xs text-admin-gray-600">Only enter landmarks safe to publish. Leave blank to omit this day from the map.</span>
        </label>

        <label className="flex flex-col gap-1">
          <span className="font-label text-label-sm text-admin-gray-500">Day notes (optional)</span>
          <textarea
            rows={2}
            maxLength={MAX_DAY_NOTES_LENGTH}
            aria-label={`Day ${dayNum} notes`}
            value={day.notes ?? ''}
            placeholder="Trail tips, water points, or permit reminders"
            onChange={(e) => setPatch({ notes: e.target.value })}
            className="studio-raw rounded-md border border-admin-gray-200 bg-white p-2.5 text-base md:text-body-sm text-admin-gray-900"
          />
        </label>

        <div className="border-t border-admin-gray-100 pt-2">
          <button
            type="button"
            aria-expanded={showPlaces}
            onClick={() => setShowPlaces((prev) => !prev)}
            className="flex min-h-[44px] max-w-full items-center gap-1.5 text-left font-label text-label-sm text-admin-green-700 hover:underline"
          >
            <ChevronDown
              className={`h-4 w-4 transition-transform motion-reduce:transition-none ${showPlaces ? 'rotate-180' : ''}`}
              aria-hidden="true"
            />
            Places &amp; waypoints
            {placeNames.length > 0 ? `: ${placeNames.join(', ')}` : ''}
          </button>

          {showPlaces && (
            <div className="mt-2 flex flex-col gap-3">
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                <DayPlaceField
                  label="Start"
                  value={day.start}
                  onChange={(start) => setPatch({ start })}
                  getToken={getToken}
                  adminId={adminId}
                />
                <DayPlaceField
                  label="End"
                  value={day.end}
                  onChange={(end) => setPatch({ end })}
                  getToken={getToken}
                  adminId={adminId}
                />
              </div>

              <DayPlaceField
                label="Highest point"
                value={day.highestPoint}
                onChange={handleHighestPointChange}
                getToken={getToken}
                adminId={adminId}
              />

              <div className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-label text-label-sm font-semibold text-admin-gray-800">
                    Waypoints ({waypoints.length}/{MAX_DAY_WAYPOINTS})
                  </span>
                  <button
                    type="button"
                    disabled={waypoints.length >= MAX_DAY_WAYPOINTS}
                    onClick={() =>
                      setPatch({
                        waypoints: [
                          ...waypoints,
                          { draftId: createDayDraftId('wp'), name: '', elevationText: '' },
                        ],
                      })
                    }
                    className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-admin-gray-300 bg-white px-3 text-xs font-semibold text-admin-gray-900 hover:border-admin-green-700 disabled:opacity-50"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    Add waypoint
                  </button>
                </div>

                {waypoints.map((wp, wpIdx) => {
                  const exceeds = waypointExceedsDayAltitude(day, wp.elevationText);
                  return (
                    <div key={wp.draftId ?? `wp-${wpIdx}`} className="flex flex-col gap-1">
                      <DayPlaceField
                        label={`Waypoint ${wpIdx + 1}`}
                        value={wp}
                        getToken={getToken}
                        adminId={adminId}
                        onChange={(next) => {
                          const updated = [...waypoints];
                          updated[wpIdx] = next ?? {
                            draftId: wp.draftId ?? createDayDraftId('wp'),
                            name: '',
                            elevationText: '',
                          };
                          setPatch({ waypoints: updated });
                        }}
                        onRemove={() =>
                          setPatch({ waypoints: waypoints.filter((_, i) => i !== wpIdx) })
                        }
                      />
                      {exceeds && (
                        <p
                          role="status"
                          className="rounded-lg border border-warning/40 bg-warning-container/60 px-2.5 py-1.5 text-xs text-on-warning-container"
                        >
                          {wp.name.trim() ? `Waypoint "${wp.name.trim()}"` : `Waypoint ${wpIdx + 1}`} (
                          {Number(wp.elevationText).toLocaleString('en-IN')} m) is higher than this
                          day&apos;s altitude.
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </article>
  );
}
