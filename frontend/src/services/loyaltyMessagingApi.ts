import { ApiError } from './apiError';
import { adminRequest } from './adminCmsApi';
import type {
  Campaign,
  CampaignInput,
  CampaignRecipientsResponse,
  CampaignSegment,
  LoyaltyAdjustResponse,
  LoyaltyConfig,
  MarketingOptOutResponse,
  MessageLogInput,
  MessageLogResponse,
  MessageTemplate,
  MessageTemplateInput,
  MessageTemplateKind,
} from '../types/loyaltyMessaging';

async function readJson<T>(
  path: string,
  token: string,
  init: RequestInit = {},
  fallbackError = 'Admin request failed',
): Promise<T> {
  const res = await adminRequest(path, token, init, fallbackError);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

/** --- Loyalty (Super Admin) --- */

export function fetchLoyaltySettings(
  token: string,
  signal?: AbortSignal,
): Promise<LoyaltyConfig> {
  return readJson<LoyaltyConfig>(
    '/api/admin/loyalty/settings',
    token,
    { signal },
    'Unable to load loyalty settings.',
  );
}

export function updateLoyaltySettings(
  token: string,
  payload: LoyaltyConfig,
): Promise<LoyaltyConfig> {
  return readJson<LoyaltyConfig>(
    '/api/admin/loyalty/settings',
    token,
    { method: 'PUT', body: JSON.stringify(payload) },
    'Unable to save loyalty settings.',
  );
}

export function adjustCustomerLoyalty(
  token: string,
  customerId: string,
  payload: { points: number; note: string },
): Promise<LoyaltyAdjustResponse> {
  return readJson<LoyaltyAdjustResponse>(
    `/api/admin/loyalty/customers/${encodeURIComponent(customerId)}/adjust`,
    token,
    { method: 'POST', body: JSON.stringify(payload) },
    'Unable to adjust loyalty points.',
  );
}

/** --- Message templates --- */

export function fetchMessageTemplates(
  token: string,
  filters: { kind?: MessageTemplateKind; activeOnly?: boolean } = {},
  signal?: AbortSignal,
): Promise<MessageTemplate[]> {
  const qs = new URLSearchParams();
  if (filters.kind) qs.set('kind', filters.kind);
  if (filters.activeOnly) qs.set('activeOnly', 'true');
  const query = qs.toString();
  return readJson<MessageTemplate[]>(
    `/api/admin/message-templates${query ? `?${query}` : ''}`,
    token,
    { signal },
    'Unable to load message templates.',
  );
}

export function createMessageTemplate(
  token: string,
  payload: MessageTemplateInput,
): Promise<MessageTemplate> {
  return readJson<MessageTemplate>(
    '/api/admin/message-templates',
    token,
    { method: 'POST', body: JSON.stringify(payload) },
    'Unable to create message template.',
  );
}

export function updateMessageTemplate(
  token: string,
  templateId: string,
  payload: Partial<MessageTemplateInput>,
): Promise<MessageTemplate> {
  return readJson<MessageTemplate>(
    `/api/admin/message-templates/${encodeURIComponent(templateId)}`,
    token,
    { method: 'PATCH', body: JSON.stringify(payload) },
    'Unable to update message template.',
  );
}

export function deleteMessageTemplate(token: string, templateId: string): Promise<void> {
  return readJson<void>(
    `/api/admin/message-templates/${encodeURIComponent(templateId)}`,
    token,
    { method: 'DELETE' },
    'Unable to delete message template.',
  );
}

/** --- Message log (body is never stored) --- */

export function logManualMessageOpen(
  token: string,
  payload: MessageLogInput,
): Promise<MessageLogResponse> {
  return readJson<MessageLogResponse>(
    '/api/admin/messages/log',
    token,
    { method: 'POST', body: JSON.stringify(payload) },
    'Unable to record message open.',
  );
}

/** --- Campaigns --- */

export function previewCampaignSegment(
  token: string,
  segment: CampaignSegment,
  signal?: AbortSignal,
): Promise<{ count: number }> {
  return readJson<{ count: number }>(
    '/api/admin/campaigns/preview',
    token,
    { method: 'POST', body: JSON.stringify({ segment }), signal },
    'Unable to preview campaign count.',
  );
}

export function fetchCampaigns(token: string, signal?: AbortSignal): Promise<Campaign[]> {
  return readJson<Campaign[]>(
    '/api/admin/campaigns',
    token,
    { signal },
    'Unable to load campaigns.',
  );
}

export function createCampaign(token: string, payload: CampaignInput): Promise<Campaign> {
  return readJson<Campaign>(
    '/api/admin/campaigns',
    token,
    { method: 'POST', body: JSON.stringify(payload) },
    'Unable to create campaign.',
  );
}

export function updateCampaign(
  token: string,
  campaignId: string,
  payload: Partial<CampaignInput>,
): Promise<Campaign> {
  return readJson<Campaign>(
    `/api/admin/campaigns/${encodeURIComponent(campaignId)}`,
    token,
    { method: 'PATCH', body: JSON.stringify(payload) },
    'Unable to update campaign.',
  );
}

export function fetchCampaignRecipients(
  token: string,
  campaignId: string,
  page = 1,
  pageSize = 25,
  signal?: AbortSignal,
): Promise<CampaignRecipientsResponse> {
  const qs = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
  return readJson<CampaignRecipientsResponse>(
    `/api/admin/campaigns/${encodeURIComponent(campaignId)}/recipients?${qs.toString()}`,
    token,
    { signal },
    'Unable to load campaign recipients.',
  );
}

/** --- Public opt-out --- */

export async function submitMarketingOptOut(token: string): Promise<MarketingOptOutResponse> {
  const res = await fetch('/api/public/marketing/opt-out', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token }),
  });
  if (!res.ok) {
    let message = 'This unsubscribe link is invalid or expired.';
    try {
      const body = (await res.json()) as { error?: { message?: string }; detail?: string };
      if (body.error?.message) message = body.error.message;
      else if (typeof body.detail === 'string') message = body.detail;
    } catch {
      // ignore parse errors
    }
    throw new ApiError(message, res.status);
  }
  return (await res.json()) as MarketingOptOutResponse;
}
