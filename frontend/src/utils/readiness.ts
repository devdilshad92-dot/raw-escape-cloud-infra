import type { ReadinessAdvice, ReadinessCheck } from '../types/landing';

export type ReadinessBand = 'ready' | 'borderline' | 'not_ready';

export interface ReadinessResult {
  /** Whole-number percentage of the best possible answers. */
  percent: number;
  band: ReadinessBand;
  title: string;
  message: string;
}

/** Advice entry for the trip's difficulty (ignoring case), else the default entry. */
export function adviceFor(
  advice: ReadinessAdvice[],
  difficulty: string | null | undefined,
): ReadinessAdvice | undefined {
  const wanted = difficulty?.trim().toLowerCase();
  return (
    (wanted ? advice.find((item) => item.difficulty?.trim().toLowerCase() === wanted) : undefined) ??
    advice.find((item) => item.difficulty === null) ??
    advice[0]
  );
}

/**
 * Score the answers (one option index per question) and pick the result.
 * Returns `null` until every question has an answer.
 */
export function scoreReadiness(
  check: ReadinessCheck,
  answers: (number | null)[],
  difficulty: string | null | undefined,
): ReadinessResult | null {
  let earned = 0;
  let best = 0;
  for (const [index, question] of check.questions.entries()) {
    const chosen = answers[index];
    const option = chosen == null ? undefined : question.options[chosen];
    if (!option) return null;
    earned += option.weight;
    best += Math.max(...question.options.map((o) => o.weight));
  }
  const advice = adviceFor(check.advice, difficulty);
  if (!advice || best === 0) return null;

  const percent = Math.round((earned / best) * 100);
  if (percent >= advice.readyMinPercent) {
    return { percent, band: 'ready', title: check.readyTitle, message: advice.readyMessage };
  }
  if (percent >= advice.borderlineMinPercent) {
    return {
      percent,
      band: 'borderline',
      title: check.borderlineTitle,
      message: advice.borderlineMessage,
    };
  }
  return {
    percent,
    band: 'not_ready',
    title: check.notReadyTitle,
    message: advice.notReadyMessage,
  };
}
