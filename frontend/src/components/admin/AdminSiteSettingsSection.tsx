import { useEffect, useState } from 'react';
import { updateAdminSettings } from '../../services/adminCmsApi';
import type { AdminSettingsPayload, AdminSettingsRecord } from '../../types/admin';
import type { LandingSectionConfig } from '../../types/landing';
import { S3UploadField } from './S3UploadField';

interface AdminSiteSettingsSectionProps {
  settings: AdminSettingsRecord | null;
  getToken: () => Promise<string | null>;
  onSaved: (updated: AdminSettingsRecord) => void;
}

const DEFAULT_SECTIONS: LandingSectionConfig[] = [
  { key: 'hero', visible: true, order: 1 },
  { key: 'upcoming_batches', visible: true, order: 2 },
  { key: 'social_gallery', visible: true, order: 3 },
];

function toDraftPayload(record: AdminSettingsRecord | null): AdminSettingsPayload {
  if (!record) {
    return {
      siteTitle: '',
      tagline: '',
      logoUrl: '',
      footerSummary: '',
      whatsappUrl: '',
      contactEmail: '',
      contactPhone: '',
      socialLinks: [],
      announcementMessage: '',
      announcementCtaLabel: 'View',
      announcementCtaHref: '#upcoming-treks-heading',
      announcementVisible: false,
      heroHeadline: '',
      heroSubheadline: '',
      heroImageUrl: '',
      heroImageAlt: '',
      heroCtaLabel: 'Explore Treks',
      heroCtaHref: '/destinations',
      sectionsConfig: DEFAULT_SECTIONS,
      socialGallery: null,
    };
  }

  return {
    siteTitle: record.siteTitle,
    tagline: record.tagline,
    logoUrl: record.logoUrl ?? '',
    footerSummary: record.footerSummary,
    whatsappUrl: record.whatsappUrl ?? '',
    contactEmail: record.contactEmail ?? '',
    contactPhone: record.contactPhone ?? '',
    socialLinks: record.socialLinks ?? [],
    announcementMessage: record.announcementMessage ?? '',
    announcementCtaLabel: record.announcementCtaLabel ?? 'View',
    announcementCtaHref: record.announcementCtaHref ?? '#upcoming-treks-heading',
    announcementVisible: record.announcementVisible,
    heroHeadline: record.heroHeadline ?? '',
    heroSubheadline: record.heroSubheadline ?? '',
    heroImageUrl: record.heroImageUrl ?? '',
    heroImageAlt: record.heroImageAlt ?? '',
    heroCtaLabel: record.heroCtaLabel ?? 'Explore Treks',
    heroCtaHref: record.heroCtaHref ?? '/destinations',
    sectionsConfig:
      record.sectionsConfig && record.sectionsConfig.length > 0
        ? record.sectionsConfig
        : DEFAULT_SECTIONS,
    socialGallery: record.socialGallery ?? null,
  };
}

/**
 * Global Site Settings & Landing Page Hero / Announcement Builder form.
 */
export function AdminSiteSettingsSection({
  settings,
  getToken,
  onSaved,
}: AdminSiteSettingsSectionProps) {
  const [draft, setDraft] = useState<AdminSettingsPayload>(() => toDraftPayload(settings));
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setDraft(toDraftPayload(settings));
  }, [settings]);

  const toggleSectionVisibility = (key: LandingSectionConfig['key']) => {
    setDraft((prev) => ({
      ...prev,
      sectionsConfig: prev.sectionsConfig.map((item) =>
        item.key === key ? { ...item, visible: !item.visible } : item,
      ),
    }));
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!draft.siteTitle.trim()) {
      setError('Site title is required.');
      return;
    }

    setError(null);
    setStatusMessage(null);
    setIsSaving(true);

    try {
      const token = await getToken();
      if (!token) {
        throw new Error('Administrator session expired. Please sign in again.');
      }

      const payload: AdminSettingsPayload = {
        ...draft,
        siteTitle: draft.siteTitle.trim(),
        logoUrl: draft.logoUrl?.trim() || null,
        whatsappUrl: draft.whatsappUrl?.trim() || null,
        contactEmail: draft.contactEmail?.trim() || null,
        contactPhone: draft.contactPhone?.trim() || null,
        announcementMessage: draft.announcementMessage?.trim() || null,
        announcementCtaLabel: draft.announcementCtaLabel?.trim() || null,
        announcementCtaHref: draft.announcementCtaHref?.trim() || null,
        heroHeadline: draft.heroHeadline?.trim() || null,
        heroSubheadline: draft.heroSubheadline?.trim() || null,
        heroImageUrl: draft.heroImageUrl?.trim() || null,
        heroImageAlt: draft.heroImageAlt?.trim() || null,
        heroCtaLabel: draft.heroCtaLabel?.trim() || null,
        heroCtaHref: draft.heroCtaHref?.trim() || null,
      };

      const saved = await updateAdminSettings(token, payload);
      setStatusMessage('Site settings and landing layout published.');
      onSaved(saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save site settings.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <section
      aria-labelledby="cms-settings-heading"
      className="p-gutter-lg md:p-gutter-xl rounded-xl bg-surface-container-low border border-outline-variant flex flex-col gap-gutter-lg"
    >
      <div className="flex flex-wrap items-center justify-between gap-gutter-md border-b border-outline-variant pb-gutter-md">
        <div>
          <h2 id="cms-settings-heading" className="font-headline text-headline-md text-on-surface">
            Global Site Settings &amp; Landing Builder
          </h2>
          <p className="font-body text-body-md text-on-surface-variant">
            Manage brand identity, contact links, homepage hero content, and announcement bar.
          </p>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="flex flex-col gap-gutter-xl">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-md">
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-sm text-on-surface-variant">Site Title</span>
            <input
              type="text"
              required
              value={draft.siteTitle}
              onChange={(e) => setDraft((p) => ({ ...p, siteTitle: e.target.value }))}
              className="w-full min-h-[44px] rounded-md border border-outline-variant bg-surface px-gutter-md font-body text-body-md text-on-surface"
            />
          </label>

          <label className="flex flex-col gap-1">
            <span className="font-label text-label-sm text-on-surface-variant">Tagline</span>
            <input
              type="text"
              value={draft.tagline}
              onChange={(e) => setDraft((p) => ({ ...p, tagline: e.target.value }))}
              className="w-full min-h-[44px] rounded-md border border-outline-variant bg-surface px-gutter-md font-body text-body-md text-on-surface"
            />
          </label>

          <label className="flex flex-col gap-1">
            <span className="font-label text-label-sm text-on-surface-variant">
              WhatsApp Action URL
            </span>
            <input
              type="url"
              value={draft.whatsappUrl ?? ''}
              onChange={(e) => setDraft((p) => ({ ...p, whatsappUrl: e.target.value }))}
              className="w-full min-h-[44px] rounded-md border border-outline-variant bg-surface px-gutter-md font-mono text-mono-sm text-on-surface"
            />
          </label>

          <label className="flex flex-col gap-1">
            <span className="font-label text-label-sm text-on-surface-variant">Logo URL</span>
            <input
              type="text"
              value={draft.logoUrl ?? ''}
              onChange={(e) => setDraft((p) => ({ ...p, logoUrl: e.target.value }))}
              className="w-full min-h-[44px] rounded-md border border-outline-variant bg-surface px-gutter-md font-mono text-mono-sm text-on-surface"
            />
          </label>

          <label className="md:col-span-2 flex flex-col gap-1">
            <span className="font-label text-label-sm text-on-surface-variant">
              Footer Summary
            </span>
            <input
              type="text"
              value={draft.footerSummary}
              onChange={(e) => setDraft((p) => ({ ...p, footerSummary: e.target.value }))}
              className="w-full min-h-[44px] rounded-md border border-outline-variant bg-surface px-gutter-md font-body text-body-md text-on-surface"
            />
          </label>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg pt-gutter-md border-t border-outline-variant">
          <div className="lg:col-span-5 flex flex-col gap-gutter-md">
            <S3UploadField
              category="hero_banner"
              label="Upload Hero Banner to S3"
              getToken={getToken}
              onUploaded={(res) => {
                if (res.publicUrl) {
                  setDraft((p) => ({ ...p, heroImageUrl: res.publicUrl }));
                }
              }}
            />

            <S3UploadField
              category="site_logo"
              label="Upload Brand Logo to S3"
              getToken={getToken}
              onUploaded={(res) => {
                if (res.publicUrl) {
                  setDraft((p) => ({ ...p, logoUrl: res.publicUrl }));
                }
              }}
            />
          </div>

          <div className="lg:col-span-7 flex flex-col gap-gutter-md">
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm text-on-surface-variant">
                Hero Headline
              </span>
              <input
                type="text"
                value={draft.heroHeadline ?? ''}
                onChange={(e) => setDraft((p) => ({ ...p, heroHeadline: e.target.value }))}
                className="w-full min-h-[44px] rounded-md border border-outline-variant bg-surface px-gutter-md font-body text-body-md text-on-surface"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm text-on-surface-variant">
                Hero Subheadline
              </span>
              <textarea
                rows={2}
                value={draft.heroSubheadline ?? ''}
                onChange={(e) => setDraft((p) => ({ ...p, heroSubheadline: e.target.value }))}
                className="w-full rounded-md border border-outline-variant bg-surface px-gutter-md py-2 font-body text-body-md text-on-surface"
              />
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
              <label className="flex flex-col gap-1">
                <span className="font-label text-label-sm text-on-surface-variant">
                  Hero Image URL
                </span>
                <input
                  type="text"
                  value={draft.heroImageUrl ?? ''}
                  onChange={(e) => setDraft((p) => ({ ...p, heroImageUrl: e.target.value }))}
                  className="w-full min-h-[44px] rounded-md border border-outline-variant bg-surface px-gutter-md font-mono text-mono-sm text-on-surface"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="font-label text-label-sm text-on-surface-variant">
                  Hero CTA Label
                </span>
                <input
                  type="text"
                  value={draft.heroCtaLabel ?? ''}
                  onChange={(e) => setDraft((p) => ({ ...p, heroCtaLabel: e.target.value }))}
                  className="w-full min-h-[44px] rounded-md border border-outline-variant bg-surface px-gutter-md font-body text-body-md text-on-surface"
                />
              </label>
            </div>

            <div className="p-gutter-md rounded-md bg-surface border border-outline-variant flex flex-col gap-gutter-sm">
              <div className="flex items-center justify-between gap-gutter-md">
                <span className="font-label text-label-lg text-on-surface">
                  Top Announcement Banner
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={draft.announcementVisible}
                  aria-label="Toggle announcement banner visibility"
                  onClick={() =>
                    setDraft((p) => ({ ...p, announcementVisible: !p.announcementVisible }))
                  }
                  className={
                    draft.announcementVisible
                      ? 'px-gutter-md py-1 rounded-full bg-primary text-on-primary font-mono text-mono-sm'
                      : 'px-gutter-md py-1 rounded-full bg-surface-container text-on-surface-variant font-mono text-mono-sm'
                  }
                >
                  {draft.announcementVisible ? 'Visible' : 'Hidden'}
                </button>
              </div>
              <input
                type="text"
                aria-label="Announcement banner message"
                value={draft.announcementMessage ?? ''}
                onChange={(e) =>
                  setDraft((p) => ({ ...p, announcementMessage: e.target.value }))
                }
                placeholder="Announcement bar message..."
                className="w-full min-h-[40px] rounded-md border border-outline-variant bg-surface-container-low px-gutter-md font-mono text-mono-sm text-on-surface"
              />
            </div>

            <fieldset className="flex flex-wrap gap-gutter-md">
              <legend className="font-label text-label-sm text-on-surface-variant mb-1">
                Homepage Section Visibility
              </legend>
              {draft.sectionsConfig.map((section) => (
                <label key={section.key} className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={section.visible}
                    onChange={() => toggleSectionVisibility(section.key)}
                    className="w-4 h-4 accent-primary"
                  />
                  <span className="font-mono text-mono-sm text-on-surface">{section.key}</span>
                </label>
              ))}
            </fieldset>
          </div>
        </div>

        {statusMessage && (
          <p role="status" className="font-body text-body-md text-success">
            {statusMessage}
          </p>
        )}
        {error && (
          <p role="alert" className="font-body text-body-md text-error">
            {error}
          </p>
        )}

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={isSaving}
            className="min-h-[48px] px-gutter-xl rounded-md bg-primary text-on-primary font-label text-label-lg hover:bg-secondary disabled:opacity-60 transition-colors"
          >
            {isSaving ? 'Publishing...' : 'Publish Changes'}
          </button>
        </div>
      </form>
    </section>
  );
}

