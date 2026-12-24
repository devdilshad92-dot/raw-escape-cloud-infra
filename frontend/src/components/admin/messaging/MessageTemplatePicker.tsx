import { MessageSquare, X } from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useFocusTrap } from '../../../hooks/useFocusTrap';
import {
  fetchMessageTemplates,
  logManualMessageOpen,
} from '../../../services/loyaltyMessagingApi';
import {
  TEMPLATE_LANGUAGE_LABELS,
  type FollowUpPurpose,
  type MessageTemplate,
  type MessageTemplateKind,
  type TemplateLanguage,
} from '../../../types/loyaltyMessaging';
import {
  buildWhatsAppSendUrl,
  missingPlaceholders,
  openWhatsAppAfter,
  renderTemplateText,
  TEMPLATE_KIND_LABELS,
  type TemplateVars,
} from '../../../utils/messageTemplates';

function languageOf(t: MessageTemplate): TemplateLanguage {
  return t.language ?? 'en';
}

interface MessageTemplatePickerProps {
  phone: string;
  recipientLabel: string;
  vars: TemplateVars;
  kind?: MessageTemplateKind;
  customerId?: string | null;
  bookingId?: string | null;
  leadId?: string | null;
  getToken: () => Promise<string | null>;
  buttonLabel?: string;
  /** Logged with the message so the server can check consent for this follow-up. */
  purpose?: FollowUpPurpose;
  /** A ready-made English draft offered before the saved templates. */
  suggestion?: string;
}

const SUGGESTED_ID = 'suggested';

/**
 * WhatsApp message picker: choose a template, check the text, then open WhatsApp.
 * Campaign templates are never offered here; they need the customer's opt-out link.
 */
export function MessageTemplatePicker({
  phone,
  recipientLabel,
  vars,
  kind,
  customerId,
  bookingId,
  leadId,
  getToken,
  buttonLabel = 'Message',
  purpose,
  suggestion,
}: MessageTemplatePickerProps) {
  const [open, setOpen] = useState(false);
  const [templates, setTemplates] = useState<MessageTemplate[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [language, setLanguage] = useState<TemplateLanguage>('en');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isLogging, setIsLogging] = useState(false);
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);

  useFocusTrap(open, dialogRef, () => setOpen(false));

  const load = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      const all = await fetchMessageTemplates(token, { activeOnly: true });
      // The suggested category first, the rest after it.
      const rows = all
        .filter((t) => t.kind !== 'CAMPAIGN')
        .sort((a, b) => Number(b.kind === kind) - Number(a.kind === kind));
      if (suggestion) {
        const now = new Date().toISOString();
        rows.unshift({
          id: SUGGESTED_ID,
          name: 'Suggested message',
          kind: kind ?? 'FOLLOW_UP',
          body: suggestion,
          language: 'en',
          isActive: true,
          createdAt: now,
          updatedAt: now,
        });
      }
      setTemplates(rows);
      // Stay in the chosen language while it has templates; otherwise use one that does.
      setLanguage((prev) =>
        rows.some((t) => languageOf(t) === prev) ? prev : rows[0] ? languageOf(rows[0]) : prev,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load templates.');
    } finally {
      setIsLoading(false);
    }
  }, [getToken, kind, suggestion]);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  const languages = useMemo(
    () =>
      (Object.keys(TEMPLATE_LANGUAGE_LABELS) as TemplateLanguage[]).filter((l) =>
        templates.some((t) => languageOf(t) === l),
      ),
    [templates],
  );
  const shown = useMemo(
    () => templates.filter((t) => languageOf(t) === language),
    [templates, language],
  );
  // The chosen template if it is in this language, else the first one that is.
  const selected = useMemo(
    () => shown.find((t) => t.id === selectedId) ?? shown[0] ?? null,
    [shown, selectedId],
  );
  const preview = useMemo(
    () => (selected ? renderTemplateText(selected.body, vars) : ''),
    [selected, vars],
  );

  const missing = useMemo(
    () => (selected ? missingPlaceholders(selected.body, vars) : []),
    [selected, vars],
  );

  const handleOpenWhatsApp = async () => {
    if (!selected || !phone || isLogging || missing.length > 0) return;
    setIsLogging(true);
    setError(null);
    try {
      await openWhatsAppAfter(buildWhatsAppSendUrl(phone, preview), async () => {
        const token = await getToken();
        if (!token) throw new Error('Administrator session expired. Please sign in again.');
        await logManualMessageOpen(token, {
          customerId: customerId ?? null,
          bookingId: bookingId ?? null,
          leadId: leadId ?? null,
          templateId: selected.id === SUGGESTED_ID ? null : selected.id,
          purpose: purpose ?? null,
        });
      });
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to open WhatsApp.');
    } finally {
      setIsLogging(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-admin-gray-200 bg-white px-3 text-sm font-semibold text-admin-green-700 hover:bg-admin-green-50"
      >
        <MessageSquare className="h-4 w-4" aria-hidden="true" />
        {buttonLabel}
      </button>

      {open &&
        createPortal(
          <div
            className="admin-studio fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4"
            onClick={(e) => {
              e.stopPropagation();
              if (e.target === e.currentTarget) setOpen(false);
            }}
          >
            <div
              ref={dialogRef}
              role="dialog"
              aria-modal="true"
              aria-labelledby={titleId}
              className="flex max-h-[90vh] w-full flex-col gap-4 overflow-y-auto rounded-t-2xl bg-white p-4 shadow-xl sm:max-w-lg sm:rounded-2xl sm:p-6"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-3">
                <h2 id={titleId} className="font-admin-display text-lg font-semibold text-admin-gray-900">
                  Message {recipientLabel}
                </h2>
                <button
                  type="button"
                  aria-label="Close message picker"
                  onClick={() => setOpen(false)}
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full border border-admin-gray-200 text-admin-gray-600"
                >
                  <X className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>

              {isLoading ? (
                <div aria-busy="true" className="h-24 animate-pulse rounded-xl bg-admin-gray-50" />
              ) : error && templates.length === 0 ? null : templates.length === 0 ? (
                <p className="text-sm text-admin-gray-600">
                  No message templates yet. Operations can add them under Campaigns, in Templates.
                </p>
              ) : (
                <>
                  {languages.length > 1 && (
                    <div role="group" aria-label="Message language" className="flex gap-2">
                      {languages.map((l) => (
                        <button
                          key={l}
                          type="button"
                          aria-pressed={language === l}
                          onClick={() => setLanguage(l)}
                          className={`min-h-[44px] flex-1 rounded-xl border px-3 text-sm font-semibold ${
                            language === l
                              ? 'border-admin-green-700 bg-admin-green-50 text-admin-green-800'
                              : 'border-admin-gray-200 bg-white text-admin-gray-700'
                          }`}
                        >
                          {l === 'ml' ? 'മലയാളം' : TEMPLATE_LANGUAGE_LABELS[l]}
                        </button>
                      ))}
                    </div>
                  )}
                  <label className="flex flex-col gap-1 font-label text-label-sm font-semibold text-admin-gray-800">
                    Template
                    <select
                      value={selected?.id ?? ''}
                      onChange={(e) => setSelectedId(e.target.value)}
                      className="min-h-[44px] w-full rounded-xl border border-admin-gray-200 bg-white px-3 text-base text-admin-gray-900"
                    >
                      {shown.map((tpl) => (
                        <option key={tpl.id} value={tpl.id}>
                          {tpl.id === SUGGESTED_ID
                            ? tpl.name
                            : `${tpl.name} (${TEMPLATE_KIND_LABELS[tpl.kind]})`}
                        </option>
                      ))}
                    </select>
                  </label>

                  <div className="rounded-xl border border-admin-gray-200 bg-admin-gray-50 p-3">
                    <p className="text-xs font-semibold uppercase tracking-wide text-admin-gray-500">
                      Message preview
                    </p>
                    <p
                      lang={language}
                      className="mt-1 whitespace-pre-wrap text-sm text-admin-gray-800"
                    >
                      {preview}
                    </p>
                  </div>

                  {missing.length > 0 && (
                    <p role="alert" className="text-sm font-medium text-error">
                      No value here for {missing.map((key) => `{{${key}}}`).join(', ')}. Choose
                      another template.
                    </p>
                  )}

                  <p className="text-xs text-admin-gray-500">
                    Opens WhatsApp on your device so you can review and send by hand.
                  </p>
                </>
              )}

              {error && (
                <p role="alert" className="text-sm font-medium text-error">
                  {error}
                </p>
              )}

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="min-h-[44px] rounded-xl border border-admin-gray-200 bg-white px-4 text-sm font-semibold text-admin-gray-700"
                >
                  Close
                </button>
                <button
                  type="button"
                  disabled={!selected || !phone || isLogging || missing.length > 0}
                  onClick={() => void handleOpenWhatsApp()}
                  className="min-h-[44px] rounded-xl bg-admin-green-700 px-5 text-sm font-semibold text-white hover:bg-admin-green-800 disabled:opacity-60"
                >
                  {isLogging ? 'Opening…' : 'Open WhatsApp'}
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
