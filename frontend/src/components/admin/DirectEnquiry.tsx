import { useState, type FormEvent } from 'react';
import { saveDeskEnquiry } from '../../services/adminCmsApi';
import type { AdminTrip } from '../../types/admin';
import { getPublicSiteUrl } from '../../utils/seo';

const field = 'mt-1 block min-h-[44px] w-full min-w-0 rounded-lg border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900';
const channels = { INSTAGRAM: 'Instagram DM', WHATSAPP: 'WhatsApp' } as const;
type EnquiryType = 'ORDINARY' | 'COLLEGE' | 'COMPANY';
const enquiryTypes: readonly { value: EnquiryType; label: string }[] = [
  { value: 'ORDINARY', label: 'Just us' },
  { value: 'COLLEGE', label: 'College' },
  { value: 'COMPANY', label: 'Company' },
];

export function DirectEnquiry({ trips, getToken, onSaved }: {
  trips: AdminTrip[];
  getToken: () => Promise<string | null>;
  onSaved: (phone: string) => void;
}) {
  const [source, setSource] = useState<keyof typeof channels>('INSTAGRAM');
  const [enquiryType, setEnquiryType] = useState<EnquiryType>('ORDINARY');
  const [organization, setOrganization] = useState('');
  const [headcount, setHeadcount] = useState('');
  const [slug, setSlug] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const params = new URLSearchParams({ source: source.toLowerCase() });
  if (slug) params.set('trip', slug);
  const url = new URL('/enquire?' + params, getPublicSiteUrl() || window.location.origin);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const values = new FormData(form);
    const isInstitutional = enquiryType !== 'ORDINARY';
    const rawCount = headcount.trim();
    const parsedCount = rawCount ? Number.parseInt(rawCount, 10) : null;
    if (isInstitutional && organization.trim().length < 2) {
      setNotice('Enter the college or company name.');
      return;
    }
    if ((isInstitutional || rawCount) && (!parsedCount || !/^\d+$/.test(rawCount) || parsedCount < 1 || parsedCount > 500)) {
      setNotice('Enter the number of people (1–500).');
      return;
    }
    setBusy(true);
    setNotice('');
    try {
      const token = await getToken();
      if (!token) throw new Error('Please sign in again.');
      const lead = await saveDeskEnquiry(token, {
        fullName: String(values.get('name')).trim(),
        phone: String(values.get('phone')).trim(),
        sourceChannel: source,
        interestedTripSlug: slug || null,
        preferredMonth: Number(values.get('month')) || null,
        groupSize: isInstitutional ? null : String(values.get('group') ?? '') || null,
        organization: isInstitutional ? organization.trim() : null,
        organizationType: isInstitutional ? enquiryType : null,
        headcount: parsedCount,
      });
      form.reset();
      setSlug('');
      setEnquiryType('ORDINARY');
      setOrganization('');
      setHeadcount('');
      setNotice('Enquiry saved. Repeat enquiries within 24 hours keep their original source.');
      onSaved(lead.phone);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not save this enquiry.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="rounded-2xl border border-champagne/40 bg-admin-gray-50 p-4">
      <summary className="cursor-pointer font-semibold text-admin-green-800">Instagram &amp; WhatsApp · Log a DM or share a trek link</summary>
      <form onSubmit={save} className="mt-4 space-y-4 text-sm text-admin-gray-900">
        <fieldset disabled={busy} className="min-w-0 space-y-4">
          <div className="flex flex-wrap gap-2">
            {(['INSTAGRAM', 'WHATSAPP'] as const).map(key => (
              <button type="button" key={key} aria-pressed={source === key}
                className="min-h-[44px] rounded-full border border-admin-gray-300 px-4 aria-pressed:bg-admin-green-800 aria-pressed:text-white"
                onClick={() => { setSource(key); setNotice(''); }}>{channels[key]}</button>
            ))}
          </div>
          <label className="block">Trek of interest
            <select className={field} value={slug} onChange={e => { setSlug(e.target.value); setNotice(''); }}>
              <option value="">Any trek</option>
              {trips.filter(t => t.isPublished).map(t => <option key={t.id} value={t.slug}>{t.title}</option>)}
            </select>
          </label>
          <div className="rounded-xl border border-admin-gray-200 bg-white p-3">
            <p>Only have a handle? Share this link in the chat so the traveller can add their details.</p>
            <input readOnly aria-label="Enquiry link" className={field} value={url.href} onFocus={e => e.target.select()} />
            {local && <p className="mt-2 text-xs">Local preview only. Use the public site for customer links.</p>}
            <button type="button" className="min-h-[44px] font-semibold underline" onClick={async () => {
              try {
                await navigator.clipboard.writeText(url.href);
                setNotice('Link copied.');
              } catch { setNotice('Select the link above and copy it manually.'); }
            }}>Copy {local ? 'preview' : 'enquiry'} link</button>
          </div>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Who is travelling?">
            {enquiryTypes.map(option => (
              <button type="button" key={option.value} aria-pressed={enquiryType === option.value}
                className="min-h-[44px] rounded-full border border-admin-gray-300 px-4 aria-pressed:bg-admin-green-800 aria-pressed:text-white"
                onClick={() => { setEnquiryType(option.value); setNotice(''); }}>{option.label}</button>
            ))}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label>Traveller name<input required name="name" autoComplete="off" minLength={2} maxLength={120} className={field} /></label>
            <label>Contact number<input required name="phone" type="tel" autoComplete="off" maxLength={32} className={field} /></label>
            {enquiryType !== 'ORDINARY' ? (
              <>
                <label>Organization name<input required name="organization" minLength={2} maxLength={150} value={organization} onChange={e => setOrganization(e.target.value)} className={field} /></label>
                <label>Exact number of people<input required name="headcount" type="number" inputMode="numeric" min={1} max={500} step={1} value={headcount} onChange={e => setHeadcount(e.target.value)} className={`${field} tabular-nums`} /></label>
              </>
            ) : (
              <>
                <label>Group size<select name="group" className={field}><option value="">Unknown</option>
                  {['1','2-3','4-6','7+'].map(n => <option key={n}>{n}</option>)}</select></label>
                <label>Exact people (optional)<input name="headcount" type="number" inputMode="numeric" min={1} max={500} step={1} value={headcount} onChange={e => setHeadcount(e.target.value)} className={`${field} tabular-nums`} /></label>
              </>
            )}
            <label>Travel month<select name="month" className={field}><option value="">Flexible</option>
              {Array.from({length:12}, (_, i) => <option key={i} value={i+1}>{new Date(2000,i,1).toLocaleString('en-IN',{month:'long'})}</option>)}</select></label>
          </div>
          <button className="min-h-[44px] rounded-full bg-admin-green-800 px-5 font-semibold text-white">{busy ? 'Saving…' : 'Save enquiry'}</button>
        </fieldset>
        <p role="status">{notice}</p>
      </form>
    </details>
  );
}
