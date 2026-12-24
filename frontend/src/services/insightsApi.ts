import type {
  BatchCostPlan,
  CashFlow,
  CostEstimateLine,
  DemandResponse,
  DepartureProjection,
  FinanceReview,
  FollowUpItem,
  InsightsConfig,
  LeaderSuggestion,
  LeadPrioritiesResponse,
  TodaySnapshot,
  TripQuality,
  WaitlistMatch,
} from '../types/insights';
import { adminRequest } from './adminCmsApi';

export async function adminJson<T>(
  path: string,
  token: string,
  fallback: string,
  init: RequestInit = {},
): Promise<T> {
  const response = await adminRequest(`/api/admin${path}`, token, init, fallback);
  return (await response.json()) as T;
}

const get =
  <T>(path: string, fallback: string) =>
  (token: string, signal?: AbortSignal): Promise<T> =>
    adminJson<T>(path, token, fallback, { signal });

export const fetchInsightsSettings = get<InsightsConfig>(
  '/insights-settings',
  'Unable to load the alert settings.',
);
export const fetchProjections = get<DepartureProjection[]>(
  '/insights/projections',
  'Unable to load the profit forecasts.',
);
export const fetchToday = get<TodaySnapshot>('/insights/today', 'Unable to load today’s figures.');
export const fetchDemand = get<DemandResponse>('/insights/demand', 'Unable to load demand.');
export const fetchWaitlistMatches = get<WaitlistMatch[]>(
  '/insights/waitlist-matches',
  'Unable to load waitlist suggestions.',
);
export const fetchLeadPriorities = get<LeadPrioritiesResponse>(
  '/insights/lead-priorities',
  'Unable to load lead priorities.',
);
export const fetchFollowUps = get<FollowUpItem[]>(
  '/insights/follow-ups',
  'Unable to load follow-ups.',
);
export const fetchFinanceReview = get<FinanceReview>(
  '/finance/review',
  'Unable to load the money checks.',
);
export const fetchCashFlow = get<CashFlow>('/finance/cash-flow', 'Unable to load the cash flow.');
export const fetchDataQuality = get<TripQuality[]>(
  '/data-quality',
  'Unable to check the trek pages.',
);

export function saveInsightsSettings(token: string, config: InsightsConfig): Promise<InsightsConfig> {
  return adminJson('/insights-settings', token, 'Unable to save the alert settings.', {
    method: 'PUT',
    body: JSON.stringify(config),
  });
}

export function fetchCostPlan(
  token: string,
  batchId: string,
  signal?: AbortSignal,
): Promise<BatchCostPlan> {
  return adminJson(`/batches/${batchId}/cost-estimates`, token, 'Unable to load the cost plan.', {
    signal,
  });
}

export function saveCostPlan(
  token: string,
  batchId: string,
  lines: CostEstimateLine[],
): Promise<BatchCostPlan> {
  return adminJson(`/batches/${batchId}/cost-estimates`, token, 'Unable to save the cost plan.', {
    method: 'PUT',
    body: JSON.stringify({ lines }),
  });
}

export function fetchLeaderSuggestions(
  token: string,
  batchId: string,
  signal?: AbortSignal,
): Promise<LeaderSuggestion[]> {
  return adminJson(
    `/batches/${batchId}/leader-suggestions`,
    token,
    'Unable to load leader suggestions.',
    { signal },
  );
}
