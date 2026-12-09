import type {
  ReadinessAdvice,
  ReadinessCheck,
  ReadinessOption,
  ReadinessQuestion,
} from '../../types/landing';
import {
  ADVICE_MESSAGE_FIELDS,
  READINESS_LIMITS as L,
  READINESS_TEXT_FIELDS,
  emptyReadinessAdvice,
  emptyReadinessOption,
  emptyReadinessQuestion,
  moveItem,
} from '../../utils/readinessDraft';

interface ReadinessCheckEditorProps {
  value: ReadinessCheck | null | undefined;
  onChange: (next: ReadinessCheck) => void;
}

const INPUT =
  'min-h-[40px] rounded-md border border-outline-variant bg-surface px-2 font-body text-body-md';
const SMALL_BUTTON =
  'min-h-[36px] px-gutter-sm rounded-md border border-outline-variant font-label text-label-sm text-on-surface hover:bg-surface-container disabled:opacity-40 transition-colors';
const ADD_BUTTON =
  'self-start min-h-[40px] px-gutter-md rounded-md border border-primary text-primary font-label text-label-lg hover:bg-primary-container disabled:opacity-40 transition-colors';
const FIELD_LABEL = 'font-label text-label-sm text-on-surface-variant';

/** Show a number input's value, leaving it blank while the admin clears it. */
const numberValue = (n: number) => (Number.isNaN(n) ? '' : n);

/** Trek-page readiness quiz: switch, labels, questions with weighted answers, results. */
export function ReadinessCheckEditor({ value, onChange }: ReadinessCheckEditorProps) {
  if (!value) {
    return (
      <p className="font-body text-body-md text-on-surface-variant">
        The default readiness check is in use. Publish these settings once to start editing it.
      </p>
    );
  }
  const set = (patch: Partial<ReadinessCheck>) => onChange({ ...value, ...patch });

  const setQuestion = (index: number, patch: Partial<ReadinessQuestion>) =>
    set({ questions: value.questions.map((q, i) => (i === index ? { ...q, ...patch } : q)) });
  const setOption = (qIndex: number, oIndex: number, patch: Partial<ReadinessOption>) =>
    setQuestion(qIndex, {
      options: value.questions[qIndex].options.map((o, i) =>
        i === oIndex ? { ...o, ...patch } : o,
      ),
    });
  const setAdvice = (index: number, patch: Partial<ReadinessAdvice>) =>
    set({ advice: value.advice.map((a, i) => (i === index ? { ...a, ...patch } : a)) });

  return (
    <div className="flex flex-col gap-gutter-lg">
      <label className="inline-flex items-center gap-gutter-xs font-body text-body-md">
        <input
          type="checkbox"
          checked={value.enabled}
          onChange={(e) => set({ enabled: e.target.checked })}
        />
        Show the readiness check on trek pages
      </label>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
        {READINESS_TEXT_FIELDS.map(([field, description, max]) => (
          <label
            key={field}
            className={`flex flex-col gap-1 ${field === 'intro' ? 'sm:col-span-2' : ''}`}
          >
            <span className={FIELD_LABEL}>{description}</span>
            {field === 'intro' ? (
              <textarea
                rows={2}
                maxLength={max}
                value={value[field]}
                onChange={(e) => set({ [field]: e.target.value })}
                className="rounded-md border border-outline-variant bg-surface p-2 font-body text-body-md"
              />
            ) : (
              <input
                type="text"
                maxLength={max}
                value={value[field]}
                onChange={(e) => set({ [field]: e.target.value })}
                className={INPUT}
              />
            )}
          </label>
        ))}
      </div>

      <div className="flex flex-col gap-gutter-sm">
        <h3 className="font-label text-label-lg text-on-surface">Questions</h3>
        <p className="font-body text-body-md text-on-surface-variant">
          Give each answer a weight from 0 to {L.weight}; higher means better prepared. The score
          is the share of the best possible total.
        </p>
        {value.questions.map((question, qIndex) => (
          <div
            key={qIndex}
            role="group"
            aria-label={`Question ${qIndex + 1}`}
            data-testid="readiness-question-editor"
            className="flex flex-col gap-gutter-sm p-gutter-md rounded-md border border-outline-variant bg-surface-container-low"
          >
            <div className="flex flex-wrap items-end gap-gutter-sm">
              <label className="flex flex-col gap-1 flex-1 min-w-[14rem]">
                <span className={FIELD_LABEL}>Question {qIndex + 1}</span>
                <input
                  type="text"
                  maxLength={L.question}
                  value={question.question}
                  onChange={(e) => setQuestion(qIndex, { question: e.target.value })}
                  className={INPUT}
                />
              </label>
              <button
                type="button"
                className={SMALL_BUTTON}
                disabled={qIndex === 0}
                aria-label={`Move question ${qIndex + 1} up`}
                onClick={() => set({ questions: moveItem(value.questions, qIndex, -1) })}
              >
                Up
              </button>
              <button
                type="button"
                className={SMALL_BUTTON}
                disabled={qIndex === value.questions.length - 1}
                aria-label={`Move question ${qIndex + 1} down`}
                onClick={() => set({ questions: moveItem(value.questions, qIndex, 1) })}
              >
                Down
              </button>
              <button
                type="button"
                className={SMALL_BUTTON}
                disabled={value.questions.length <= 1}
                aria-label={`Remove question ${qIndex + 1}`}
                onClick={() => set({ questions: value.questions.filter((_, i) => i !== qIndex) })}
              >
                Remove
              </button>
            </div>

            {question.options.map((option, oIndex) => (
              <div key={oIndex} className="flex flex-wrap items-end gap-gutter-sm pl-gutter-md">
                <label className="flex flex-col gap-1 flex-1 min-w-[12rem]">
                  <span className={FIELD_LABEL}>Answer {oIndex + 1}</span>
                  <input
                    type="text"
                    maxLength={L.option}
                    value={option.label}
                    onChange={(e) => setOption(qIndex, oIndex, { label: e.target.value })}
                    className={INPUT}
                  />
                </label>
                <label className="flex flex-col gap-1 w-24">
                  <span className={FIELD_LABEL}>Weight</span>
                  <input
                    type="number"
                    min={0}
                    max={L.weight}
                    step={1}
                    value={numberValue(option.weight)}
                    onChange={(e) => setOption(qIndex, oIndex, { weight: e.target.valueAsNumber })}
                    className={INPUT}
                  />
                </label>
                <button
                  type="button"
                  className={SMALL_BUTTON}
                  disabled={question.options.length <= L.minOptions}
                  aria-label={`Remove answer ${oIndex + 1} from question ${qIndex + 1}`}
                  onClick={() =>
                    setQuestion(qIndex, {
                      options: question.options.filter((_, i) => i !== oIndex),
                    })
                  }
                >
                  Remove
                </button>
              </div>
            ))}
            <button
              type="button"
              className={`${ADD_BUTTON} ml-gutter-md`}
              disabled={question.options.length >= L.options}
              onClick={() =>
                setQuestion(qIndex, { options: [...question.options, emptyReadinessOption()] })
              }
            >
              Add answer
            </button>
          </div>
        ))}
        <button
          type="button"
          className={ADD_BUTTON}
          disabled={value.questions.length >= L.questions}
          onClick={() => set({ questions: [...value.questions, emptyReadinessQuestion()] })}
        >
          Add question
        </button>
      </div>

      <div className="flex flex-col gap-gutter-sm">
        <h3 className="font-label text-label-lg text-on-surface">Results by trek difficulty</h3>
        <p className="font-body text-body-md text-on-surface-variant">
          Match a trip&rsquo;s difficulty exactly as written on the trip (case does not matter).
          Trips with no matching entry use the default result.
        </p>
        {value.advice.map((advice, aIndex) => {
          const isDefault = advice.difficulty === null;
          const name = isDefault ? 'Default result' : `Result for ${advice.difficulty || 'new difficulty'}`;
          return (
            <div
              key={aIndex}
              role="group"
              aria-label={name}
              data-testid="readiness-advice-editor"
              className="flex flex-col gap-gutter-sm p-gutter-md rounded-md border border-outline-variant bg-surface-container-low"
            >
              <div className="flex flex-wrap items-end gap-gutter-sm">
                {isDefault ? (
                  <p className="flex-1 min-w-[12rem] font-label text-label-lg text-on-surface">
                    Default (every other difficulty)
                  </p>
                ) : (
                  <label className="flex flex-col gap-1 flex-1 min-w-[12rem]">
                    <span className={FIELD_LABEL}>Trip difficulty</span>
                    <input
                      type="text"
                      maxLength={L.difficulty}
                      value={advice.difficulty ?? ''}
                      onChange={(e) => setAdvice(aIndex, { difficulty: e.target.value })}
                      className={INPUT}
                    />
                  </label>
                )}
                <label className="flex flex-col gap-1 w-28">
                  <span className={FIELD_LABEL}>Ready from %</span>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step={1}
                    value={numberValue(advice.readyMinPercent)}
                    onChange={(e) => setAdvice(aIndex, { readyMinPercent: e.target.valueAsNumber })}
                    className={INPUT}
                  />
                </label>
                <label className="flex flex-col gap-1 w-28">
                  <span className={FIELD_LABEL}>Borderline from %</span>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step={1}
                    value={numberValue(advice.borderlineMinPercent)}
                    onChange={(e) =>
                      setAdvice(aIndex, { borderlineMinPercent: e.target.valueAsNumber })
                    }
                    className={INPUT}
                  />
                </label>
                {!isDefault && (
                  <button
                    type="button"
                    className={SMALL_BUTTON}
                    aria-label={`Remove ${name.toLowerCase()}`}
                    onClick={() => set({ advice: value.advice.filter((_, i) => i !== aIndex) })}
                  >
                    Remove
                  </button>
                )}
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-gutter-sm">
                {ADVICE_MESSAGE_FIELDS.map(([field, description]) => (
                  <label key={field} className="flex flex-col gap-1">
                    <span className={FIELD_LABEL}>{description}</span>
                    <textarea
                      rows={3}
                      maxLength={L.message}
                      value={advice[field]}
                      onChange={(e) => setAdvice(aIndex, { [field]: e.target.value })}
                      className="rounded-md border border-outline-variant bg-surface p-2 font-body text-body-md"
                    />
                  </label>
                ))}
              </div>
            </div>
          );
        })}
        <button
          type="button"
          className={ADD_BUTTON}
          disabled={value.advice.length >= L.advice}
          onClick={() => set({ advice: [...value.advice, emptyReadinessAdvice()] })}
        >
          Add difficulty result
        </button>
      </div>
    </div>
  );
}
