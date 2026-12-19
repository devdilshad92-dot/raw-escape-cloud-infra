import { AlertCircle, AlertTriangle, ChevronRight, Info, ShieldAlert } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { fetchAttentionItems } from '../../services/departuresApi';
import type { AttentionItem, AttentionSeverity } from '../../types/departures';
import type { AdminTabKey } from '../../utils/adminRoles';

interface AttentionListProps {
  getToken: () => Promise<string | null>;
  allowedTabs?: AdminTabKey[];
  onOpen: (tab: AdminTabKey, batchId?: string | null) => void;
  title?: string;
}

const SEVERITY_META: Record<
  AttentionSeverity,
  { label: string; badgeClass: string; borderClass: string; Icon: typeof AlertCircle }
> = {
  critical: {
    label: 'Critical',
    badgeClass: 'bg-error-container text-danger-ink',
    borderClass: 'border-error-container',
    Icon: ShieldAlert,
  },
  high: {
    label: 'High',
    badgeClass: 'bg-warning-container text-warning',
    borderClass: 'border-warning-container',
    Icon: AlertTriangle,
  },
  medium: {
    label: 'Medium',
    badgeClass: 'bg-admin-gold-50 text-admin-gold-800',
    borderClass: 'border-admin-gold-200',
    Icon: AlertCircle,
  },
  info: {
    label: 'Info',
    badgeClass: 'bg-admin-gray-100 text-admin-gray-700',
    borderClass: 'border-admin-gray-200',
    Icon: Info,
  },
};

export function AttentionList({
  getToken,
  allowedTabs,
  onOpen,
  title = 'Needs attention',
}: AttentionListProps) {
  const [items, setItems] = useState<AttentionItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setIsLoading(true);
      setError(null);
      try {
        const token = await getToken();
        if (!token) {
          setItems([]);
          return;
        }
        const data = await fetchAttentionItems(token, signal);
        setItems(data);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setError(err instanceof Error ? err.message : 'Unable to load attention items.');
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

  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void load();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, [load]);

  const visibleItems = allowedTabs
    ? items.filter((item) => allowedTabs.includes(item.tab as AdminTabKey))
    : items;

  return (
    <section aria-label={title} className="studio-card flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <h3 className="font-admin-sans text-base font-semibold text-admin-gray-900">{title}</h3>
        {!isLoading && !error && (
          <span className="font-mono text-xs text-admin-gray-500 tabular-nums">
            {visibleItems.length} {visibleItems.length === 1 ? 'item' : 'items'}
          </span>
        )}
      </div>

      {isLoading && items.length === 0 ? (
        <div
          aria-busy="true"
          aria-label="Loading attention items"
          className="h-16 rounded-xl bg-admin-gray-100 animate-pulse"
        />
      ) : error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-error-container bg-error-container/30 p-3 text-sm text-danger-ink"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void load()}
            className="min-h-[44px] rounded-lg border border-danger-ink/30 bg-white px-4 text-sm font-semibold text-danger-ink hover:bg-admin-gray-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600"
          >
            Retry
          </button>
        </div>
      ) : visibleItems.length === 0 ? (
        <p className="rounded-xl border border-admin-gray-200 bg-admin-gray-50 px-4 py-3 text-sm text-admin-gray-600">
          Nothing needs attention right now.
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {visibleItems.map((item) => {
            const meta = SEVERITY_META[item.severity] ?? SEVERITY_META.info;
            const Icon = meta.Icon;
            return (
              <li key={item.id ?? `${item.key}:${item.batchId ?? ''}`}>
                <button
                  type="button"
                  onClick={() => onOpen(item.tab as AdminTabKey, item.batchId)}
                  className={`flex min-h-[56px] w-full items-center gap-3 rounded-xl border bg-white p-3 text-left hover:border-admin-green-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600 ${meta.borderClass}`}
                >
                  <span className="flex min-w-0 flex-1 flex-col items-start gap-1.5 sm:flex-row sm:items-center sm:gap-3">
                    <span
                      className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-[0.04em] ${meta.badgeClass}`}
                    >
                      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{meta.label}</span>
                    </span>
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span className="text-sm font-medium text-admin-gray-900">{item.title}</span>
                      {item.why && (
                        <span className="text-xs text-admin-gray-600">{item.why}</span>
                      )}
                      {item.figures && item.figures.length > 0 && (
                        <span className="text-xs tabular-nums text-admin-gray-600">
                          {item.figures.join(' · ')}
                        </span>
                      )}
                      {item.action && (
                        <span className="text-xs font-semibold text-admin-green-800">
                          {item.action}
                        </span>
                      )}
                    </span>
                  </span>
                  <ChevronRight className="h-5 w-5 shrink-0 text-admin-gray-400" aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
