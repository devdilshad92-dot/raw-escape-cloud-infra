import { useCallback, useEffect, useState } from 'react';
import {
  deleteAdminQuestion,
  fetchAdminQuestions,
  updateAdminQuestion,
} from '../../services/adminCmsApi';
import type { AdminTripQuestion, TripQuestionStatus } from '../../types/admin';

interface AdminQuestionsSectionProps {
  getToken: () => Promise<string | null>;
}

/**
 * Moderation and reply queue for public "Ask an Expedition Leader" trip questions.
 */
export function AdminQuestionsSection({ getToken }: AdminQuestionsSectionProps) {
  const [questions, setQuestions] = useState<AdminTripQuestion[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [answerDrafts, setAnswerDrafts] = useState<Record<string, string>>({});
  const [isLoading, setIsLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadQuestions = useCallback(
    async (filterValue = statusFilter) => {
      setIsLoading(true);
      setError(null);
      try {
        const token = await getToken();
        if (!token) throw new Error('Administrator session expired.');
        const data = await fetchAdminQuestions(
          token,
          filterValue !== 'ALL' ? { status: filterValue } : {},
        );
        setQuestions(data);
        setAnswerDrafts(
          Object.fromEntries(data.map((q) => [q.id, q.answerText ?? ''])),
        );
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load trip questions.');
      } finally {
        setIsLoading(false);
      }
    },
    [getToken, statusFilter],
  );

  useEffect(() => {
    void loadQuestions(statusFilter);
  }, [loadQuestions, statusFilter]);

  const handleModerate = async (
    item: AdminTripQuestion,
    nextStatus: TripQuestionStatus,
    nextPublished: boolean,
  ) => {
    setError(null);
    setStatusMessage(null);
    setBusyId(item.id);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      const answer = (answerDrafts[item.id] ?? '').trim() || null;
      const updated = await updateAdminQuestion(token, item.id, {
        answerText: answer,
        status: nextStatus,
        isPublished: nextPublished,
      });
      setQuestions((prev) => prev.map((q) => (q.id === updated.id ? updated : q)));
      setStatusMessage(`Updated question for ${updated.tripTitle}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update question.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (id: string) => {
    setError(null);
    setStatusMessage(null);
    setBusyId(id);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      await deleteAdminQuestion(token, id);
      setQuestions((prev) => prev.filter((q) => q.id !== id));
      setStatusMessage('Question deleted.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete question.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section
      aria-labelledby="admin-questions-heading"
      data-testid="admin-questions-section"
      className="p-3.5 sm:p-gutter-lg md:p-gutter-xl rounded-xl bg-admin-gray-50 border border-admin-gray-200 flex flex-col gap-gutter-lg"
    >
      <div className="flex flex-wrap items-center justify-between gap-gutter-md border-b border-admin-gray-200 pb-gutter-md">
        <div>
          <h2 id="admin-questions-heading" className="font-headline text-headline-md text-admin-gray-900">
            Expedition Q&amp;A Queue
          </h2>
          <p className="font-body text-body-md text-admin-gray-500">
            Reply to traveller questions and publish approved answers on destination pages.
          </p>
        </div>

        <label className="flex items-center gap-2">
          <span className="font-label text-label-sm text-admin-gray-500">Status</span>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="min-h-[40px] rounded-md border border-admin-gray-200 bg-white px-2 text-body-sm"
          >
            <option value="ALL">All</option>
            <option value="PENDING">Pending</option>
            <option value="APPROVED">Approved</option>
            <option value="REJECTED">Rejected</option>
          </select>
        </label>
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

      {isLoading ? (
        <div aria-busy="true" className="h-32 rounded-lg bg-admin-gray-100 animate-pulse" />
      ) : questions.length === 0 ? (
        <p className="font-body text-body-md text-admin-gray-500">
          No questions match the current filter.
        </p>
      ) : (
        <div className="flex flex-col gap-gutter-md">
          {questions.map((item) => (
            <article
              key={item.id}
              data-testid={`admin-question-${item.id}`}
              className="p-gutter-md rounded-lg bg-white border border-admin-gray-200 flex flex-col gap-gutter-sm"
            >
              <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
                <div className="flex flex-wrap items-center gap-gutter-xs">
                  <span className="px-2 py-0.5 rounded bg-admin-green-100 text-admin-green-900 font-mono text-mono-sm">
                    {item.tripTitle}
                  </span>
                  <span className="font-label text-label-md text-admin-gray-900">{item.askerName}</span>
                  {item.askerEmail && (
                    <span className="font-mono text-mono-sm text-admin-gray-500">
                      ({item.askerEmail})
                    </span>
                  )}
                </div>
                <span className="font-mono text-mono-sm text-admin-green-700">
                  {item.status} {item.isPublished ? '· Published' : '· Hidden'}
                </span>
              </div>

              <p className="font-headline text-title-sm text-admin-gray-900">{item.questionText}</p>

              <label className="flex flex-col gap-1">
                <span className="font-label text-label-sm text-admin-gray-500">
                  Expedition Leader Reply
                </span>
                <textarea
                  rows={2}
                  maxLength={2000}
                  value={answerDrafts[item.id] ?? ''}
                  onChange={(e) =>
                    setAnswerDrafts((prev) => ({ ...prev, [item.id]: e.target.value }))
                  }
                  placeholder="Write an accurate answer before approving..."
                  className="w-full rounded-md border border-admin-gray-200 bg-white p-2 text-body-sm"
                />
              </label>

              <div className="flex flex-wrap items-center justify-end gap-gutter-sm">
                <button
                  type="button"
                  disabled={busyId === item.id}
                  onClick={() => handleModerate(item, 'APPROVED', true)}
                  className="min-h-[38px] px-gutter-md rounded-md bg-admin-green-700 text-white font-label text-label-sm disabled:opacity-50"
                >
                  Approve &amp; Publish
                </button>
                <button
                  type="button"
                  disabled={busyId === item.id}
                  onClick={() => handleModerate(item, 'REJECTED', false)}
                  className="min-h-[38px] px-gutter-md rounded-md border border-admin-gray-300 font-label text-label-sm disabled:opacity-50"
                >
                  Reject
                </button>
                <button
                  type="button"
                  disabled={busyId === item.id}
                  onClick={() => handleDelete(item.id)}
                  className="min-h-[38px] px-gutter-md rounded-md border border-error text-error font-label text-label-sm disabled:opacity-50"
                >
                  Delete
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

