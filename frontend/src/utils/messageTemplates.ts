import type { CampaignStatus, MessageTemplateKind } from '../types/loyaltyMessaging';

export const TEMPLATE_PLACEHOLDERS = [
  { key: 'name', label: 'Name', token: '{{name}}', sample: 'Asha' },
  { key: 'trip', label: 'Trip', token: '{{trip}}', sample: 'Netravathi Peak' },
  { key: 'date', label: 'Date', token: '{{date}}', sample: '12 Jan 2027' },
  { key: 'reference', label: 'Reference', token: '{{reference}}', sample: 'RE-8F2K9A' },
  { key: 'balance', label: 'Balance', token: '{{balance}}', sample: '₹2,500' },
  { key: 'link', label: 'Opt-out link', token: '{{link}}', sample: 'https://rawescape.in/unsubscribe#…' },
] as const;

export type TemplatePlaceholder = (typeof TEMPLATE_PLACEHOLDERS)[number]['key'];
export type TemplateVars = Partial<Record<TemplatePlaceholder, string>>;

export const TEMPLATE_KIND_LABELS: Record<MessageTemplateKind, string> = {
  BOOKING: 'Booking',
  BALANCE: 'Balance reminder',
  DEPARTURE: 'Departure',
  FOLLOW_UP: 'Follow-up',
  CAMPAIGN: 'Campaign',
};

export const CAMPAIGN_STATUS_LABELS: Record<CampaignStatus, string> = {
  DRAFT: 'Draft',
  ACTIVE: 'Active',
  DONE: 'Finished',
};

/** Campaigns know only the customer and their opt-out link; other messages have no such link. */
export function placeholdersForKind(kind: MessageTemplateKind) {
  return TEMPLATE_PLACEHOLDERS.filter((p) =>
    kind === 'CAMPAIGN' ? p.key === 'name' || p.key === 'link' : p.key !== 'link',
  );
}

const TOKEN_RE = /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g;

/** Placeholders in the text that have no value, so the message would go out incomplete. */
export function missingPlaceholders(body: string, vars: TemplateVars): string[] {
  const missing = new Set<string>();
  for (const [, key] of body.matchAll(TOKEN_RE)) {
    if (!vars[key as TemplatePlaceholder]) missing.add(key);
  }
  return [...missing];
}

export function renderTemplateText(body: string, vars: TemplateVars): string {
  return body.replace(
    TOKEN_RE,
    (match, rawKey: string) => vars[rawKey as TemplatePlaceholder] || match,
  );
}

export function buildWhatsAppSendUrl(phone: string, text: string): string {
  const digits = phone.replace(/\D/g, '');
  const normalized = digits.length === 10 ? `91${digits}` : digits;
  return `https://wa.me/${normalized}?text=${encodeURIComponent(text)}`;
}

/**
 * Record the message first, then show WhatsApp. The window must open inside the click (browsers
 * block it later), so it starts blank and closes again if the server refuses the message.
 */
export async function openWhatsAppAfter(url: string, record: () => Promise<void>): Promise<void> {
  const win = window.open('', '_blank');
  if (!win) {
    throw new Error('Your browser blocked the WhatsApp window. Allow pop-ups for this site.');
  }
  win.opener = null;
  try {
    await record();
  } catch (err) {
    win.close();
    throw err;
  }
  win.location.href = url;
}
