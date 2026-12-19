import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import {
  fetchBillingMeta,
  fetchBillingSettings,
  updateBillingSettings,
} from '../../../services/billingApi';
import type {
  BillingMetaResponse,
  InvoicingConfig,
  PricingMethod,
} from '../../../types/billing';
import { parseRatePercentToBps } from '../../../utils/billingLabels';
import { S3UploadField } from '../S3UploadField';
import { BillingImageField } from './BillingImageField';

interface BusinessTaxSettingsProps {
  getToken: () => Promise<string | null>;
}

const INPUT_CLASS =
  'min-h-[44px] w-full rounded-xl border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900 focus:border-admin-green-700 focus:outline-none focus:ring-2 focus:ring-admin-green-600/30';
const TEXTAREA_CLASS =
  'w-full rounded-xl border border-admin-gray-300 bg-white px-3 py-2.5 text-base text-admin-gray-900 focus:border-admin-green-700 focus:outline-none focus:ring-2 focus:ring-admin-green-600/30';
const LABEL_CLASS = 'flex flex-col gap-1 text-xs font-semibold text-admin-gray-800';

interface FormDraft {
  businessName: string;
  businessAddress: string;
  businessEmail: string;
  businessPhone: string;
  logoUrl: string;
  invoicePrefix: string;
  receiptPrefix: string;
  paymentInstructions: string;
  terms: string;
  invoiceFooter: string;
  signatureImageId: string | null;
  stampImageId: string | null;
  signatoryName: string;
  signatoryTitle: string;
  gstEnabled: boolean;
  legalName: string;
  gstin: string;
  registeredAddress: string;
  registrationState: string;
  effectiveDate: string;
  sacCode: string;
  ratePercent: string;
  pricingMethod: PricingMethod | '';
  taxTreatmentConfirmed: boolean;
  taxTreatmentConfirmedNote: string;
}

function toDraft(cfg: InvoicingConfig): FormDraft {
  return {
    businessName: cfg.businessName ?? '',
    businessAddress: cfg.businessAddress ?? '',
    businessEmail: cfg.businessEmail ?? '',
    businessPhone: cfg.businessPhone ?? '',
    logoUrl: cfg.logoUrl ?? '',
    invoicePrefix: cfg.invoicePrefix,
    receiptPrefix: cfg.receiptPrefix,
    paymentInstructions: cfg.paymentInstructions ?? '',
    terms: cfg.terms ?? '',
    invoiceFooter: cfg.invoiceFooter ?? '',
    signatureImageId: cfg.signatureImageId ?? null,
    stampImageId: cfg.stampImageId ?? null,
    signatoryName: cfg.signatoryName ?? '',
    signatoryTitle: cfg.signatoryTitle ?? '',
    gstEnabled: cfg.gst.enabled,
    legalName: cfg.gst.legalName ?? '',
    gstin: cfg.gst.gstin ?? '',
    registeredAddress: cfg.gst.registeredAddress ?? '',
    registrationState: cfg.gst.registrationState ?? '',
    effectiveDate: cfg.gst.effectiveDate ?? '',
    sacCode: cfg.gst.sacCode ?? '',
    ratePercent: cfg.gst.rateBps !== null ? String(cfg.gst.rateBps / 100) : '',
    pricingMethod: cfg.gst.pricingMethod ?? '',
    taxTreatmentConfirmed: cfg.gst.taxTreatmentConfirmed,
    taxTreatmentConfirmedNote: cfg.gst.taxTreatmentConfirmedNote ?? '',
  };
}

const EMPTY_DRAFT: FormDraft = {
  businessName: '',
  businessAddress: '',
  businessEmail: '',
  businessPhone: '',
  logoUrl: '',
  invoicePrefix: 'RE-INV',
  receiptPrefix: 'RE-RCP',
  paymentInstructions: '',
  terms: '',
  invoiceFooter: '',
  signatureImageId: null,
  stampImageId: null,
  signatoryName: '',
  signatoryTitle: '',
  gstEnabled: false,
  legalName: '',
  gstin: '',
  registeredAddress: '',
  registrationState: '',
  effectiveDate: '',
  sacCode: '',
  ratePercent: '',
  pricingMethod: '',
  taxTreatmentConfirmed: false,
  taxTreatmentConfirmedNote: '',
};

export function BusinessTaxSettings({ getToken }: BusinessTaxSettingsProps) {
  const headingId = useId();
  const [draft, setDraft] = useState<FormDraft>(EMPTY_DRAFT);
  const [savedSnapshot, setSavedSnapshot] = useState<string>(JSON.stringify(EMPTY_DRAFT));
  const [meta, setMeta] = useState<BillingMetaResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [isSaving, setIsSaving] = useState(false);
  const savingRef = useRef(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);

  const isDirty = JSON.stringify(draft) !== savedSnapshot;

  const hydrate = (cfg: InvoicingConfig) => {
    const next = toDraft(cfg);
    setDraft(next);
    setSavedSnapshot(JSON.stringify(next));
  };

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setIsLoading(true);
      setLoadError(null);
      try {
        const token = await getToken();
        if (!token || signal?.aborted) return;
        const [cfg, metaRes] = await Promise.all([
          fetchBillingSettings(token, signal),
          fetchBillingMeta(token, signal),
        ]);
        if (signal?.aborted) return;
        hydrate(cfg);
        setMeta(metaRes);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (!signal?.aborted) {
          setLoadError(err instanceof Error ? err.message : 'Unable to load business & tax settings.');
        }
      } finally {
        if (!signal?.aborted) setIsLoading(false);
      }
    },
    [getToken],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const patch = <K extends keyof FormDraft>(key: K, value: FormDraft[K]) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
    setSaveMessage(null);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (savingRef.current) return;
    setSaveError(null);
    setSaveMessage(null);

    // Details typed earlier are kept while GST is off; they have no effect until it is on.
    const rateBps = parseRatePercentToBps(draft.ratePercent);
    if (draft.gstEnabled) {
      if (rateBps === null) {
        setSaveError('Enter a tax rate between 0.01% and 40%.');
        return;
      }
      if (!draft.pricingMethod) {
        setSaveError('Choose a pricing method.');
        return;
      }
      if (draft.taxTreatmentConfirmed && !draft.taxTreatmentConfirmedNote.trim()) {
        setSaveError('Add a confirmation note before saving.');
        return;
      }
    }

    const payload: InvoicingConfig = {
      businessName: draft.businessName.trim() || null,
      businessAddress: draft.businessAddress.trim() || null,
      businessEmail: draft.businessEmail.trim() || null,
      businessPhone: draft.businessPhone.trim() || null,
      logoUrl: draft.logoUrl.trim() || null,
      invoicePrefix: draft.invoicePrefix.trim().toUpperCase(),
      receiptPrefix: draft.receiptPrefix.trim().toUpperCase(),
      paymentInstructions: draft.paymentInstructions.trim() || null,
      terms: draft.terms.trim() || null,
      invoiceFooter: draft.invoiceFooter.trim() || null,
      signatureImageId: draft.signatureImageId,
      stampImageId: draft.stampImageId,
      signatoryName: draft.signatoryName.trim() || null,
      signatoryTitle: draft.signatoryTitle.trim() || null,
      gst: {
        enabled: draft.gstEnabled,
        legalName: draft.legalName.trim() || null,
        gstin: draft.gstin.trim().toUpperCase() || null,
        registeredAddress: draft.registeredAddress.trim() || null,
        registrationState: draft.registrationState || null,
        effectiveDate: draft.effectiveDate || null,
        sacCode: draft.sacCode.trim() || null,
        rateBps,
        pricingMethod: draft.pricingMethod || null,
        taxTreatmentConfirmed: draft.gstEnabled && draft.taxTreatmentConfirmed,
        taxTreatmentConfirmedNote:
          draft.gstEnabled && draft.taxTreatmentConfirmed
            ? draft.taxTreatmentConfirmedNote.trim() || null
            : null,
      },
    };

    savingRef.current = true;
    setIsSaving(true);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      const saved = await updateBillingSettings(token, payload);
      hydrate(saved);
      setSaveMessage('Business & tax settings saved.');
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Unable to save settings.');
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  };

  if (isLoading) {
    return (
      <div
        aria-busy="true"
        aria-label="Loading business and tax settings"
        className="studio-card h-64 animate-pulse bg-admin-gray-50"
      />
    );
  }

  if (loadError) {
    return (
      <div role="alert" className="studio-card flex flex-wrap items-center justify-between gap-3 p-5">
        <p className="text-sm text-rose-800">{loadError}</p>
        <button
          type="button"
          onClick={() => void load()}
          className="min-h-[44px] rounded-xl bg-admin-green-700 px-4 text-sm font-semibold text-white"
        >
          Retry
        </button>
      </div>
    );
  }

  return (
    <section aria-labelledby={headingId} className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id={headingId} className="font-headline text-[22px] leading-7 text-admin-gray-900">
            Business &amp; tax
          </h2>
          <p className="text-sm text-admin-gray-600">
            Business details, numbering prefixes, and tax registration for invoices and receipts.
          </p>
        </div>
        {isDirty && (
          <span className="rounded-full bg-warning-container px-3 py-1 font-mono text-xs font-semibold text-warning">
            Unsaved changes
          </span>
        )}
      </div>

      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-5 pb-24">
        {/* Business details */}
        <div className="studio-card space-y-4">
          <h3 className="text-sm font-semibold text-admin-gray-900">Business details</h3>
          <p className="text-sm text-admin-gray-600">
            Anything left blank uses the name, email, phone and logo from Site CMS.
          </p>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className={LABEL_CLASS}>
              Business name
              <input
                type="text"
                maxLength={200}
                value={draft.businessName}
                onChange={(e) => patch('businessName', e.target.value)}
                className={INPUT_CLASS}
              />
            </label>
            <label className={LABEL_CLASS}>
              Business email
              <input
                type="email"
                maxLength={255}
                value={draft.businessEmail}
                onChange={(e) => patch('businessEmail', e.target.value)}
                className={INPUT_CLASS}
              />
            </label>
            <label className={LABEL_CLASS}>
              Business phone
              <input
                type="tel"
                inputMode="tel"
                maxLength={40}
                value={draft.businessPhone}
                onChange={(e) => patch('businessPhone', e.target.value)}
                className={INPUT_CLASS}
              />
            </label>
            <label className={`${LABEL_CLASS} sm:col-span-2`}>
              Business address
              <textarea
                rows={2}
                maxLength={500}
                value={draft.businessAddress}
                onChange={(e) => patch('businessAddress', e.target.value)}
                className={TEXTAREA_CLASS}
              />
            </label>
          </div>

          <div className="space-y-2 border-t border-admin-gray-100 pt-4">
            <p className="text-xs font-semibold text-admin-gray-800">Invoice logo</p>
            {draft.logoUrl && (
              <div className="flex flex-wrap items-center gap-3 rounded-xl border border-admin-gray-200 bg-admin-gray-50 p-3">
                <img
                  src={draft.logoUrl}
                  alt="Business logo"
                  className="h-12 w-auto max-w-[160px] object-contain"
                />
                <button
                  type="button"
                  onClick={() => patch('logoUrl', '')}
                  className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-3 text-xs font-semibold text-admin-gray-800"
                >
                  Remove logo
                </button>
              </div>
            )}
            <S3UploadField
              category="site_logo"
              label="Upload invoice logo"
              accept="image/*"
              getToken={getToken}
              onUploaded={(res) => {
                if (res.publicUrl) patch('logoUrl', res.publicUrl);
              }}
            />
          </div>
        </div>

        {/* Signature & stamp */}
        <div className="studio-card space-y-4">
          <h3 className="text-sm font-semibold text-admin-gray-900">Signature &amp; stamp</h3>
          <p className="text-sm text-admin-gray-600">
            Printed on invoices and receipts issued after you save. Documents already issued do not
            change, and drafts are never signed.
          </p>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <BillingImageField
              kind="SIGNATURE"
              label="Signature"
              imageId={draft.signatureImageId}
              onChange={(id) => patch('signatureImageId', id)}
              getToken={getToken}
            />
            <BillingImageField
              kind="STAMP"
              label="Stamp"
              imageId={draft.stampImageId}
              onChange={(id) => patch('stampImageId', id)}
              getToken={getToken}
            />
            <label className={LABEL_CLASS}>
              Signed by (name)
              <input
                type="text"
                maxLength={120}
                value={draft.signatoryName}
                onChange={(e) => patch('signatoryName', e.target.value)}
                className={INPUT_CLASS}
              />
            </label>
            <label className={LABEL_CLASS}>
              Their position
              <input
                type="text"
                maxLength={120}
                value={draft.signatoryTitle}
                onChange={(e) => patch('signatoryTitle', e.target.value)}
                className={INPUT_CLASS}
              />
            </label>
          </div>
        </div>

        {/* Numbering & footer */}
        <div className="studio-card space-y-4">
          <h3 className="text-sm font-semibold text-admin-gray-900">Document numbering &amp; copy</h3>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className={LABEL_CLASS}>
              Invoice prefix
              <input
                type="text"
                required
                minLength={2}
                maxLength={6}
                value={draft.invoicePrefix}
                onChange={(e) => patch('invoicePrefix', e.target.value.toUpperCase())}
                className={`${INPUT_CLASS} font-mono uppercase`}
              />
            </label>
            <label className={LABEL_CLASS}>
              Receipt prefix
              <input
                type="text"
                required
                minLength={2}
                maxLength={6}
                value={draft.receiptPrefix}
                onChange={(e) => patch('receiptPrefix', e.target.value.toUpperCase())}
                className={`${INPUT_CLASS} font-mono uppercase`}
              />
            </label>
            <label className={`${LABEL_CLASS} sm:col-span-2`}>
              Payment instructions
              <textarea
                rows={3}
                maxLength={1000}
                value={draft.paymentInstructions}
                onChange={(e) => patch('paymentInstructions', e.target.value)}
                className={TEXTAREA_CLASS}
              />
            </label>
            <label className={`${LABEL_CLASS} sm:col-span-2`}>
              Terms
              <textarea
                rows={3}
                maxLength={2000}
                value={draft.terms}
                onChange={(e) => patch('terms', e.target.value)}
                className={TEXTAREA_CLASS}
              />
            </label>
            <label className={`${LABEL_CLASS} sm:col-span-2`}>
              Invoice footer
              <input
                type="text"
                maxLength={500}
                value={draft.invoiceFooter}
                onChange={(e) => patch('invoiceFooter', e.target.value)}
                className={INPUT_CLASS}
              />
            </label>
          </div>
        </div>

        {/* GST section */}
        <div className="studio-card space-y-4">
          <div className="space-y-1">
            <h3 className="text-sm font-semibold text-admin-gray-900">GST registration</h3>
            <label className="studio-raw flex min-h-[44px] items-center gap-3 rounded-xl border border-admin-gray-200 bg-admin-gray-50 px-3 text-base font-medium text-admin-gray-900">
              <input
                type="checkbox"
                checked={draft.gstEnabled}
                onChange={(e) => patch('gstEnabled', e.target.checked)}
                className="h-5 w-5 accent-admin-green-700"
              />
              Enable GST on invoices
            </label>
          </div>

          {!draft.gstEnabled ? (
            <p className="rounded-xl border border-admin-gray-200 bg-admin-gray-50 p-3.5 text-sm text-admin-gray-700">
              Your business is not currently GST registered. Invoices and payment receipts are generated without GST.
            </p>
          ) : (
            <div className="space-y-4">
              <p className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-sm text-amber-950">
                Once the effective date is reached, issuing invoices stops until your accountant confirms the tax treatment below. Bookings, payments, and receipts continue as normal.
              </p>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <label className={LABEL_CLASS}>
                  Legal name
                  <input
                    type="text"
                    required
                    maxLength={200}
                    value={draft.legalName}
                    onChange={(e) => patch('legalName', e.target.value)}
                    className={INPUT_CLASS}
                  />
                </label>
                <label className={LABEL_CLASS}>
                  GSTIN
                  <input
                    type="text"
                    required
                    maxLength={15}
                    value={draft.gstin}
                    onChange={(e) => patch('gstin', e.target.value.toUpperCase())}
                    className={`${INPUT_CLASS} font-mono uppercase`}
                  />
                </label>
                <label className={`${LABEL_CLASS} sm:col-span-2`}>
                  Registered address
                  <textarea
                    rows={2}
                    required
                    maxLength={500}
                    value={draft.registeredAddress}
                    onChange={(e) => patch('registeredAddress', e.target.value)}
                    className={TEXTAREA_CLASS}
                  />
                </label>
                <label className={LABEL_CLASS}>
                  Registration state
                  <select
                    required
                    value={draft.registrationState}
                    onChange={(e) => patch('registrationState', e.target.value)}
                    className={INPUT_CLASS}
                  >
                    <option value="">Select state…</option>
                    {(meta?.states ?? []).map((s) => (
                      <option key={s.code} value={s.code}>
                        {s.code} — {s.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className={LABEL_CLASS}>
                  Effective date
                  <input
                    type="date"
                    required
                    value={draft.effectiveDate}
                    onChange={(e) => patch('effectiveDate', e.target.value)}
                    className={INPUT_CLASS}
                  />
                </label>
                <label className={LABEL_CLASS}>
                  SAC code
                  <input
                    type="text"
                    inputMode="numeric"
                    required
                    minLength={4}
                    maxLength={8}
                    value={draft.sacCode}
                    onChange={(e) => patch('sacCode', e.target.value)}
                    className={`${INPUT_CLASS} font-mono`}
                  />
                </label>
                <label className={LABEL_CLASS}>
                  Tax rate (%)
                  <input
                    type="text"
                    inputMode="decimal"
                    required
                    value={draft.ratePercent}
                    onChange={(e) => patch('ratePercent', e.target.value)}
                    className={`${INPUT_CLASS} font-mono tabular-nums`}
                  />
                </label>
              </div>

              <fieldset className="space-y-2 rounded-xl border border-admin-gray-200 bg-admin-gray-50 p-3.5">
                <legend className="text-xs font-semibold text-admin-gray-800">
                  Pricing method
                </legend>
                <label className="studio-raw flex min-h-[44px] items-start gap-2.5 text-sm text-admin-gray-900">
                  <input
                    type="radio"
                    name="gst-pricing-method"
                    checked={draft.pricingMethod === 'INCLUSIVE'}
                    onChange={() => patch('pricingMethod', 'INCLUSIVE')}
                    className="mt-1"
                  />
                  <span>
                    <span className="font-semibold">Tax inclusive</span>
                    <span className="block text-xs text-admin-gray-600">
                      Published trip prices already include tax.
                    </span>
                  </span>
                </label>
                <label className="studio-raw flex min-h-[44px] items-start gap-2.5 text-sm text-admin-gray-900">
                  <input
                    type="radio"
                    name="gst-pricing-method"
                    checked={draft.pricingMethod === 'EXCLUSIVE'}
                    onChange={() => patch('pricingMethod', 'EXCLUSIVE')}
                    className="mt-1"
                  />
                  <span>
                    <span className="font-semibold">Tax exclusive</span>
                    <span className="block text-xs text-admin-gray-600">
                      Cannot go live yet because checkout does not add tax on top of the price.
                    </span>
                  </span>
                </label>
              </fieldset>

              <div className="space-y-3 rounded-xl border border-admin-gray-200 p-3.5">
                <label className="studio-raw flex min-h-[44px] items-start gap-3 text-sm font-medium text-admin-gray-900">
                  <input
                    type="checkbox"
                    checked={draft.taxTreatmentConfirmed}
                    onChange={(e) => patch('taxTreatmentConfirmed', e.target.checked)}
                    className="mt-0.5 h-5 w-5 accent-admin-green-700"
                  />
                  Our accountant has confirmed this tax treatment
                </label>
                {draft.taxTreatmentConfirmed && (
                  <label className={LABEL_CLASS}>
                    Confirmation note (required)
                    <textarea
                      rows={2}
                      required
                      maxLength={500}
                      value={draft.taxTreatmentConfirmedNote}
                      onChange={(e) => patch('taxTreatmentConfirmedNote', e.target.value)}
                      placeholder="Who confirmed it and on what date"
                      className={TEXTAREA_CLASS}
                    />
                  </label>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Sticky save bar with error right next to the save button */}
        <div className="sticky bottom-[calc(var(--admin-thumbbar-h)+0.5rem)] lg:bottom-4 z-10 flex flex-col gap-2 rounded-2xl border border-admin-gray-200 bg-white/95 p-3 shadow-lg backdrop-blur-sm sm:flex-row sm:items-center sm:justify-end sm:gap-3">
          <div className="flex-1 min-w-0">
            {saveError && (
              <p role="alert" className="text-sm font-medium text-rose-800">
                {saveError}
              </p>
            )}
            {!saveError && saveMessage && (
              <p role="status" className="text-sm font-medium text-admin-green-700">
                {saveMessage}
              </p>
            )}
            {!saveError && !saveMessage && isDirty && (
              <p className="text-xs font-medium text-amber-800">
                You have unsaved changes.
              </p>
            )}
          </div>
          <button
            type="submit"
            disabled={isSaving}
            className="min-h-[44px] w-full shrink-0 rounded-xl bg-admin-green-700 px-6 text-sm font-semibold text-white hover:bg-admin-green-800 disabled:opacity-50 sm:w-auto"
          >
            {isSaving ? 'Saving…' : 'Save settings'}
          </button>
        </div>
      </form>
    </section>
  );
}
