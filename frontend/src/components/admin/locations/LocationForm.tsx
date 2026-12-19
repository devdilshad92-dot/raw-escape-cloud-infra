import { Plus, Trash2 } from 'lucide-react';
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type FormEvent,
} from 'react';
import { ApiError } from '../../../services/apiError';
import {
  createLocation,
  fetchLocationDuplicates,
  fetchLocationFacets,
  updateLocation,
} from '../../../services/locationsApi';
import {
  LOCATION_RELATIONS,
  LOCATION_RELATION_LABELS,
  LOCATION_TYPES,
  LOCATION_TYPE_LABELS,
  metresToFeet,
  type LocationDetail,
  type LocationDuplicate,
  type LocationRelation,
  type LocationSummary,
  type LocationType,
  type LocationWriteRequest,
} from '../../../types/locations';
import { LocationPicker } from './LocationPicker';

export interface LocationFormProps {
  mode: 'create' | 'edit';
  initialDetail?: LocationDetail | null;
  initialName?: string;
  getToken: () => Promise<string | null>;
  adminId?: string;
  onSaved: (detail: LocationDetail) => void;
  onCancel: () => void;
  onOpenDuplicate: (id: string) => void;
  onDirtyChange?: (dirty: boolean) => void;
}

interface RelatedDraftRow {
  locationId: string;
  name: string;
  relation: LocationRelation;
}

interface FormState {
  name: string;
  altNamesText: string;
  types: LocationType[];
  country: string;
  countryCode: string;
  state: string;
  districtsText: string;
  region: string;
  town: string;
  parentId: string | null;
  latitude: string;
  longitude: string;
  elevationM: string;
  timezone: string;
  description: string;
  source: string;
  sourceReference: string;
  isPublic: boolean;
  related: RelatedDraftRow[];
}

function splitList(raw: string): string[] {
  const parts = raw.split(/[,\n]+/);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const part of parts) {
    const cleaned = part.trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
  }
  return out;
}

function blankToNull(value: string): string | null {
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function buildInitialState(
  mode: 'create' | 'edit',
  initialDetail?: LocationDetail | null,
  initialName?: string,
): FormState {
  if (mode === 'edit' && initialDetail) {
    return {
      name: initialDetail.name,
      altNamesText: initialDetail.altNames.join(', '),
      types: [...initialDetail.types],
      country: initialDetail.country ?? '',
      countryCode: initialDetail.countryCode ?? '',
      state: initialDetail.state ?? '',
      districtsText: initialDetail.districts.join(', '),
      region: initialDetail.region ?? '',
      town: initialDetail.town ?? '',
      parentId: initialDetail.parentId,
      latitude:
        initialDetail.latitude !== null && initialDetail.latitude !== undefined
          ? String(initialDetail.latitude)
          : '',
      longitude:
        initialDetail.longitude !== null && initialDetail.longitude !== undefined
          ? String(initialDetail.longitude)
          : '',
      elevationM:
        initialDetail.elevationM !== null && initialDetail.elevationM !== undefined
          ? String(initialDetail.elevationM)
          : '',
      timezone: initialDetail.timezone ?? '',
      description: initialDetail.description ?? '',
      source: initialDetail.source ?? '',
      sourceReference: initialDetail.sourceReference ?? '',
      isPublic: initialDetail.isPublic,
      related: initialDetail.related
        .filter((item) => item.direction === 'out')
        .map((item) => ({
          locationId: item.id,
          name: item.name,
          relation: item.relation,
        })),
    };
  }
  return {
    name: initialName ?? '',
    altNamesText: '',
    types: [],
    country: '',
    countryCode: '',
    state: '',
    districtsText: '',
    region: '',
    town: '',
    parentId: null,
    latitude: '',
    longitude: '',
    elevationM: '',
    timezone: '',
    description: '',
    source: '',
    sourceReference: '',
    isPublic: false,
    related: [],
  };
}

function parseFiniteNumber(raw: string): number | null | 'invalid' {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num)) return 'invalid';
  return num;
}

export function LocationForm({
  mode,
  initialDetail,
  initialName,
  getToken,
  adminId,
  onSaved,
  onCancel,
  onOpenDuplicate,
  onDirtyChange,
}: LocationFormProps) {
  const idPrefix = useId().replace(/:/g, '');
  const initialSnapshot = useMemo(
    () => buildInitialState(mode, initialDetail, initialName),
    [mode, initialDetail, initialName],
  );
  const [form, setForm] = useState<FormState>(initialSnapshot);
  const initialJson = useMemo(() => JSON.stringify(initialSnapshot), [initialSnapshot]);
  const isDirty = useMemo(() => JSON.stringify(form) !== initialJson, [form, initialJson]);

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [duplicates, setDuplicates] = useState<LocationDuplicate[] | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const submittingRef = useRef(false);
  const messageRef = useRef<HTMLDivElement>(null);

  // Save sits at the bottom of a long form, so bring a refusal into view.
  useEffect(() => {
    if (!submitError && duplicates === null) return;
    messageRef.current?.scrollIntoView?.({ block: 'nearest' });
    messageRef.current?.focus({ preventScroll: true });
  }, [submitError, duplicates]);

  // Related-place picker draft row
  const [draftRelatedPlace, setDraftRelatedPlace] = useState<LocationSummary | null>(null);
  const [draftRelatedRelation, setDraftRelatedRelation] = useState<LocationRelation>('NEARBY');
  const [relatedError, setRelatedError] = useState<string | null>(null);

  // Datalist suggestions from existing facets (no hardcoded place names)
  const [countryOptions, setCountryOptions] = useState<string[]>([]);
  const [stateOptions, setStateOptions] = useState<string[]>([]);
  const [districtOptions, setDistrictOptions] = useState<string[]>([]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const token = await getToken();
        if (!token || controller.signal.aborted) return;
        const facets = await fetchLocationFacets(
          token,
          {
            country: blankToNull(form.country) ?? undefined,
            state: blankToNull(form.state) ?? undefined,
          },
          controller.signal,
        );
        if (controller.signal.aborted) return;
        setCountryOptions(facets.countries);
        setStateOptions(facets.states);
        setDistrictOptions(facets.districts);
      } catch {
        // Datalist suggestions degrade silently.
      }
    }, 300);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [form.country, form.state, getToken]);

  const updateField = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setDuplicates(null);
    setSubmitError(null);
    setFieldErrors((prev) => {
      if (!(key in prev) && !(key === 'latitude' && 'coordinates' in prev) && !(key === 'longitude' && 'coordinates' in prev)) {
        return prev;
      }
      const next = { ...prev };
      delete next[key as string];
      if (key === 'latitude' || key === 'longitude') delete next.coordinates;
      return next;
    });
  };

  const toggleType = (type: LocationType) => {
    setForm((prev) => {
      const exists = prev.types.includes(type);
      if (exists) return { ...prev, types: prev.types.filter((t) => t !== type) };
      if (prev.types.length >= 6) return prev;
      return { ...prev, types: [...prev.types, type] };
    });
    setDuplicates(null);
    setSubmitError(null);
    setFieldErrors((prev) => {
      if (!prev.types) return prev;
      const next = { ...prev };
      delete next.types;
      return next;
    });
  };

  const handleLatitudePaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData('text');
    const match = pasted.trim().match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
    if (match) {
      e.preventDefault();
      setForm((prev) => ({ ...prev, latitude: match[1], longitude: match[2] }));
      setDuplicates(null);
      setSubmitError(null);
      setFieldErrors((prev) => {
        const next = { ...prev };
        delete next.latitude;
        delete next.longitude;
        delete next.coordinates;
        return next;
      });
    }
  };

  const handleAddRelated = () => {
    setRelatedError(null);
    if (!draftRelatedPlace) {
      setRelatedError('Choose a place to link first.');
      return;
    }
    if (mode === 'edit' && initialDetail && draftRelatedPlace.id === initialDetail.id) {
      setRelatedError('A place cannot be linked to itself.');
      return;
    }
    const exists = form.related.some(
      (r) => r.locationId === draftRelatedPlace.id && r.relation === draftRelatedRelation,
    );
    if (exists) {
      setRelatedError('That link is already added.');
      return;
    }
    if (form.related.length >= 30) {
      setRelatedError('You can add up to 30 related places.');
      return;
    }
    setForm((prev) => ({
      ...prev,
      related: [
        ...prev.related,
        {
          locationId: draftRelatedPlace.id,
          name: draftRelatedPlace.name,
          relation: draftRelatedRelation,
        },
      ],
    }));
    setDraftRelatedPlace(null);
    setDuplicates(null);
  };

  const handleRemoveRelated = (locationId: string, relation: LocationRelation) => {
    setForm((prev) => ({
      ...prev,
      related: prev.related.filter(
        (r) => !(r.locationId === locationId && r.relation === relation),
      ),
    }));
    setDuplicates(null);
  };

  const focusField = (fieldKey: string) => {
    const idMap: Record<string, string> = {
      name: `${idPrefix}-name`,
      types: `${idPrefix}-type-0`,
      countryCode: `${idPrefix}-country-code`,
      altNames: `${idPrefix}-alt-names`,
      districts: `${idPrefix}-districts`,
      latitude: `${idPrefix}-lat`,
      longitude: `${idPrefix}-lng`,
      coordinates: `${idPrefix}-lat`,
      elevationM: `${idPrefix}-elev`,
      timezone: `${idPrefix}-tz`,
      description: `${idPrefix}-desc`,
      source: `${idPrefix}-source`,
      sourceReference: `${idPrefix}-source-ref`,
    };
    const el = document.getElementById(idMap[fieldKey] ?? '');
    el?.focus();
  };

  const validateAndBuildPayload = (
    confirmDuplicate: boolean,
  ): { payload: LocationWriteRequest | null; errors: Record<string, string> } => {
    const errors: Record<string, string> = {};
    const name = form.name.trim();
    if (!name) errors.name = 'Enter a place name.';
    else if (name.length > 150) errors.name = 'Use 150 characters or fewer.';

    const altNames = splitList(form.altNamesText);
    if (altNames.length > 10) errors.altNames = 'Use at most 10 other names.';

    if (form.types.length === 0) errors.types = 'Pick at least one type.';
    else if (form.types.length > 6) errors.types = 'Pick at most 6 types.';

    const countryCode = blankToNull(form.countryCode);
    if (countryCode && !/^[A-Za-z]{2}$/.test(countryCode)) {
      errors.countryCode = 'Use a 2-letter country code.';
    }

    const districts = splitList(form.districtsText);
    if (districts.length > 5) errors.districts = 'Use at most 5 districts.';

    const latParsed = parseFiniteNumber(form.latitude);
    const lngParsed = parseFiniteNumber(form.longitude);
    if (latParsed === 'invalid') errors.latitude = 'Enter a valid number for latitude.';
    else if (latParsed !== null && (latParsed < -90 || latParsed > 90)) {
      errors.latitude = 'Latitude must be between -90 and 90.';
    }
    if (lngParsed === 'invalid') errors.longitude = 'Enter a valid number for longitude.';
    else if (lngParsed !== null && (lngParsed < -180 || lngParsed > 180)) {
      errors.longitude = 'Longitude must be between -180 and 180.';
    }
    if (
      latParsed !== 'invalid' &&
      lngParsed !== 'invalid' &&
      (latParsed === null) !== (lngParsed === null)
    ) {
      errors.coordinates = 'Set both latitude and longitude, or leave both empty.';
    }

    const elevParsed = parseFiniteNumber(form.elevationM);
    if (elevParsed === 'invalid') {
      errors.elevationM = 'Enter a whole number for elevation.';
    } else if (elevParsed !== null) {
      if (!Number.isInteger(elevParsed)) errors.elevationM = 'Use a whole number in metres.';
      else if (elevParsed < -500 || elevParsed > 9000) {
        errors.elevationM = 'Elevation must be between -500 and 9000 metres.';
      }
    }

    if (Object.keys(errors).length > 0) {
      return { payload: null, errors };
    }

    return {
      errors: {},
      payload: {
        name,
        altNames,
        types: form.types,
        parentId: form.parentId,
        country: blankToNull(form.country),
        countryCode: countryCode ? countryCode.toUpperCase() : null,
        state: blankToNull(form.state),
        districts,
        region: blankToNull(form.region),
        town: blankToNull(form.town),
        latitude: latParsed as number | null,
        longitude: lngParsed as number | null,
        elevationM: elevParsed as number | null,
        timezone: blankToNull(form.timezone),
        description: blankToNull(form.description),
        source: blankToNull(form.source),
        sourceReference: blankToNull(form.sourceReference),
        isPublic: form.isPublic,
        related: form.related.map((r) => ({ locationId: r.locationId, relation: r.relation })),
        confirmDuplicate,
      },
    };
  };

  const submitWith = async (confirmDuplicate: boolean) => {
    if (submittingRef.current) return;
    const { payload, errors } = validateAndBuildPayload(confirmDuplicate);
    setFieldErrors(errors);
    if (!payload) {
      const firstKey = Object.keys(errors)[0];
      if (firstKey) focusField(firstKey);
      return;
    }

    if (draftRelatedPlace) {
      setRelatedError(`Press Add link to keep ${draftRelatedPlace.name}, or clear it.`);
      document.getElementById(`${idPrefix}-add-link`)?.focus();
      return;
    }

    submittingRef.current = true;
    setIsSaving(true);
    setSubmitError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      const saved =
        mode === 'edit' && initialDetail
          ? await updateLocation(token, initialDetail.id, payload)
          : await createLocation(token, payload);
      setDuplicates(null);
      onDirtyChange?.(false);
      onSaved(saved);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && err.code === 'possible_duplicate') {
        try {
          const token = await getToken();
          if (token) {
            const matches = await fetchLocationDuplicates(token, {
              name: payload.name,
              state: payload.state ?? undefined,
              districts: payload.districts,
              latitude: payload.latitude,
              longitude: payload.longitude,
              excludeId: mode === 'edit' ? initialDetail?.id : undefined,
            });
            setDuplicates(matches);
          }
        } catch {
          setDuplicates([]);
        }
        setSubmitError(err.message);
      } else {
        setSubmitError(err instanceof Error ? err.message : 'Unable to save place.');
      }
    } finally {
      submittingRef.current = false;
      setIsSaving(false);
    }
  };

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    e.stopPropagation();
    void submitWith(false);
  };

  const parsedElevForFeet = parseFiniteNumber(form.elevationM);
  const feetLabel =
    parsedElevForFeet !== null &&
    parsedElevForFeet !== 'invalid' &&
    Number.isFinite(parsedElevForFeet)
      ? `${metresToFeet(parsedElevForFeet).toLocaleString('en-IN')} ft`
      : null;

  const excludeSelf = mode === 'edit' && initialDetail ? [initialDetail.id] : [];

  return (
    <form
      onSubmit={handleSubmit}
      noValidate
      className="flex min-h-0 flex-1 flex-col"
    >
      <div className="flex-1 space-y-5 overflow-y-auto px-4 py-4 sm:px-6">
        {mode === 'edit' && initialDetail?.status === 'VERIFIED' && (
          <p className="rounded-xl border border-warning/40 bg-warning-container/60 px-3 py-2 text-sm text-warning">
            Changing facts sends this place back to review.
          </p>
        )}

        <div ref={messageRef} tabIndex={-1} className="focus:outline-none empty:hidden">
        {duplicates !== null && (
          <div
            role="alert"
            className="space-y-3 rounded-xl border border-warning/50 bg-warning-container/50 p-3.5"
          >
            <div className="space-y-1">
              <p className="text-sm font-semibold text-admin-gray-900">
                Possible duplicate found
              </p>
              <p className="text-xs text-admin-gray-700">
                {submitError ?? 'A similar place already exists. Check it before saving.'}
              </p>
            </div>
            {duplicates.length > 0 && (
              <ul className="space-y-2">
                {duplicates.map((dup) => {
                  const area = [...dup.districts, dup.state].filter(Boolean).join(', ');
                  return (
                    <li
                      key={dup.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-admin-gray-200 bg-white p-2.5"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-admin-gray-900">
                            {dup.name}
                          </span>
                          {dup.isArchived && (
                            <span className="rounded-full bg-warning-container px-2 py-0.5 font-mono text-[10px] uppercase text-warning">
                              Archived
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-admin-gray-600">
                          {[
                            area || null,
                            dup.distanceM !== null ? `${dup.distanceM} m away` : null,
                            dup.reason === 'same_name' ? 'Same name' : 'Nearby',
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => onOpenDuplicate(dup.id)}
                        className="min-h-[44px] shrink-0 rounded-lg border border-admin-gray-300 bg-white px-3 text-xs font-semibold text-admin-gray-900 hover:border-admin-green-700"
                      >
                        Open
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={isSaving}
                onClick={() => void submitWith(true)}
                className="min-h-[44px] rounded-lg bg-admin-green-700 px-4 text-sm font-semibold text-white disabled:opacity-60"
              >
                Save anyway
              </button>
            </div>
          </div>
        )}

        {submitError && duplicates === null && (
          <p
            role="alert"
            className="rounded-xl border border-error/40 bg-error-container/40 px-3 py-2 text-sm text-error"
          >
            {submitError}
          </p>
        )}
        </div>

        {/* Core identity */}
        <div className="space-y-3">
          <div className="flex flex-col gap-1">
            <label htmlFor={`${idPrefix}-name`} className="text-xs font-medium text-admin-gray-700">
              Name
            </label>
            <input
              id={`${idPrefix}-name`}
              type="text"
              maxLength={150}
              value={form.name}
              aria-invalid={Boolean(fieldErrors.name)}
              onChange={(e) => updateField('name', e.target.value)}
              className="studio-raw min-h-[44px] w-full rounded-lg border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
            />
            {fieldErrors.name && (
              <p role="alert" className="text-xs text-error">
                {fieldErrors.name}
              </p>
            )}
          </div>

          <div className="flex flex-col gap-1">
            <label
              htmlFor={`${idPrefix}-alt-names`}
              className="text-xs font-medium text-admin-gray-700"
            >
              Other names (comma or line separated)
            </label>
            <textarea
              id={`${idPrefix}-alt-names`}
              rows={2}
              value={form.altNamesText}
              aria-invalid={Boolean(fieldErrors.altNames)}
              onChange={(e) => updateField('altNamesText', e.target.value)}
              className="studio-raw w-full rounded-lg border border-admin-gray-300 bg-white px-3 py-2 text-base text-admin-gray-900"
            />
            {fieldErrors.altNames && (
              <p role="alert" className="text-xs text-error">
                {fieldErrors.altNames}
              </p>
            )}
          </div>

          <fieldset className="space-y-2">
            <legend className="text-xs font-medium text-admin-gray-700">
              Types (pick 1 to 6)
            </legend>
            <div className="flex flex-wrap gap-2">
              {LOCATION_TYPES.map((type, idx) => {
                const checked = form.types.includes(type);
                const disableMore = !checked && form.types.length >= 6;
                return (
                  <label
                    key={type}
                    className={`studio-raw inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-lg border px-3 text-xs font-medium ${
                      checked
                        ? 'border-admin-green-700 bg-admin-green-50 text-admin-green-800'
                        : 'border-admin-gray-300 bg-white text-admin-gray-800'
                    } ${disableMore ? 'opacity-50' : ''}`}
                  >
                    <input
                      id={`${idPrefix}-type-${idx}`}
                      type="checkbox"
                      checked={checked}
                      disabled={disableMore}
                      onChange={() => toggleType(type)}
                      className="h-4 w-4 accent-admin-green-700"
                    />
                    {LOCATION_TYPE_LABELS[type]}
                  </label>
                );
              })}
            </div>
            {fieldErrors.types && (
              <p role="alert" className="text-xs text-error">
                {fieldErrors.types}
              </p>
            )}
          </fieldset>
        </div>

        {/* Area */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1">
            <label
              htmlFor={`${idPrefix}-country`}
              className="text-xs font-medium text-admin-gray-700"
            >
              Country
            </label>
            <input
              id={`${idPrefix}-country`}
              type="text"
              list={`${idPrefix}-country-list`}
              maxLength={80}
              value={form.country}
              onChange={(e) => updateField('country', e.target.value)}
              className="studio-raw min-h-[44px] w-full rounded-lg border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
            />
            <datalist id={`${idPrefix}-country-list`}>
              {countryOptions.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </div>

          <div className="flex flex-col gap-1">
            <label
              htmlFor={`${idPrefix}-country-code`}
              className="text-xs font-medium text-admin-gray-700"
            >
              Country code (2 letters)
            </label>
            <input
              id={`${idPrefix}-country-code`}
              type="text"
              maxLength={2}
              value={form.countryCode}
              aria-invalid={Boolean(fieldErrors.countryCode)}
              onChange={(e) => updateField('countryCode', e.target.value.toUpperCase())}
              className="studio-raw min-h-[44px] w-full rounded-lg border border-admin-gray-300 bg-white px-3 font-mono text-base uppercase text-admin-gray-900"
            />
            {fieldErrors.countryCode && (
              <p role="alert" className="text-xs text-error">
                {fieldErrors.countryCode}
              </p>
            )}
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor={`${idPrefix}-state`} className="text-xs font-medium text-admin-gray-700">
              State
            </label>
            <input
              id={`${idPrefix}-state`}
              type="text"
              list={`${idPrefix}-state-list`}
              maxLength={80}
              value={form.state}
              onChange={(e) => updateField('state', e.target.value)}
              className="studio-raw min-h-[44px] w-full rounded-lg border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
            />
            <datalist id={`${idPrefix}-state-list`}>
              {stateOptions.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          </div>

          <div className="flex flex-col gap-1">
            <label
              htmlFor={`${idPrefix}-districts`}
              className="text-xs font-medium text-admin-gray-700"
            >
              Districts (comma separated)
            </label>
            <input
              id={`${idPrefix}-districts`}
              type="text"
              list={`${idPrefix}-district-list`}
              value={form.districtsText}
              aria-invalid={Boolean(fieldErrors.districts)}
              onChange={(e) => updateField('districtsText', e.target.value)}
              className="studio-raw min-h-[44px] w-full rounded-lg border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
            />
            <datalist id={`${idPrefix}-district-list`}>
              {districtOptions.map((d) => (
                <option key={d} value={d} />
              ))}
            </datalist>
            {fieldErrors.districts && (
              <p role="alert" className="text-xs text-error">
                {fieldErrors.districts}
              </p>
            )}
          </div>

          <div className="flex flex-col gap-1">
            <label
              htmlFor={`${idPrefix}-region`}
              className="text-xs font-medium text-admin-gray-700"
            >
              Region
            </label>
            <input
              id={`${idPrefix}-region`}
              type="text"
              maxLength={120}
              value={form.region}
              onChange={(e) => updateField('region', e.target.value)}
              className="studio-raw min-h-[44px] w-full rounded-lg border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
            />
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor={`${idPrefix}-town`} className="text-xs font-medium text-admin-gray-700">
              Town
            </label>
            <input
              id={`${idPrefix}-town`}
              type="text"
              maxLength={120}
              value={form.town}
              onChange={(e) => updateField('town', e.target.value)}
              className="studio-raw min-h-[44px] w-full rounded-lg border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
            />
          </div>
        </div>

        {/* Parent place */}
        <LocationPicker
          label="Parent place"
          value={form.parentId}
          onChange={(place) => updateField('parentId', place?.id ?? null)}
          getToken={getToken}
          adminId={adminId}
          excludeIds={excludeSelf}
          id={`${idPrefix}-parent`}
        />

        {/* Coordinates & elevation */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1">
            <label htmlFor={`${idPrefix}-lat`} className="text-xs font-medium text-admin-gray-700">
              Latitude
            </label>
            <input
              id={`${idPrefix}-lat`}
              type="text"
              inputMode="decimal"
              value={form.latitude}
              aria-invalid={Boolean(fieldErrors.latitude || fieldErrors.coordinates)}
              onPaste={handleLatitudePaste}
              onChange={(e) => updateField('latitude', e.target.value)}
              className="studio-raw min-h-[44px] w-full rounded-lg border border-admin-gray-300 bg-white px-3 font-mono text-base tabular-nums text-admin-gray-900"
            />
            {fieldErrors.latitude && (
              <p role="alert" className="text-xs text-error">
                {fieldErrors.latitude}
              </p>
            )}
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor={`${idPrefix}-lng`} className="text-xs font-medium text-admin-gray-700">
              Longitude
            </label>
            <input
              id={`${idPrefix}-lng`}
              type="text"
              inputMode="decimal"
              value={form.longitude}
              aria-invalid={Boolean(fieldErrors.longitude || fieldErrors.coordinates)}
              onChange={(e) => updateField('longitude', e.target.value)}
              className="studio-raw min-h-[44px] w-full rounded-lg border border-admin-gray-300 bg-white px-3 font-mono text-base tabular-nums text-admin-gray-900"
            />
            {fieldErrors.longitude && (
              <p role="alert" className="text-xs text-error">
                {fieldErrors.longitude}
              </p>
            )}
          </div>

          {fieldErrors.coordinates && (
            <p role="alert" className="sm:col-span-2 text-xs text-error">
              {fieldErrors.coordinates}
            </p>
          )}

          <div className="flex flex-col gap-1">
            <label htmlFor={`${idPrefix}-elev`} className="text-xs font-medium text-admin-gray-700">
              Elevation (metres)
            </label>
            <div className="flex items-center gap-2">
              <input
                id={`${idPrefix}-elev`}
                type="text"
                inputMode="numeric"
                value={form.elevationM}
                aria-invalid={Boolean(fieldErrors.elevationM)}
                onChange={(e) => updateField('elevationM', e.target.value)}
                className="studio-raw min-h-[44px] flex-1 rounded-lg border border-admin-gray-300 bg-white px-3 font-mono text-base tabular-nums text-admin-gray-900"
              />
              {feetLabel !== null && (
                <span className="shrink-0 font-mono text-xs tabular-nums text-admin-gray-600">
                  {feetLabel}
                </span>
              )}
            </div>
            {fieldErrors.elevationM && (
              <p role="alert" className="text-xs text-error">
                {fieldErrors.elevationM}
              </p>
            )}
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor={`${idPrefix}-tz`} className="text-xs font-medium text-admin-gray-700">
              Timezone
            </label>
            <input
              id={`${idPrefix}-tz`}
              type="text"
              maxLength={64}
              value={form.timezone}
              onChange={(e) => updateField('timezone', e.target.value)}
              className="studio-raw min-h-[44px] w-full rounded-lg border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
            />
          </div>
        </div>

        {/* Description & source */}
        <div className="space-y-3">
          <div className="flex flex-col gap-1">
            <label htmlFor={`${idPrefix}-desc`} className="text-xs font-medium text-admin-gray-700">
              Description
            </label>
            <textarea
              id={`${idPrefix}-desc`}
              rows={3}
              maxLength={2000}
              value={form.description}
              onChange={(e) => updateField('description', e.target.value)}
              className="studio-raw w-full rounded-lg border border-admin-gray-300 bg-white px-3 py-2 text-base text-admin-gray-900"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1">
              <label
                htmlFor={`${idPrefix}-source`}
                className="text-xs font-medium text-admin-gray-700"
              >
                Source
              </label>
              <input
                id={`${idPrefix}-source`}
                type="text"
                maxLength={200}
                value={form.source}
                onChange={(e) => updateField('source', e.target.value)}
                className="studio-raw min-h-[44px] w-full rounded-lg border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label
                htmlFor={`${idPrefix}-source-ref`}
                className="text-xs font-medium text-admin-gray-700"
              >
                Source reference
              </label>
              <input
                id={`${idPrefix}-source-ref`}
                type="text"
                maxLength={300}
                value={form.sourceReference}
                onChange={(e) => updateField('sourceReference', e.target.value)}
                className="studio-raw min-h-[44px] w-full rounded-lg border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
              />
            </div>
          </div>
        </div>

        {/* Public switch */}
        <div className="rounded-xl border border-admin-gray-200 bg-admin-gray-50 p-3.5">
          <label className="studio-raw flex cursor-pointer items-start gap-3">
            <input
              type="checkbox"
              role="switch"
              aria-checked={form.isPublic}
              checked={form.isPublic}
              onChange={(e) => updateField('isPublic', e.target.checked)}
              className="mt-1 h-5 w-5 shrink-0 accent-admin-green-700"
            />
            <span className="space-y-1">
              <span className="block text-sm font-medium text-admin-gray-900">Public</span>
              <span className="block text-xs text-admin-gray-600">
                Public places can be picked by content managers once verified. Places are never
                shown on the website by themselves.
              </span>
            </span>
          </label>
        </div>

        {/* Related places */}
        <fieldset className="space-y-3 rounded-xl border border-admin-gray-200 p-3.5">
          <legend className="px-1 text-xs font-medium text-admin-gray-700">Related places</legend>

          {form.related.length === 0 ? (
            <p className="text-xs text-admin-gray-500">No related places linked yet.</p>
          ) : (
            <ul className="space-y-2">
              {form.related.map((item) => (
                <li
                  key={`${item.locationId}-${item.relation}`}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-admin-gray-200 bg-admin-gray-50 px-3 py-2"
                >
                  <div className="min-w-0">
                    <span className="text-sm font-medium text-admin-gray-900">{item.name}</span>
                    <span className="ml-2 text-xs text-admin-gray-600">
                      {LOCATION_RELATION_LABELS[item.relation]}
                    </span>
                  </div>
                  <button
                    type="button"
                    aria-label={`Remove link to ${item.name}`}
                    onClick={() => handleRemoveRelated(item.locationId, item.relation)}
                    className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-admin-gray-300 bg-white text-admin-gray-700 hover:border-error hover:text-error"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}

          <div className="space-y-2 border-t border-admin-gray-200 pt-3">
            <LocationPicker
              label="Place to link"
              value={draftRelatedPlace?.id ?? null}
              onChange={(place) => {
                setDraftRelatedPlace(place);
                setRelatedError(null);
              }}
              getToken={getToken}
              adminId={adminId}
              excludeIds={excludeSelf}
              id={`${idPrefix}-related-picker`}
            />
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <label className="flex flex-1 flex-col gap-1">
                <span className="text-xs font-medium text-admin-gray-700">Relation</span>
                <select
                  aria-label="Relation"
                  value={draftRelatedRelation}
                  onChange={(e) => setDraftRelatedRelation(e.target.value as LocationRelation)}
                  className="studio-raw min-h-[44px] w-full rounded-lg border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
                >
                  {LOCATION_RELATIONS.map((rel) => (
                    <option key={rel} value={rel}>
                      {LOCATION_RELATION_LABELS[rel]}
                    </option>
                  ))}
                </select>
              </label>
              <button
                id={`${idPrefix}-add-link`}
                type="button"
                onClick={handleAddRelated}
                className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-lg border border-admin-gray-300 bg-white px-4 text-sm font-semibold text-admin-gray-900 hover:border-admin-green-700"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                Add link
              </button>
            </div>
            {relatedError && (
              <p role="alert" className="text-xs text-error">
                {relatedError}
              </p>
            )}
          </div>
        </fieldset>
      </div>

      <footer className="sticky bottom-0 flex items-center justify-end gap-2 border-t border-admin-gray-200 bg-white px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6">
        <button
          type="button"
          onClick={onCancel}
          className="min-h-[44px] rounded-lg border border-admin-gray-300 bg-white px-4 text-sm font-semibold text-admin-gray-900 hover:bg-admin-gray-100"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={isSaving}
          className="min-h-[44px] rounded-lg bg-admin-green-700 px-5 text-sm font-semibold text-white hover:bg-admin-green-800 disabled:opacity-60"
        >
          {isSaving ? 'Saving…' : mode === 'edit' ? 'Save changes' : 'Save place'}
        </button>
      </footer>
    </form>
  );
}
