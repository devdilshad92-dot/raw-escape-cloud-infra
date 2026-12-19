import { useState, type FormEvent } from 'react';
import { useAdminAction } from '../../../hooks/useAdminAction';
import { useAdminResource } from '../../../hooks/useAdminResource';
import {
  changeWaiver,
  deleteWaiverDraft,
  fetchWaiverVersions,
  saveWaiverDraft,
} from '../../../services/waiverApi';
import type { WaiverDraftInput, WaiverVersion } from '../../../types/waiver';
import {
  Alert,
  Badge,
  Done,
  Empty,
  INSIGHT_BTN,
  INSIGHT_INPUT,
  INSIGHT_LABEL,
  INSIGHT_PRIMARY,
} from './InsightParts';

type Draft = WaiverDraftInput & { id: string | null };
type Ask = { id: string; action: 'publish' | 'retire' | 'delete' };

// Starts blank: the wording is a legal decision, so the form never suggests any.
const EMPTY: Draft = { id: null, title: '', body: '', guardianStatement: '' };
const TEXTAREA = `${INSIGHT_INPUT} py-2`;
const STATUS = {
  DRAFT: 'Draft',
  PUBLISHED: 'In use',
  RETIRED: 'Retired',
} as const;
const ASK: Record<Ask['action'], { text: string; button: string; done: string }> = {
  publish: {
    text: 'Every traveller on a confirmed booking must sign this before their departure shows as ready. It replaces the waiver in use, and it cannot be edited afterwards. Signatures already given still count.',
    button: 'Publish this waiver',
    done: 'Waiver published.',
  },
  retire: {
    text: 'Travellers will no longer be asked to sign. Signed copies are kept.',
    button: 'Switch waivers off',
    done: 'Waivers are switched off.',
  },
  delete: {
    text: 'This draft will be deleted.',
    button: 'Delete draft',
    done: 'Draft deleted.',
  },
};

export function WaiverEditor({ getToken }: { getToken: () => Promise<string | null> }) {
  const { data, error, reload } = useAdminResource(getToken, fetchWaiverVersions);
  const action = useAdminAction(getToken);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const run = async (work: (token: string) => Promise<unknown>, done: string) => {
    setMessage(null);
    const ok = await action.run(async (token) => {
      await work(token);
    });
    if (!ok) return;
    setMessage(done);
    setDraft(null);
    setAsk(null);
    await reload();
  };

  const save = (event: FormEvent) => {
    event.preventDefault();
    if (!draft) return;
    const { id, ...input } = draft;
    void run(
      (token) => saveWaiverDraft(token, input, id),
      'Draft saved. Nobody sees it until you publish it.',
    );
  };

  const edit = (waiver: WaiverVersion, keep: boolean) => {
    setMessage(null);
    setDraft({
      id: keep ? waiver.id : null,
      title: waiver.title,
      body: waiver.body,
      guardianStatement: waiver.guardianStatement,
    });
  };

  return (
    <section aria-labelledby="waiver-editor-heading" className="studio-card flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h3 id="waiver-editor-heading" className="font-semibold text-admin-gray-900">
          Traveller waiver
        </h3>
        <p className="text-sm text-admin-gray-600">
          Each traveller signs on the booking page or on the leader&apos;s phone. A parent or
          guardian signs for anyone under 18. Ask a lawyer to check the wording first.
        </p>
      </div>
      {error && <Alert>{error}</Alert>}
      {action.error && <Alert>{action.error}</Alert>}
      {message && <Done>{message}</Done>}
      {data && !data.some((w) => w.status === 'PUBLISHED') && (
        <Empty>No waiver is in use, so nobody is asked to sign.</Empty>
      )}
      <ul className="flex flex-col gap-3">
        {data?.map((waiver) => (
          <li key={waiver.id} className="rounded-2xl border border-admin-gray-200 p-4">
            <div className="flex flex-wrap items-center gap-2">
              <p className="min-w-0 flex-1 basis-40 break-words font-semibold text-admin-gray-900">
                {waiver.title}
              </p>
              <Badge tone={waiver.status === 'PUBLISHED' ? 'good' : 'plain'}>
                {STATUS[waiver.status]}
              </Badge>
            </div>
            <p className="text-xs text-admin-gray-500">
              {waiver.version ? `Version ${waiver.version} · ` : ''}
              {waiver.signatureCount} {waiver.signatureCount === 1 ? 'signature' : 'signatures'}
            </p>
            <details className="mt-2 text-sm text-admin-gray-700">
              <summary className="flex min-h-[44px] cursor-pointer items-center font-semibold">
                Read the text
              </summary>
              <p className="whitespace-pre-line break-words">{waiver.body}</p>
              <p className="mt-3 font-semibold">Parent or guardian consent</p>
              <p className="whitespace-pre-line break-words">{waiver.guardianStatement}</p>
            </details>
            <div className="mt-2 flex flex-wrap gap-2">
              {waiver.status === 'DRAFT' ? (
                <>
                  <button type="button" onClick={() => edit(waiver, true)} className={INSIGHT_BTN}>
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => setAsk({ id: waiver.id, action: 'publish' })}
                    className={INSIGHT_BTN}
                  >
                    Publish…
                  </button>
                  <button
                    type="button"
                    onClick={() => setAsk({ id: waiver.id, action: 'delete' })}
                    className={INSIGHT_BTN}
                  >
                    Delete…
                  </button>
                </>
              ) : (
                <button type="button" onClick={() => edit(waiver, false)} className={INSIGHT_BTN}>
                  New version
                </button>
              )}
              {waiver.status === 'PUBLISHED' && (
                <button
                  type="button"
                  onClick={() => setAsk({ id: waiver.id, action: 'retire' })}
                  className={INSIGHT_BTN}
                >
                  Switch off…
                </button>
              )}
            </div>
            {ask?.id === waiver.id && (
              <div className="mt-3 flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3">
                <p className="text-sm text-amber-900">{ASK[ask.action].text}</p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={action.busy}
                    onClick={() =>
                      void run(
                        (token) =>
                          ask.action === 'delete'
                            ? deleteWaiverDraft(token, ask.id)
                            : changeWaiver(token, ask.id, ask.action),
                        ASK[ask.action].done,
                      )
                    }
                    className={INSIGHT_PRIMARY}
                  >
                    {ASK[ask.action].button}
                  </button>
                  <button type="button" onClick={() => setAsk(null)} className={INSIGHT_BTN}>
                    Not now
                  </button>
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
      {!draft ? (
        <button
          type="button"
          onClick={() => {
            setMessage(null);
            setDraft(EMPTY);
          }}
          className={`${INSIGHT_BTN} w-full sm:w-fit`}
        >
          Write a waiver draft
        </button>
      ) : (
        <form
          onSubmit={save}
          aria-label="Waiver draft"
          className="flex flex-col gap-4 rounded-2xl border border-admin-gray-200 bg-admin-gray-50 p-4"
        >
          <label className="flex flex-col gap-1">
            <span className={INSIGHT_LABEL}>Title</span>
            <input
              required
              minLength={3}
              maxLength={150}
              value={draft.title}
              onChange={(e) => setDraft({ ...draft, title: e.target.value })}
              className={INSIGHT_INPUT}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className={INSIGHT_LABEL}>Waiver text (at least 100 characters)</span>
            <textarea
              required
              rows={12}
              minLength={100}
              maxLength={30000}
              value={draft.body}
              onChange={(e) => setDraft({ ...draft, body: e.target.value })}
              className={TEXTAREA}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className={INSIGHT_LABEL}>What a parent or guardian agrees to</span>
            <textarea
              required
              rows={4}
              minLength={20}
              maxLength={3000}
              value={draft.guardianStatement}
              onChange={(e) => setDraft({ ...draft, guardianStatement: e.target.value })}
              className={TEXTAREA}
            />
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={action.busy} className={INSIGHT_PRIMARY}>
              {action.busy ? 'Saving…' : 'Save draft'}
            </button>
            <button type="button" onClick={() => setDraft(null)} className={INSIGHT_BTN}>
              Close without saving
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
