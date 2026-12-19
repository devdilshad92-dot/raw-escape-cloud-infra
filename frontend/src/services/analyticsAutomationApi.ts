import { adminRequest } from './adminCmsApi';
import type {
  AnalyticsCompare,
  AnalyticsResponse,
  AutomationDryRunResponse,
  AutomationMeta,
  AutomationRule,
  AutomationRuleInput,
  AutomationRun,
  AutomationRunStatus,
  SavedReport,
  SavedReportConfig,
} from '../types/analyticsAutomation';

const XLSX_ACCEPT = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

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

/** --- Analytics --- */

export function fetchAnalytics(
  token: string,
  opts: { from: string; to: string; compare: AnalyticsCompare },
  signal?: AbortSignal,
): Promise<AnalyticsResponse> {
  const params = new URLSearchParams({
    from: opts.from,
    to: opts.to,
    compare: opts.compare,
  });
  return readJson<AnalyticsResponse>(
    `/api/admin/analytics?${params.toString()}`,
    token,
    { signal },
    'Unable to load analytics.',
  );
}

export async function exportAnalyticsXlsx(
  token: string,
  opts: { from: string; to: string; compare: AnalyticsCompare },
): Promise<void> {
  const params = new URLSearchParams({
    from: opts.from,
    to: opts.to,
    compare: opts.compare,
  });
  const res = await adminRequest(
    `/api/admin/analytics/export.xlsx?${params.toString()}`,
    token,
    { headers: { Accept: XLSX_ACCEPT } },
    'Unable to export analytics workbook.',
  );
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `raw-escape-analytics-${opts.from}-${opts.to}.xlsx`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export function fetchSavedReports(
  token: string,
  signal?: AbortSignal,
): Promise<SavedReport[]> {
  return readJson<SavedReport[]>(
    '/api/admin/analytics/saved-reports',
    token,
    { signal },
    'Unable to load saved reports.',
  );
}

export function createSavedReport(
  token: string,
  name: string,
  config: SavedReportConfig,
): Promise<SavedReport> {
  return readJson<SavedReport>(
    '/api/admin/analytics/saved-reports',
    token,
    { method: 'POST', body: JSON.stringify({ name, config }) },
    'Unable to save report.',
  );
}

export function deleteSavedReport(token: string, reportId: string): Promise<void> {
  return readJson<void>(
    `/api/admin/analytics/saved-reports/${encodeURIComponent(reportId)}`,
    token,
    { method: 'DELETE' },
    'Unable to delete saved report.',
  );
}

/** --- Automations --- */

export function fetchAutomationMeta(
  token: string,
  signal?: AbortSignal,
): Promise<AutomationMeta> {
  return readJson<AutomationMeta>(
    '/api/admin/automations/meta',
    token,
    { signal },
    'Unable to load automation metadata.',
  );
}

export function fetchAutomationRules(
  token: string,
  signal?: AbortSignal,
): Promise<AutomationRule[]> {
  return readJson<AutomationRule[]>(
    '/api/admin/automations/rules',
    token,
    { signal },
    'Unable to load automation rules.',
  );
}

export function createAutomationRule(
  token: string,
  payload: AutomationRuleInput,
): Promise<AutomationRule> {
  return readJson<AutomationRule>(
    '/api/admin/automations/rules',
    token,
    { method: 'POST', body: JSON.stringify(payload) },
    'Unable to create automation rule.',
  );
}

export function updateAutomationRule(
  token: string,
  ruleId: string,
  payload: Partial<AutomationRuleInput>,
): Promise<AutomationRule> {
  return readJson<AutomationRule>(
    `/api/admin/automations/rules/${encodeURIComponent(ruleId)}`,
    token,
    { method: 'PATCH', body: JSON.stringify(payload) },
    'Unable to update automation rule.',
  );
}

export function deleteAutomationRule(token: string, ruleId: string): Promise<void> {
  return readJson<void>(
    `/api/admin/automations/rules/${encodeURIComponent(ruleId)}`,
    token,
    { method: 'DELETE' },
    'Unable to delete automation rule.',
  );
}

export function dryRunAutomationRule(
  token: string,
  ruleId: string,
): Promise<AutomationDryRunResponse> {
  return readJson<AutomationDryRunResponse>(
    `/api/admin/automations/rules/${encodeURIComponent(ruleId)}/dry-run`,
    token,
    { method: 'POST' },
    'Unable to preview automation rule.',
  );
}

export function fetchAutomationRuns(
  token: string,
  opts: { ruleId?: string; status?: AutomationRunStatus | ''; limit?: number } = {},
  signal?: AbortSignal,
): Promise<AutomationRun[]> {
  const params = new URLSearchParams();
  if (opts.ruleId) params.set('rule_id', opts.ruleId);
  if (opts.status) params.set('status', opts.status);
  if (opts.limit) params.set('limit', String(opts.limit));
  const qs = params.toString();
  return readJson<AutomationRun[]>(
    `/api/admin/automations/runs${qs ? `?${qs}` : ''}`,
    token,
    { signal },
    'Unable to load automation run history.',
  );
}
