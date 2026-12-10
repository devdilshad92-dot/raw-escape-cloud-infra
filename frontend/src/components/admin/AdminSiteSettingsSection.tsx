import { useEffect, useId, useMemo, useState } from 'react';
import { updateAdminSettings } from '../../services/adminCmsApi';
import type { AdminSettingsPayload, AdminSettingsRecord } from '../../types/admin';
import type {
  BeginnerGuide,
  BeginnerGuideStep,
  LandingSectionConfig,
  SocialGalleryHeader,
} from '../../types/landing';
import {
  BEGINNER_GUIDE_LIMITS,
  normalizeBeginnerGuide,
  toGuideDraft,
} from '../../utils/beginnerGuide';
import {
  MAX_TRUST_BADGE_LENGTH,
  MAX_TRUST_BADGES,
  normalizeTrustBadges,
} from '../../utils/trustBadges';
import { normalizeNavigation } from '../../utils/navigationDraft';
import { NavigationEditor } from './NavigationEditor';
import { BatchDiscoveryEditor } from './BatchDiscoveryEditor';
import { normalizeBatchDiscovery } from '../../utils/batchDiscoveryDraft';
import { TrekComparisonEditor } from './TrekComparisonEditor';
import { normalizeTrekComparison } from '../../utils/trekComparisonDraft';
import { PostBookingAddonsEditor } from './PostBookingAddonsEditor';
import { normalizePostBookingAddons } from '../../utils/postBookingAddonsDraft';
import { ReadinessCheckEditor } from './ReadinessCheckEditor';
import { normalizeReadinessCheck } from '../../utils/readinessDraft';
import { LiveWeatherEditor } from './LiveWeatherEditor';
import { normalizeLiveWeather } from '../../utils/liveWeatherDraft';
import { CostSplitterEditor } from './CostSplitterEditor';
import { normalizeCostSplitter } from '../../utils/costSplitterDraft';
import { DepartureHubEditor } from './DepartureHubEditor';
import { normalizeDepartureHub } from '../../utils/departureHubDraft';
import { AdminExpeditionWaveFieldset } from './AdminExpeditionWaveFieldset';
import { AdminHeroLivePreview } from './AdminHeroLivePreview';
import { AdminLeadSettingsFieldset } from './AdminLeadSettingsFieldset';
import { AdminBrochureBrandingFieldset } from './AdminBrochureBrandingFieldset';
import { brochureBrandingPayload } from '../../utils/brochureBranding';
import { AdminHeroMotionFieldset } from './AdminHeroMotionFieldset';
import { normalizeHeroSlides, validateHeroAutoplay } from '../../utils/heroSlidesDraft';
import { isSafeCtaLink } from '../../utils/urlSafety';
import { S3UploadField } from './S3UploadField';
import { StickySaveBar, StudioPaneSwitch, StudioSubTabs, StudioTabPanel, type SubTab } from './StudioControls';
import { paneClass, type StudioPane } from '../../utils/studioPane';
import { LANDING_SECTION_LABELS } from '../../utils/landingPreview';
import { DEFAULT_FEATURED_BADGE_LABEL } from '../../types/brochure';

interface AdminSiteSettingsSectionProps {
  settings: AdminSettingsRecord | null;
  getToken: () => Promise<string | null>;
  onSaved: (updated: AdminSettingsRecord) => void;
}

const DEFAULT_SECTIONS: LandingSectionConfig[] = [
  { key: 'hero', visible: true, order: 1 },
  { key: 'upcoming_batches', visible: true, order: 2 },
  { key: 'social_gallery', visible: true, order: 3 },
  { key: 'reviews', visible: true, order: 4 },
  { key: 'beginner_guide', visible: true, order: 5 },
  { key: 'faqs', visible: true, order: 6 },
];

const SECTION_LABELS = LANDING_SECTION_LABELS;

type SettingsTab = 'brand' | 'hero' | 'leads' | 'sections';

const SETTINGS_TABS: SubTab<SettingsTab>[] = [
  { key: 'brand', label: 'Brand & Contact' },
  { key: 'hero', label: 'Hero & Carousels' },
  { key: 'leads', label: 'Popup & Leads' },
  { key: 'sections', label: 'Sections & Order' },
];

const EMPTY_GALLERY_HEADER: SocialGalleryHeader = {
  heading: '',
  subtitle: '',
  ctaLabel: '',
  ctaUrl: '',
};

/**
 * Normalize the gallery header for saving: all-empty becomes `null` (section copy unset).
 * Returns an error message when the copy is incomplete or the CTA URL is unsafe.
 */
function normalizeGalleryHeader(
  header: SocialGalleryHeader | null,
): { value: SocialGalleryHeader | null; error: string | null } {
  if (!header) return { value: null, error: null };
  const value: SocialGalleryHeader = {
    heading: header.heading.trim(),
    subtitle: header.subtitle.trim(),
    ctaLabel: header.ctaLabel.trim(),
    ctaUrl: header.ctaUrl.trim(),
  };
  if (!value.heading && !value.subtitle && !value.ctaLabel && !value.ctaUrl) {
    return { value: null, error: null };
  }
  if (!value.heading) {
    return { value, error: 'Social gallery heading is required when gallery copy is set.' };
  }
  if (Boolean(value.ctaLabel) !== Boolean(value.ctaUrl)) {
    return { value, error: 'Social gallery CTA needs both a label and a URL.' };
  }
  if (value.ctaUrl && !isSafeCtaLink(value.ctaUrl)) {
    return {
      value,
      error: 'Social gallery CTA link must be an https:// URL, a /relative path, or a #anchor.',
    };
  }
  return { value, error: null };
}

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
      trustBadges: [],
      beginnerGuide: null,
      navigation: null,
      batchDiscovery: null,
      trekComparison: null,
      postBookingAddons: null,
      readinessCheck: null,
      liveWeather: null,
      costSplitter: null,
      departureHub: null,
      altitudeScale: null,
      enableSquadReferrals: false,
      referralDiscountInr: 0,
      whatsappTemplates: null,
      animationPreset: 'CINEMATIC',
      heroSlides: [],
      heroAutoplayMs: 5000,
      storiesLayout: 'CAROUSEL',
      galleryLayout: 'CAROUSEL',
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
    trustBadges: record.trustBadges ?? [],
    beginnerGuide: record.beginnerGuide ?? null,
    navigation: record.navigation ?? null,
    batchDiscovery: record.batchDiscovery ?? null,
    trekComparison: record.trekComparison ?? null,
    postBookingAddons: record.postBookingAddons ?? null,
    readinessCheck: record.readinessCheck ?? null,
    liveWeather: record.liveWeather ?? null,
    costSplitter: record.costSplitter ?? null,
    departureHub: record.departureHub ?? null,
    altitudeScale: record.altitudeScale ?? null,
    enableSquadReferrals: record.enableSquadReferrals ?? false,
    referralDiscountInr: record.referralDiscountInr ?? 0,
    whatsappTemplates: record.whatsappTemplates ?? null,
    animationPreset: record.animationPreset ?? 'CINEMATIC',
    heroSlides: record.heroSlides ?? [],
    heroAutoplayMs: record.heroAutoplayMs ?? 5000,
    storiesLayout: record.storiesLayout ?? 'CAROUSEL',
    galleryLayout: record.galleryLayout ?? 'CAROUSEL',
    // PUT replaces every field, so lead settings must round-trip or they reset to defaults.
    leadPopupEnabled: record.leadPopupEnabled,
    leadPopupDelaySeconds: record.leadPopupDelaySeconds,
    leadPopupBadge: record.leadPopupBadge,
    leadPopupTitle: record.leadPopupTitle,
    leadPopupSubtitle: record.leadPopupSubtitle,
    leadPopupCtaLabel: record.leadPopupCtaLabel,
    enquiryPage: record.enquiryPage ?? null,
    sectionCopy: record.sectionCopy ?? null,
    enableGoogleSheetsSync: record.enableGoogleSheetsSync,
    googleSheetsWebhookUrl: record.googleSheetsWebhookUrl ?? '',
    // Brochure branding must round-trip too, or a save resets it.
    brochureTermsAndConditions: record.brochureTermsAndConditions ?? [],
    brochureCancellationPolicy: record.brochureCancellationPolicy ?? null,
    brochurePhones: record.brochurePhones ?? [],
    brochureEmail: record.brochureEmail ?? '',
    brochureWebsite: record.brochureWebsite ?? '',
    brochureWatermarkOpacity: record.brochureWatermarkOpacity ?? 0.06,
    featuredBrochureTemplate: record.featuredBrochureTemplate ?? 'EMERALD_EXPEDITION',
    featuredBrochureBadgeLabel: record.featuredBrochureBadgeLabel ?? DEFAULT_FEATURED_BADGE_LABEL,
    // Write-only: undefined keeps the stored secret.
    socialWebhookSecret: undefined,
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
  const [tab, setTab] = useState<SettingsTab>('brand');
  const [pane, setPane] = useState<StudioPane>('editor');
  const tabIds = useId().replace(/:/g, '');
  const savedDraft = useMemo(() => JSON.stringify(toDraftPayload(settings)), [settings]);
  const isDirty = JSON.stringify(draft) !== savedDraft;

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

  /** Swap a section with its neighbour; `order` is renumbered 1..n to match the list. */
  const moveSection = (index: number, direction: -1 | 1) => {
    setDraft((prev) => {
      const sorted = [...prev.sectionsConfig].sort((a, b) => a.order - b.order);
      const target = index + direction;
      if (target < 0 || target >= sorted.length) return prev;
      [sorted[index], sorted[target]] = [sorted[target], sorted[index]];
      return { ...prev, sectionsConfig: sorted.map((item, i) => ({ ...item, order: i + 1 })) };
    });
  };

  const orderedSections = [...draft.sectionsConfig].sort((a, b) => a.order - b.order);

  const guideDraft = toGuideDraft(draft.beginnerGuide);

  const updateGuide = (patch: Partial<Omit<BeginnerGuide, 'steps'>>) => {
    setDraft((prev) => ({ ...prev, beginnerGuide: { ...toGuideDraft(prev.beginnerGuide), ...patch } }));
  };

  const updateGuideStep = (index: number, field: keyof BeginnerGuideStep, value: string) => {
    setDraft((prev) => {
      const guide = toGuideDraft(prev.beginnerGuide);
      return {
        ...prev,
        beginnerGuide: {
          ...guide,
          steps: guide.steps.map((step, i) => (i === index ? { ...step, [field]: value } : step)),
        },
      };
    });
  };

  const galleryHeader = draft.socialGallery ?? EMPTY_GALLERY_HEADER;

  const updateGalleryHeader = (field: keyof SocialGalleryHeader, value: string) => {
    setDraft((prev) => ({
      ...prev,
      socialGallery: { ...(prev.socialGallery ?? EMPTY_GALLERY_HEADER), [field]: value },
    }));
  };

  const updateTrustBadge = (index: number, value: string) => {
    setDraft((prev) => ({
      ...prev,
      trustBadges: prev.trustBadges.map((badge, i) => (i === index ? value : badge)),
    }));
  };

  const removeTrustBadge = (index: number) => {
    setDraft((prev) => ({
      ...prev,
      trustBadges: prev.trustBadges.filter((_, i) => i !== index),
    }));
  };

  const addTrustBadge = () => {
    setDraft((prev) =>
      prev.trustBadges.length >= MAX_TRUST_BADGES
        ? prev
        : { ...prev, trustBadges: [...prev.trustBadges, ''] },
    );
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!draft.siteTitle.trim()) {
      setError('Site title is required.');
      return;
    }
    const gallery = normalizeGalleryHeader(draft.socialGallery);
    if (gallery.error) {
      setError(gallery.error);
      return;
    }
    const heroSlides = normalizeHeroSlides(draft.heroSlides);
    if (heroSlides.error) {
      setError(heroSlides.error);
      return;
    }
    const autoplayError = validateHeroAutoplay(draft.heroAutoplayMs);
    if (autoplayError) {
      setError(autoplayError);
      return;
    }
    const badges = normalizeTrustBadges(draft.trustBadges);
    if (badges.error) {
      setError(badges.error);
      return;
    }
    const guide = normalizeBeginnerGuide(draft.beginnerGuide ?? null);
    if (guide.error) {
      setError(guide.error);
      return;
    }
    const navigation = normalizeNavigation(draft.navigation);
    if (navigation.error) {
      setError(navigation.error);
      return;
    }
    const discovery = normalizeBatchDiscovery(draft.batchDiscovery);
    if (discovery.error) {
      setError(discovery.error);
      return;
    }
    const comparison = normalizeTrekComparison(draft.trekComparison);
    if (comparison.error) {
      setError(comparison.error);
      return;
    }
    const addons = normalizePostBookingAddons(draft.postBookingAddons);
    if (addons.error) {
      setError(addons.error);
      return;
    }
    const readiness = normalizeReadinessCheck(draft.readinessCheck);
    if (readiness.error) {
      setError(readiness.error);
      return;
    }
    const weather = normalizeLiveWeather(draft.liveWeather);
    if (weather.error) {
      setError(weather.error);
      return;
    }
    const splitter = normalizeCostSplitter(draft.costSplitter);
    if (splitter.error) {
      setError(splitter.error);
      return;
    }
    const hub = normalizeDepartureHub(draft.departureHub);
    if (hub.error) {
      setError(hub.error);
      return;
    }
    let altitudeScale = draft.altitudeScale ?? null;
    if (altitudeScale) {
      const landmarks = altitudeScale.landmarks
        .map((lm) => ({ name: lm.name.trim(), altitudeM: lm.altitudeM }))
        .filter((lm) => lm.name.length > 0);
      if (landmarks.length < 2) {
        setError('The altitude scale needs at least 2 named landmarks.');
        return;
      }
      if (new Set(landmarks.map((lm) => lm.name.toLowerCase())).size !== landmarks.length) {
        setError('Altitude landmark names must be unique.');
        return;
      }
      altitudeScale = {
        ...altitudeScale,
        heading: altitudeScale.heading.trim(),
        subtitle: altitudeScale.subtitle.trim(),
        landmarks,
      };
    }

    setError(null);
    setStatusMessage(null);
    setIsSaving(true);

    try {
      const token = await getToken();
      if (!token) {
        throw new Error('Administrator session expired. Please sign in again.');
      }

      const branding = brochureBrandingPayload(draft);
      if (!branding.ok) throw new Error(branding.error);

      const payload: AdminSettingsPayload = {
        ...draft,
        ...branding.value,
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
        socialGallery: gallery.value,
        trustBadges: badges.value,
        beginnerGuide: guide.value,
        navigation: navigation.value,
        batchDiscovery: discovery.value,
        trekComparison: comparison.value,
        postBookingAddons: addons.value,
        readinessCheck: readiness.value,
        liveWeather: weather.value,
        costSplitter: splitter.value,
        departureHub: hub.value,
        altitudeScale,
        enableSquadReferrals: draft.enableSquadReferrals,
        referralDiscountInr: draft.referralDiscountInr,
        whatsappTemplates: draft.whatsappTemplates,
        heroSlides: heroSlides.value,
        leadPopupBadge: draft.leadPopupBadge?.trim(),
        leadPopupTitle: draft.leadPopupTitle?.trim(),
        leadPopupSubtitle: draft.leadPopupSubtitle?.trim(),
        leadPopupCtaLabel: draft.leadPopupCtaLabel?.trim(),
        googleSheetsWebhookUrl: draft.googleSheetsWebhookUrl?.trim() || null,
        socialWebhookSecret: draft.socialWebhookSecret?.trim() ?? undefined,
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
      className="flex flex-col gap-gutter-md"
    >
      <div className="flex flex-wrap items-end justify-between gap-gutter-md">
        <div className="flex flex-col gap-1">
          <p className="font-label text-[11px] leading-4 font-semibold uppercase tracking-[0.22em] text-champagne-ink">
            Site &amp; Hero CMS
          </p>
          <h2
            id="cms-settings-heading"
            className="font-display text-headline-md text-on-surface tracking-normal [font-kerning:normal]"
          >
            Global Site Settings{' '}
            <em className="inline-block px-[0.14em] font-normal italic text-champagne-ink">&amp;</em>{' '}
            Landing Builder
          </h2>
          <p className="font-body text-body-md text-on-surface-variant">
            Brand identity, contact links, homepage hero, announcement bar and section order.
          </p>
        </div>
        {isDirty && (
          <span
            data-testid="unsaved-indicator"
            className="inline-flex items-center gap-1.5 rounded-full border border-champagne/60 bg-surface px-3 py-1 font-label text-label-sm text-champagne-ink"
          >
            <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full bg-accent" />
            Unsaved changes
          </span>
        )}
      </div>

      {!settings && (
        <p
          role="note"
          className="p-gutter-md rounded-md border border-outline-variant bg-surface font-body text-body-md text-on-surface"
        >
          Site settings haven&apos;t been set up yet. Fill in the details below and publish to
          create them; the public website needs them before it can load.
        </p>
      )}

      <StudioPaneSwitch value={pane} onChange={setPane} />

      <div className="flex flex-col xl:grid xl:grid-cols-[minmax(0,45fr)_minmax(0,55fr)] xl:items-start gap-gutter-lg">
        <form
          onSubmit={handleSubmit}
          aria-label="Site settings editor"
          className={`${paneClass('editor', pane)} ${pane === 'editor' ? 'flex' : ''} flex-col gap-gutter-lg min-w-0 pb-24 xl:pb-0 p-gutter-md md:p-gutter-lg rounded-xl bg-surface-container-low border border-outline-variant`}
        >
          <StudioSubTabs
            label="Site settings sections"
            tabs={SETTINGS_TABS}
            value={tab}
            onChange={setTab}
            idBase={tabIds}
          />

          <StudioTabPanel idBase={tabIds} tabKey="brand" active={tab === 'brand'}>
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
            <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-md">
              <label className="flex flex-col gap-1">
                <span className="font-label text-label-sm text-on-surface-variant">Contact Email</span>
                <input
                  type="email"
                  maxLength={255}
                  value={draft.contactEmail ?? ''}
                  onChange={(e) => setDraft((p) => ({ ...p, contactEmail: e.target.value }))}
                  className="w-full min-h-[44px] rounded-md border border-outline-variant bg-surface px-gutter-md font-body text-body-md text-on-surface"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="font-label text-label-sm text-on-surface-variant">Contact Phone</span>
                <input
                  type="tel"
                  maxLength={40}
                  value={draft.contactPhone ?? ''}
                  onChange={(e) => setDraft((p) => ({ ...p, contactPhone: e.target.value }))}
                  className="w-full min-h-[44px] rounded-md border border-outline-variant bg-surface px-gutter-md font-body text-body-md text-on-surface"
                />
              </label>
            </div>
            <div className="max-w-md">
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
            <fieldset className="flex flex-col gap-gutter-md pt-gutter-md border-t border-outline-variant">
              <legend className="font-label text-label-lg text-on-surface">Trust Badges</legend>
              <p className="font-body text-body-sm text-on-surface-variant">
                Short reasons to book with you, shown on the homepage and every trek page (up to{' '}
                {MAX_TRUST_BADGES}, {MAX_TRUST_BADGE_LENGTH} characters each). Empty rows are ignored.
              </p>
              {draft.trustBadges.length === 0 && (
                <p className="font-body text-body-sm text-on-surface-variant">
                  No trust badges yet. The badge strip is hidden until you add one.
                </p>
              )}
              <ol className="flex flex-col gap-gutter-sm">
                {draft.trustBadges.map((badge, index) => (
                  <li key={index} className="flex items-center gap-gutter-sm">
                    <label className="flex-1 flex flex-col gap-1">
                      <span className="sr-only">Trust badge {index + 1}</span>
                      <input
                        type="text"
                        value={badge}
                        maxLength={MAX_TRUST_BADGE_LENGTH}
                        placeholder="e.g. Malayalam-speaking trek leaders"
                        onChange={(e) => updateTrustBadge(index, e.target.value)}
                        className="w-full min-h-[44px] rounded-md border border-outline-variant bg-surface px-gutter-md font-body text-body-md text-on-surface"
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => removeTrustBadge(index)}
                      aria-label={`Remove trust badge ${index + 1}`}
                      className="min-h-[44px] px-gutter-md rounded-md border border-outline-variant font-label text-label-md text-on-surface-variant hover:text-error"
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ol>
              <div>
                <button
                  type="button"
                  onClick={addTrustBadge}
                  disabled={draft.trustBadges.length >= MAX_TRUST_BADGES}
                  className="min-h-[40px] px-gutter-lg rounded-md border border-primary text-primary font-label text-label-md disabled:opacity-50"
                >
                  Add Trust Badge
                </button>
              </div>
            </fieldset>
            <fieldset className="flex flex-col gap-gutter-md pt-gutter-md border-t border-outline-variant">
              <legend className="font-label text-label-lg text-on-surface">Header Menu</legend>
              <NavigationEditor
                value={draft.navigation}
                onChange={(navigation) => setDraft((prev) => ({ ...prev, navigation }))}
              />
            </fieldset>
            <AdminBrochureBrandingFieldset
              draft={draft}
              onChange={(patch) => setDraft((prev) => ({ ...prev, ...patch }))}
            />
          </StudioTabPanel>

          <StudioTabPanel idBase={tabIds} tabKey="hero" active={tab === 'hero'}>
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
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
                <input
                  type="text"
                  aria-label="Announcement link label"
                  maxLength={80}
                  value={draft.announcementCtaLabel ?? ''}
                  onChange={(e) => setDraft((p) => ({ ...p, announcementCtaLabel: e.target.value }))}
                  placeholder="Link label (optional)"
                  className="w-full min-h-[40px] rounded-md border border-outline-variant bg-surface-container-low px-gutter-md font-body text-body-md text-on-surface"
                />
                <input
                  type="text"
                  aria-label="Announcement link URL"
                  maxLength={300}
                  value={draft.announcementCtaHref ?? ''}
                  onChange={(e) => setDraft((p) => ({ ...p, announcementCtaHref: e.target.value }))}
                  placeholder="/destinations or https://"
                  className="w-full min-h-[40px] rounded-md border border-outline-variant bg-surface-container-low px-gutter-md font-mono text-mono-sm text-on-surface"
                />
              </div>
            </div>
            <AdminHeroMotionFieldset
              draft={draft}
              getToken={getToken}
              onChange={(patch) => setDraft((prev) => ({ ...prev, ...patch }))}
            />
          </StudioTabPanel>

          <StudioTabPanel idBase={tabIds} tabKey="leads" active={tab === 'leads'}>
            <AdminLeadSettingsFieldset
              draft={draft}
              secretIsSet={settings?.socialWebhookSecretSet ?? false}
              onChange={(patch) => setDraft((prev) => ({ ...prev, ...patch }))}
            />
          </StudioTabPanel>

          <StudioTabPanel idBase={tabIds} tabKey="sections" active={tab === 'sections'}>
            <fieldset className="flex flex-col gap-gutter-xs">
              <legend className="font-label text-label-sm text-on-surface-variant mb-1">
                Homepage Sections (visibility and order)
              </legend>
              <ol className="flex flex-col gap-gutter-xs">
                {orderedSections.map((section, index) => {
                  const label = SECTION_LABELS[section.key] ?? section.key;
                  return (
                    <li key={section.key} className="flex items-center gap-gutter-sm">
                      <label className="flex-1 inline-flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={section.visible}
                          onChange={() => toggleSectionVisibility(section.key)}
                          className="w-4 h-4 accent-primary"
                        />
                        <span className="font-mono text-mono-sm text-on-surface">{label}</span>
                      </label>
                      <button
                        type="button"
                        onClick={() => moveSection(index, -1)}
                        disabled={index === 0}
                        aria-label={`Move ${label} up`}
                        className="min-w-[36px] min-h-[36px] rounded-md border border-outline-variant font-label text-label-md disabled:opacity-40"
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        onClick={() => moveSection(index, 1)}
                        disabled={index === orderedSections.length - 1}
                        aria-label={`Move ${label} down`}
                        className="min-w-[36px] min-h-[36px] rounded-md border border-outline-variant font-label text-label-md disabled:opacity-40"
                      >
                        ↓
                      </button>
                    </li>
                  );
                })}
              </ol>
            </fieldset>
            <fieldset className="flex flex-col gap-gutter-md pt-gutter-md border-t border-outline-variant">
              <legend className="font-label text-label-lg text-on-surface">
                Social Gallery Section
              </legend>
              <p className="font-body text-body-sm text-on-surface-variant">
                Heading and call to action shown above the homepage photo gallery. Manage the photos
                themselves in the Social Gallery tab.
              </p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-md">
                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-sm text-on-surface-variant">Gallery Heading</span>
                  <input
                    type="text"
                    value={galleryHeader.heading}
                    onChange={(e) => updateGalleryHeader('heading', e.target.value)}
                    className="w-full min-h-[44px] rounded-md border border-outline-variant bg-surface px-gutter-md font-body text-body-md text-on-surface"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-sm text-on-surface-variant">Gallery Subtitle</span>
                  <input
                    type="text"
                    value={galleryHeader.subtitle}
                    onChange={(e) => updateGalleryHeader('subtitle', e.target.value)}
                    className="w-full min-h-[44px] rounded-md border border-outline-variant bg-surface px-gutter-md font-body text-body-md text-on-surface"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-sm text-on-surface-variant">Gallery CTA Label</span>
                  <input
                    type="text"
                    value={galleryHeader.ctaLabel}
                    onChange={(e) => updateGalleryHeader('ctaLabel', e.target.value)}
                    className="w-full min-h-[44px] rounded-md border border-outline-variant bg-surface px-gutter-md font-body text-body-md text-on-surface"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-sm text-on-surface-variant">
                    Gallery CTA Link (https://, /path, or #anchor)
                  </span>
                  <input
                    type="text"
                    inputMode="url"
                    value={galleryHeader.ctaUrl}
                    onChange={(e) => updateGalleryHeader('ctaUrl', e.target.value)}
                    className="w-full min-h-[44px] rounded-md border border-outline-variant bg-surface px-gutter-md font-mono text-mono-sm text-on-surface"
                  />
                </label>
              </div>
            </fieldset>
            <fieldset className="flex flex-col gap-gutter-md pt-gutter-md border-t border-outline-variant">
              <legend className="font-label text-label-lg text-on-surface">
                New to Trekking? Guide
              </legend>
              <p className="font-body text-body-sm text-on-surface-variant">
                Up to {BEGINNER_GUIDE_LIMITS.steps} steps for first-time trekkers on the homepage. Leave
                everything empty to hide the guide; blank steps are skipped.
              </p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-md">
                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-sm text-on-surface-variant">Guide Heading</span>
                  <input
                    type="text"
                    maxLength={BEGINNER_GUIDE_LIMITS.heading}
                    value={guideDraft.heading}
                    placeholder="e.g. New to trekking?"
                    onChange={(e) => updateGuide({ heading: e.target.value })}
                    className="w-full min-h-[44px] rounded-md border border-outline-variant bg-surface px-gutter-md font-body text-body-md text-on-surface"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-sm text-on-surface-variant">Guide Subtitle</span>
                  <input
                    type="text"
                    maxLength={BEGINNER_GUIDE_LIMITS.subtitle}
                    value={guideDraft.subtitle}
                    onChange={(e) => updateGuide({ subtitle: e.target.value })}
                    className="w-full min-h-[44px] rounded-md border border-outline-variant bg-surface px-gutter-md font-body text-body-md text-on-surface"
                  />
                </label>
              </div>
              <ol className="grid grid-cols-1 md:grid-cols-3 gap-gutter-md">
                {guideDraft.steps.map((step, index) => (
                  <li key={index} className="flex flex-col gap-gutter-xs">
                    <label className="flex flex-col gap-1">
                      <span className="font-label text-label-sm text-on-surface-variant">
                        Step {index + 1} Title
                      </span>
                      <input
                        type="text"
                        maxLength={BEGINNER_GUIDE_LIMITS.title}
                        value={step.title}
                        onChange={(e) => updateGuideStep(index, 'title', e.target.value)}
                        className="w-full min-h-[44px] rounded-md border border-outline-variant bg-surface px-gutter-md font-body text-body-md text-on-surface"
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="font-label text-label-sm text-on-surface-variant">
                        Step {index + 1} Description
                      </span>
                      <textarea
                        rows={3}
                        maxLength={BEGINNER_GUIDE_LIMITS.description}
                        value={step.description}
                        onChange={(e) => updateGuideStep(index, 'description', e.target.value)}
                        className="w-full rounded-md border border-outline-variant bg-surface px-gutter-md py-gutter-sm font-body text-body-md text-on-surface"
                      />
                    </label>
                  </li>
                ))}
              </ol>
            </fieldset>
            <fieldset className="flex flex-col gap-gutter-md pt-gutter-md border-t border-outline-variant">
              <legend className="font-label text-label-lg text-on-surface">
                Upcoming Batches Filters &amp; Cards
              </legend>
              <BatchDiscoveryEditor
                value={draft.batchDiscovery}
                onChange={(batchDiscovery) => setDraft((prev) => ({ ...prev, batchDiscovery }))}
              />
            </fieldset>

            <fieldset className="flex flex-col gap-gutter-md pt-gutter-md border-t border-outline-variant">
              <legend className="font-label text-label-lg text-on-surface">Trek Comparison</legend>
              <TrekComparisonEditor
                value={draft.trekComparison}
                onChange={(trekComparison) => setDraft((prev) => ({ ...prev, trekComparison }))}
              />
            </fieldset>

            <fieldset className="flex flex-col gap-gutter-md pt-gutter-md border-t border-outline-variant">
              <legend className="font-label text-label-lg text-on-surface">Add Gear After Booking</legend>
              <PostBookingAddonsEditor
                value={draft.postBookingAddons}
                onChange={(postBookingAddons) => setDraft((prev) => ({ ...prev, postBookingAddons }))}
              />
            </fieldset>

            <fieldset className="flex flex-col gap-gutter-md pt-gutter-md border-t border-outline-variant">
              <legend className="font-label text-label-lg text-on-surface">Trek Readiness Check</legend>
              <ReadinessCheckEditor
                value={draft.readinessCheck}
                onChange={(readinessCheck) => setDraft((prev) => ({ ...prev, readinessCheck }))}
              />
            </fieldset>

            <fieldset className="flex flex-col gap-gutter-md pt-gutter-md border-t border-outline-variant">
              <legend className="font-label text-label-lg text-on-surface">
                Trail Conditions &amp; Mountain Weather
              </legend>
              <LiveWeatherEditor
                value={draft.liveWeather}
                onChange={(liveWeather) => setDraft((prev) => ({ ...prev, liveWeather }))}
              />
            </fieldset>

            <fieldset className="flex flex-col gap-gutter-md pt-gutter-md border-t border-outline-variant">
              <legend className="font-label text-label-lg text-on-surface">Split Cost with Friends</legend>
              <CostSplitterEditor
                value={draft.costSplitter}
                onChange={(costSplitter) => setDraft((prev) => ({ ...prev, costSplitter }))}
              />
            </fieldset>

            <fieldset className="flex flex-col gap-gutter-md pt-gutter-md border-t border-outline-variant">
              <legend className="font-label text-label-lg text-on-surface">
                Booking Pass: Countdown &amp; Readiness
              </legend>
              <DepartureHubEditor
                value={draft.departureHub}
                onChange={(departureHub) => setDraft((prev) => ({ ...prev, departureHub }))}
              />
            </fieldset>

            <AdminExpeditionWaveFieldset
              draft={draft}
              onChange={(patch) => setDraft((prev) => ({ ...prev, ...patch }))}
            />
          </StudioTabPanel>

          <StickySaveBar>
            <div className="mr-auto min-w-0" aria-live="polite">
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
            </div>
            <button
              type="submit"
              disabled={isSaving}
              className="min-h-[48px] px-gutter-xl rounded-full bg-primary text-on-primary font-label text-label-lg hover:bg-secondary disabled:opacity-60 transition-colors"
            >
              {isSaving ? 'Publishing...' : 'Publish Changes'}
            </button>
          </StickySaveBar>
        </form>

        <aside
          aria-label="Live preview pane"
          className={`${paneClass('preview', pane)} ${pane === 'preview' ? 'flex h-[calc(100dvh-10rem)]' : ''} flex-col min-w-0 xl:sticky xl:top-4 xl:h-[calc(100vh-5.5rem)] p-gutter-sm md:p-gutter-md rounded-xl bg-surface-container-low border border-outline-variant`}
        >
          <AdminHeroLivePreview draft={draft} className="flex-1" />
        </aside>
      </div>
    </section>
  );
}
