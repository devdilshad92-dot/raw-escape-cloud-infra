import type { AdminFaq } from '../types/admin';

export interface FaqDraft {
  editingId: string | null;
  question: string;
  answer: string;
  category: string;
  isActive: boolean;
  sortOrder: string;
}

/** Mirrors `AdminFaqCreateRequest` limits. */
export const FAQ_LIMITS = { question: 300, answer: 3000, category: 60 } as const;

export function sortFaqs(items: AdminFaq[]): AdminFaq[] {
  return [...items].sort(
    (a, b) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt),
  );
}

export function validateFaqDraft(draft: FaqDraft): string | null {
  const question = draft.question.trim();
  if (question.length < 3) return 'Question must be at least 3 characters.';
  if (question.length > FAQ_LIMITS.question) {
    return `Question must be at most ${FAQ_LIMITS.question} characters.`;
  }
  const answer = draft.answer.trim();
  if (!answer) return 'Answer is required.';
  if (answer.length > FAQ_LIMITS.answer) {
    return `Answer must be at most ${FAQ_LIMITS.answer} characters.`;
  }
  const category = draft.category.trim();
  if (!category) return 'Category is required.';
  if (category.length > FAQ_LIMITS.category) {
    return `Category must be at most ${FAQ_LIMITS.category} characters.`;
  }
  const order = Number(draft.sortOrder);
  if (!Number.isInteger(order) || order < 0) {
    return 'Sort order must be a whole number of 0 or more.';
  }
  return null;
}
