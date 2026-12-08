/** Mirrors `ReviewSubmitRequest` limits. */
export const STORY_LIMITS = { name: 120, trip: 200, minComment: 20, maxComment: 1000 } as const;

export interface StoryDraft {
  authorName: string;
  tripTitle: string;
  rating: number;
  comment: string;
  email: string;
}

export type StoryField = 'authorName' | 'rating' | 'comment' | 'email';

/** First invalid field and its message, or null when the story can be sent. */
export function validateStory(draft: StoryDraft): { field: StoryField; message: string } | null {
  if (draft.authorName.trim().length < 2) {
    return { field: 'authorName', message: 'Please enter your name.' };
  }
  if (!Number.isInteger(draft.rating) || draft.rating < 1 || draft.rating > 5) {
    return { field: 'rating', message: 'Choose a rating from 1 to 5 stars.' };
  }
  const comment = draft.comment.trim();
  if (comment.length < STORY_LIMITS.minComment) {
    return {
      field: 'comment',
      message: `Tell us a little more (at least ${STORY_LIMITS.minComment} characters).`,
    };
  }
  if (comment.length > STORY_LIMITS.maxComment) {
    return {
      field: 'comment',
      message: `Please keep your story under ${STORY_LIMITS.maxComment} characters.`,
    };
  }
  const email = draft.email.trim();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { field: 'email', message: 'Enter a valid email address, or leave it blank.' };
  }
  return null;
}
