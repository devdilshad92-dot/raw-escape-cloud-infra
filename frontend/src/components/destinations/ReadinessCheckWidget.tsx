import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { ReadinessCheck } from '../../types/landing';
import { scoreReadiness, type ReadinessBand, type ReadinessResult } from '../../utils/readiness';

interface ReadinessCheckWidgetProps {
  /** CMS quiz; nothing renders when it is missing, switched off or has no questions. */
  check: ReadinessCheck | null | undefined;
  /** Trip difficulty, used to pick the result advice. */
  difficulty: string | null | undefined;
}

const BAND_STYLES: Record<ReadinessBand, string> = {
  ready: 'bg-success-container text-on-success-container border-success',
  borderline: 'bg-warning-container text-on-warning-container border-warning',
  not_ready: 'bg-error-container text-on-error-container border-error',
};

/** "Check Your Trek Readiness": a short self-assessment scored in the browser. */
export function ReadinessCheckWidget({ check, difficulty }: ReadinessCheckWidgetProps) {
  const questionCount = check?.questions.length ?? 0;
  // Keyed by question index, so settings that load after the first render still work.
  const [chosen, setChosen] = useState<Record<number, number>>({});
  const [result, setResult] = useState<ReadinessResult | null>(null);
  const [showMissing, setShowMissing] = useState(false);
  const resultRef = useRef<HTMLDivElement>(null);
  const firstOptionRef = useRef<HTMLInputElement>(null);
  const focusFirstOption = useRef(false);

  useEffect(() => {
    if (result) resultRef.current?.focus();
  }, [result]);

  useEffect(() => {
    if (!result && focusFirstOption.current) {
      focusFirstOption.current = false;
      firstOptionRef.current?.focus();
    }
  }, [result]);

  if (!check?.enabled || questionCount === 0) return null;

  const answers = check.questions.map((_, index) => chosen[index] ?? null);
  const unanswered = answers.filter((answer) => answer == null).length;

  const choose = (questionIndex: number, optionIndex: number) => {
    setChosen((prev) => ({ ...prev, [questionIndex]: optionIndex }));
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const scored = scoreReadiness(check, answers, difficulty);
    setShowMissing(!scored);
    setResult(scored);
  };

  const retake = () => {
    focusFirstOption.current = true;
    setChosen({});
    setShowMissing(false);
    setResult(null);
  };

  return (
    <section
      aria-labelledby="readiness-heading"
      data-testid="readiness-check"
      className="flex flex-col gap-gutter-md p-gutter-lg rounded-lg border border-outline-variant bg-surface-container-low"
    >
      <div className="flex flex-col gap-1">
        <h2 id="readiness-heading" className="font-headline text-headline-md text-on-surface">
          {check.heading}
        </h2>
        {check.intro && (
          <p className="font-body text-body-md text-on-surface-variant">{check.intro}</p>
        )}
      </div>

      {result ? (
        <div className="flex flex-col gap-gutter-md">
          <div
            ref={resultRef}
            tabIndex={-1}
            role="status"
            data-testid="readiness-result"
            data-band={result.band}
            className={`flex flex-col gap-gutter-xs p-gutter-md rounded-md border-l-4 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${BAND_STYLES[result.band]}`}
          >
            <p className="font-title text-title-lg">
              {result.title}
              <span className="ml-gutter-sm font-mono text-mono-md tabular-nums">
                {result.percent}%
              </span>
            </p>
            <p className="font-body text-body-md">{result.message}</p>
          </div>
          <button
            type="button"
            onClick={retake}
            className="self-start min-h-[44px] px-gutter-lg rounded-md border border-outline text-on-surface font-label text-label-lg hover:bg-surface-container transition-colors"
          >
            {check.retakeLabel}
          </button>
        </div>
      ) : (
        <form onSubmit={submit} noValidate className="flex flex-col gap-gutter-lg">
          {check.questions.map((question, qIndex) => {
            const missing = showMissing && answers[qIndex] == null;
            return (
              <fieldset key={qIndex} className="flex flex-col gap-gutter-sm">
                <legend className="mb-gutter-sm font-label text-label-lg text-on-surface">
                  <span className="mr-gutter-xs font-mono text-mono-md text-on-surface-variant tabular-nums">
                    {qIndex + 1}.
                  </span>
                  {question.question}
                </legend>
                <div className="flex flex-wrap gap-gutter-sm">
                  {question.options.map((option, oIndex) => (
                    <label
                      key={oIndex}
                      className={`inline-flex items-center gap-gutter-sm min-h-[44px] px-gutter-md rounded-full border bg-surface font-body text-body-md text-on-surface cursor-pointer transition-colors has-[:checked]:border-primary has-[:checked]:bg-primary-container has-[:checked]:text-on-primary-container has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-primary ${
                        missing ? 'border-error' : 'border-outline-variant hover:bg-surface-container'
                      }`}
                    >
                      <input
                        ref={qIndex === 0 && oIndex === 0 ? firstOptionRef : undefined}
                        type="radio"
                        name={`readiness-q${qIndex}`}
                        checked={answers[qIndex] === oIndex}
                        onChange={() => choose(qIndex, oIndex)}
                        className="accent-primary"
                      />
                      {option.label}
                    </label>
                  ))}
                </div>
              </fieldset>
            );
          })}

          {showMissing && unanswered > 0 && (
            <p role="alert" className="font-body text-body-md text-error">
              Answer every question to see your result ({unanswered} left).
            </p>
          )}

          <button
            type="submit"
            className="self-start min-h-[48px] px-gutter-xl rounded-md bg-primary text-on-primary font-label text-label-lg hover:bg-secondary transition-colors"
          >
            {check.submitLabel}
          </button>
        </form>
      )}
    </section>
  );
}
