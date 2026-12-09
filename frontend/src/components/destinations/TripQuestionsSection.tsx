import { useState, type FormEvent } from 'react';
import { submitTripQuestion } from '../../services/landingApi';
import type { SectionCopy, TripQuestionPublic } from '../../types/landing';

interface TripQuestionsSectionProps {
  tripSlug: string;
  tripTitle: string;
  questions: TripQuestionPublic[];
  /** CMS heading and subtitle ({trip} becomes the trek title). */
  copy?: SectionCopy | null;
}

/**
 * Community Q&A ("Ask an Expedition Leader") section displaying approved answers and a submission form.
 */
export function TripQuestionsSection({
  tripSlug,
  tripTitle,
  questions,
  copy,
}: TripQuestionsSectionProps) {
  const [askerName, setAskerName] = useState('');
  const [askerEmail, setAskerEmail] = useState('');
  const [questionText, setQuestionText] = useState('');
  const [website, setWebsite] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);

    const trimmedName = askerName.trim();
    const trimmedQuestion = questionText.trim();
    if (trimmedName.length < 2) {
      setError('Please enter your name (at least 2 characters).');
      return;
    }
    if (trimmedQuestion.length < 8) {
      setError('Please write a question of at least 8 characters.');
      return;
    }

    setIsSubmitting(true);
    try {
      const result = await submitTripQuestion(tripSlug, {
        askerName: trimmedName,
        askerEmail: askerEmail.trim() || undefined,
        questionText: trimmedQuestion,
        website,
      });
      setFeedback(result.message);
      setAskerName('');
      setAskerEmail('');
      setQuestionText('');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to submit your question right now.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <section
      aria-labelledby="trip-qa-heading"
      data-testid="trip-questions-section"
      className="flex flex-col gap-gutter-lg p-gutter-lg rounded-xl border border-outline-variant bg-surface-container-low"
    >
      <div className="flex flex-col gap-1">
        <h2 id="trip-qa-heading" className="font-headline text-headline-md text-on-surface">
          {copy?.questionsHeading}
        </h2>
        {copy?.questionsSubtitle && (
          <p className="font-body text-body-md text-on-surface-variant">
            {copy.questionsSubtitle.replaceAll('{trip}', tripTitle)}
          </p>
        )}
      </div>

      {questions.length > 0 ? (
        <div className="flex flex-col gap-gutter-sm">
          {questions.map((item) => (
            <article
              key={item.id}
              className="p-gutter-md rounded-lg bg-surface border border-outline-variant flex flex-col gap-2"
            >
              <div className="flex items-baseline justify-between gap-gutter-sm">
                <h3 className="font-headline text-title-md text-on-surface">{item.questionText}</h3>
                <span className="font-mono text-mono-sm text-on-surface-variant shrink-0">
                  {item.askerName}
                </span>
              </div>
              <p className="font-body text-body-md text-on-surface-variant">{item.answerText}</p>
            </article>
          ))}
        </div>
      ) : (
        <p className="font-body text-body-sm text-on-surface-variant">
          No community questions answered yet. Be the first to ask about terrain, gear, or permits.
        </p>
      )}

      <form
        onSubmit={handleSubmit}
        noValidate
        className="pt-gutter-md border-t border-outline-variant flex flex-col gap-gutter-md"
      >
        <h3 className="font-headline text-title-md text-on-surface">Send a question</h3>

        {error && (
          <p role="alert" className="px-gutter-md py-gutter-sm rounded-md bg-error-container text-on-error-container font-body text-body-sm">
            {error}
          </p>
        )}

        {feedback && (
          <p role="status" className="px-gutter-md py-gutter-sm rounded-md bg-primary-container text-on-primary-container font-body text-body-sm">
            {feedback}
          </p>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-md">
          <div className="flex flex-col gap-1">
            <label htmlFor="qa-asker-name" className="font-label text-label-md text-on-surface">
              Your name
            </label>
            <input
              id="qa-asker-name"
              type="text"
              required
              minLength={2}
              maxLength={120}
              value={askerName}
              onChange={(e) => setAskerName(e.target.value)}
              placeholder="Asha Menon"
              className="min-h-[44px] px-gutter-md rounded-md border border-outline bg-surface text-on-surface font-body text-body-md"
            />
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor="qa-asker-email" className="font-label text-label-md text-on-surface">
              Email (optional, kept private)
            </label>
            <input
              id="qa-asker-email"
              type="email"
              maxLength={255}
              value={askerEmail}
              onChange={(e) => setAskerEmail(e.target.value)}
              placeholder="asha@example.com"
              className="min-h-[44px] px-gutter-md rounded-md border border-outline bg-surface text-on-surface font-body text-body-md"
            />
          </div>
        </div>

        {/* Honeypot for spam bots; hidden visually and from screen readers */}
        <div className="hidden" aria-hidden="true">
          <label htmlFor="qa-website">Website</label>
          <input
            id="qa-website"
            type="text"
            tabIndex={-1}
            autoComplete="off"
            value={website}
            onChange={(e) => setWebsite(e.target.value)}
          />
        </div>

        <div className="flex flex-col gap-1">
          <label htmlFor="qa-question-text" className="font-label text-label-md text-on-surface">
            Your question
          </label>
          <textarea
            id="qa-question-text"
            required
            minLength={8}
            maxLength={600}
            rows={3}
            value={questionText}
            onChange={(e) => setQuestionText(e.target.value)}
            placeholder="Ask about trail conditions, fitness, rental gear, or pickup timings..."
            className="p-gutter-md rounded-md border border-outline bg-surface text-on-surface font-body text-body-md"
          />
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={isSubmitting}
            className="min-h-[44px] px-gutter-lg rounded-md bg-primary text-on-primary font-label text-label-lg hover:bg-primary/90 disabled:opacity-50"
          >
            {isSubmitting ? 'Sending...' : 'Ask Expedition Leader'}
          </button>
        </div>
      </form>
    </section>
  );
}

