export interface LoyaltyTierConfig {
  name: string;
  minCompletedTrips: number;
}

export interface LoyaltyConfig {
  enabled: boolean;
  pointsPer1000Inr: number;
  inrPerPoint: number;
  minRedeemPoints: number;
  maxRedeemPercent: number;
  expiryMonths: number | null;
  tiers: LoyaltyTierConfig[];
}

export interface LoyaltyEntry {
  id: string;
  customerId: string;
  bookingId: string | null;
  kind: 'EARN' | 'REDEEM' | 'REVERSAL' | 'ADJUST' | 'EXPIRE' | string;
  points: number;
  note: string | null;
  createdBy: string | null;
  createdAt: string;
}

export interface LoyaltyAdjustResponse {
  entry: LoyaltyEntry;
  balance: number;
}

export type MessageTemplateKind = 'BOOKING' | 'BALANCE' | 'DEPARTURE' | 'FOLLOW_UP' | 'CAMPAIGN';

export interface MessageTemplate {
  id: string;
  name: string;
  kind: MessageTemplateKind;
  body: string;
  /** English or Malayalam. */
  language?: TemplateLanguage;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface MessageTemplateInput {
  name: string;
  kind: MessageTemplateKind;
  body: string;
  language?: TemplateLanguage;
  isActive?: boolean;
}

export type TemplateLanguage = 'en' | 'ml';

export const TEMPLATE_LANGUAGE_LABELS: Record<TemplateLanguage, string> = {
  en: 'English',
  ml: 'മലയാളം (Malayalam)',
};

export interface MessageLogInput {
  customerId?: string | null;
  bookingId?: string | null;
  leadId?: string | null;
  templateId?: string | null;
  campaignId?: string | null;
  /** Set for a follow-up; the server checks consent for it before logging. */
  purpose?: FollowUpPurpose | null;
}

export type FollowUpPurpose =
  | 'ABANDONED_CHECKOUT'
  | 'REVIEW_REQUEST'
  | 'INACTIVE_CUSTOMER'
  | 'QUOTE_EXPIRING'
  | 'BALANCE_REMINDER'
  | 'ROSTER_REMINDER'
  | 'DEPARTURE_UPDATE';

export interface MessageLogResponse {
  id: string;
  customerId: string | null;
  bookingId: string | null;
  leadId: string | null;
  templateId: string | null;
  campaignId: string | null;
  channel: string;
  status: string;
  createdBy: string | null;
  createdAt: string;
}

export type CampaignStatus = 'DRAFT' | 'ACTIVE' | 'DONE';

export interface CampaignSegment {
  tags: string[];
  lastTripBefore: string | null;
  lastTripAfter: string | null;
  tripIds: string[];
  minCompletedTrips: number | null;
}

export interface Campaign {
  id: string;
  name: string;
  segment: CampaignSegment;
  templateId: string | null;
  status: CampaignStatus;
  recipientCount: number;
  openedCount: number;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CampaignInput {
  name: string;
  segment: CampaignSegment;
  templateId: string;
  status?: CampaignStatus;
}

export interface CampaignRecipient {
  customerId: string;
  fullName: string;
  phone: string;
  tags: string[];
  tripsCompleted: number;
  lastTripDate: string | null;
  opened: boolean;
  openedAt: string | null;
  optOutUrl: string;
}

export interface CampaignRecipientsResponse {
  items: CampaignRecipient[];
  total: number;
  openedTotal: number;
  page: number;
  pageSize: number;
}

export interface MarketingOptOutResponse {
  optedOut: boolean;
  message: string;
}
