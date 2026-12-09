import type {
  ReadinessAdvice,
  ReadinessCheck,
  ReadinessOption,
  ReadinessQuestion,
} from '../types/landing';

export const READINESS_LIMITS = {
  questions: 8,
  minOptions: 2,
  options: 5,
  advice: 8,
  weight: 10,
  question: 160,
  option: 80,
  difficulty: 40,
  message: 300,
} as const;

type TextField =
  | 'heading'
  | 'intro'
  | 'submitLabel'
  | 'retakeLabel'
  | 'readyTitle'
  | 'borderlineTitle'
  | 'notReadyTitle';

/** Each label with its admin description, maximum length and whether it may be blank. */
export const READINESS_TEXT_FIELDS: [TextField, string, number, boolean][] = [
  ['heading', 'Heading', 60, false],
  ['intro', 'Introduction', 300, true],
  ['submitLabel', 'Submit button label', 40, false],
  ['retakeLabel', 'Start-again button label', 40, false],
  ['readyTitle', 'Ready result title', 60, false],
  ['borderlineTitle', 'Borderline result title', 60, false],
  ['notReadyTitle', 'Not-ready result title', 60, false],
];

export type AdviceMessageField = 'readyMessage' | 'borderlineMessage' | 'notReadyMessage';

export const ADVICE_MESSAGE_FIELDS: [AdviceMessageField, string][] = [
  ['readyMessage', 'Ready message'],
  ['borderlineMessage', 'Borderline message'],
  ['notReadyMessage', 'Not-ready message'],
];

export const emptyReadinessOption = (): ReadinessOption => ({ label: '', weight: 0 });

export const emptyReadinessQuestion = (): ReadinessQuestion => ({
  question: '',
  options: [emptyReadinessOption(), emptyReadinessOption()],
});

export const emptyReadinessAdvice = (): ReadinessAdvice => ({
  difficulty: '',
  readyMinPercent: 60,
  borderlineMinPercent: 35,
  readyMessage: '',
  borderlineMessage: '',
  notReadyMessage: '',
});

/** Move an item up (-1) or down (+1); out-of-range moves return the list unchanged. */
export function moveItem<T>(items: T[], index: number, delta: -1 | 1): T[] {
  const target = index + delta;
  if (target < 0 || target >= items.length) return items;
  const next = [...items];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

const collapse = (text: string) => text.split(/\s+/).filter(Boolean).join(' ');
const isWhole = (value: number, max: number) =>
  Number.isInteger(value) && value >= 0 && value <= max;

type Result = { value: ReadinessCheck | null; error: null } | { value: null; error: string };
const fail = (error: string): Result => ({ value: null, error });

/** Trim the quiz and check it against the API rules; `null` keeps the defaults. */
export function normalizeReadinessCheck(value: ReadinessCheck | null | undefined): Result {
  if (!value) return { value: null, error: null };
  const next: ReadinessCheck = { ...value };

  for (const [field, description, max, optional] of READINESS_TEXT_FIELDS) {
    const text = field === 'intro' ? value[field].trim() : collapse(value[field]);
    if (!text && !optional) return fail(`${description} cannot be blank.`);
    if (text.length > max) return fail(`${description} must be ${max} characters or fewer.`);
    next[field] = text;
  }

  const L = READINESS_LIMITS;
  if (value.questions.length < 1) return fail('Add at least one question.');
  if (value.questions.length > L.questions) return fail(`Use ${L.questions} questions or fewer.`);
  const questions: ReadinessQuestion[] = [];
  for (const [qIndex, item] of value.questions.entries()) {
    const n = qIndex + 1;
    const question = collapse(item.question);
    if (!question) return fail(`Question ${n} cannot be blank.`);
    if (question.length > L.question) {
      return fail(`Question ${n} must be ${L.question} characters or fewer.`);
    }
    if (item.options.length < L.minOptions || item.options.length > L.options) {
      return fail(`Question ${n} needs ${L.minOptions} to ${L.options} answers.`);
    }
    const options: ReadinessOption[] = [];
    for (const option of item.options) {
      const label = collapse(option.label);
      if (!label) return fail(`Every answer to question ${n} needs a label.`);
      if (label.length > L.option) {
        return fail(`Answers to question ${n} must be ${L.option} characters or fewer.`);
      }
      if (!isWhole(option.weight, L.weight)) {
        return fail(`Answer weights for question ${n} must be whole numbers from 0 to ${L.weight}.`);
      }
      options.push({ label, weight: option.weight });
    }
    questions.push({ question, options });
  }
  if (questions.every((q) => q.options.every((o) => o.weight === 0))) {
    return fail('At least one answer needs a weight above 0.');
  }
  next.questions = questions;

  if (value.advice.length < 1 || value.advice.length > L.advice) {
    return fail(`Add 1 to ${L.advice} result entries.`);
  }
  const advice: ReadinessAdvice[] = [];
  const seen = new Set<string>();
  for (const item of value.advice) {
    const difficulty = collapse(item.difficulty ?? '') || null;
    const name = difficulty ?? 'The default result';
    if (difficulty) {
      if (difficulty.length > L.difficulty) {
        return fail(`Difficulty names must be ${L.difficulty} characters or fewer.`);
      }
      const key = difficulty.toLowerCase();
      if (seen.has(key)) return fail(`"${difficulty}" has more than one result entry.`);
      seen.add(key);
    }
    if (!isWhole(item.readyMinPercent, 100) || !isWhole(item.borderlineMinPercent, 100)) {
      return fail(`${name}: scores must be whole numbers from 0 to 100.`);
    }
    if (item.borderlineMinPercent > item.readyMinPercent) {
      return fail(`${name}: the borderline score cannot be above the ready score.`);
    }
    const entry: ReadinessAdvice = { ...item, difficulty };
    for (const [field, description] of ADVICE_MESSAGE_FIELDS) {
      const text = collapse(item[field]);
      if (!text) return fail(`${name}: ${description.toLowerCase()} cannot be blank.`);
      if (text.length > L.message) {
        return fail(`${name}: ${description.toLowerCase()} must be ${L.message} characters or fewer.`);
      }
      entry[field] = text;
    }
    advice.push(entry);
  }
  if (advice.filter((item) => item.difficulty === null).length !== 1) {
    return fail('Keep exactly one default result (with no difficulty).');
  }
  next.advice = advice;

  return { value: next, error: null };
}
